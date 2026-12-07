#!/usr/bin/env node
/**
 * The Livehouse open mic's songs: uploads them to R2 and keeps their
 * playlist. The songs live in the summertown-photos bucket under
 * media/open-mic/, each named by its content (so it caches forever and a
 * re-recorded song gets a new name); the Worker serves them at
 * /media/open-mic/… with byte ranges. The playlist, scripts/open-mic.json,
 * is kept here and uploaded beside them as playlist.json — the Livehouse
 * card reads it each time it opens, so new songs need no deploy.
 *
 *   node scripts/open-mic.mjs add <folder>   # upload the folder's new .mp3s, put them at the top of the list, upload the list
 *   node scripts/open-mic.mjs push           # upload the list again (after editing titles or dates), newest first
 *   node scripts/open-mic.mjs mirror <folder> # upload every song on the list from that folder, and the list (a fresh bucket; --local for wrangler dev)
 *   node scripts/open-mic.mjs list           # what's on the list
 *
 *   --local  into wrangler dev's local R2 (.wrangler/state) instead of the real bucket
 *   --dry    say what would happen, change nothing
 *
 * A song new to the list gets its titles from its file name
 * ("05 - 花枝春野 - Ukulele Cover by 大夏.mp3" → 花枝春野); tidy them, and
 * the English one, in scripts/open-mic.json, then `push`. Its length is
 * read with macOS's afinfo, or ffprobe where there is one. Give it a "date"
 * too (YYYY-MM-DD, the day it first went up, as its Lizhi page shows it):
 * the open mic shows it beside the length.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST = path.join(ROOT, 'scripts/open-mic.json');
const BUCKET = 'summertown-photos';
const PREFIX = 'media/open-mic/';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const [cmd, folder] = args.filter((a) => !a.startsWith('--'));
const local = flags.has('--local');
const dry = flags.has('--dry');

const readList = () => (fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : { version: 1, tracks: [] });
const writeList = (list) => fs.writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
/** newest first, by the day each went up; a song still without a date stays at the top until it gets one */
const byDate = (list) => ({ ...list, tracks: [...list.tracks].sort((a, b) => (b.date ?? '9999').localeCompare(a.date ?? '9999')) });

/** "05 - 花枝春野 - Ukulele Cover by 大夏.mp3" → 花枝春野; "秋风词-古琴-171030.mp3" → 秋风词 · 古琴 */
function titleOf(file) {
  let t = path.basename(file, path.extname(file));
  t = t.replace(/^\d+\s*-\s*/, '').replace(/^疑似第\d+集\s*-\s*/, '');
  t = t.replace(/\s*-?\s*(Ukulele |Uku\. )?Cover(ed)?( by \S+)?\s*$/i, '');
  t = t.replace(/-古琴(-\S*)?$/, ' · 古琴');
  return t.replace(/\s*-\s*$/, '').trim();
}

/** the song's length in whole seconds */
function secondsOf(file) {
  const af = spawnSync('afinfo', [file], { encoding: 'utf8' });
  const m = af.stdout?.match(/estimated duration:\s*([\d.]+)/);
  if (m) return Math.round(Number(m[1]));
  const ff = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const s = Number(ff.stdout);
  if (s > 0) return Math.round(s);
  throw new Error(`can't read the length of ${file} (needs afinfo or ffprobe)`);
}

function put(key, file, type, cache) {
  const where = local ? '(local) ' : '';
  console.log(`  ↑ ${where}${key}`);
  if (dry) return;
  // a flaky connection drops an upload now and then: try each one a few times
  for (let attempt = 1; ; attempt++) {
    const r = spawnSync('npx', ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', type, '--cache-control', cache, ...(local ? ['--local', '--persist-to', '.wrangler/state'] : [])], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    if (r.status === 0) return;
    const why = (r.stderr.match(/ERROR\S*\s*(.+)/)?.[1] ?? 'unknown error').replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (attempt === 3) throw new Error(`upload failed: ${key} (${why})`);
    console.log(`    retrying (${why})`);
  }
}

function pushList(list) {
  const tmp = path.join(ROOT, '.wrangler/open-mic-playlist.json');
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(list));
  put(PREFIX + 'playlist.json', tmp, 'application/json; charset=utf-8', 'public, max-age=300');
}

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

if (cmd === 'add') {
  if (!folder || !fs.existsSync(folder)) throw new Error('usage: node scripts/open-mic.mjs add <folder>');
  const list = readList();
  const known = new Set(list.tracks.map((t) => t.file));
  const files = fs
    .readdirSync(folder)
    .filter((f) => /\.mp3$/i.test(f))
    .sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }));
  const fresh = [];
  for (const f of files) {
    const full = path.join(folder, f);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16);
    const file = `${hash}.mp3`;
    if (known.has(file)) continue;
    known.add(file);
    const title = titleOf(f);
    fresh.push({ file, zh: title, en: title, secs: secondsOf(full), source: f });
    put(PREFIX + file, full, 'audio/mpeg', 'public, max-age=31536000, immutable');
  }
  if (!fresh.length) console.log('Nothing new: every song in that folder is on the list already.');
  else {
    // newest first, as on Lizhi: new songs (no date yet) at the top, the rest by date
    list.tracks = byDate({ tracks: [...fresh, ...list.tracks] }).tracks;
    if (!dry) writeList(list);
    pushList(list);
    console.log(`Added ${fresh.length}; ${list.tracks.length} on the list. Tidy the titles in scripts/open-mic.json, then: node scripts/open-mic.mjs push`);
  }
} else if (cmd === 'mirror') {
  // every song on the list that's in the folder (matched by content), and the list: to fill a fresh bucket, or wrangler dev's local one
  if (!folder || !fs.existsSync(folder)) throw new Error('usage: node scripts/open-mic.mjs mirror <folder>');
  const list = readList();
  const byHash = new Map();
  for (const f of fs.readdirSync(folder).filter((f) => /\.mp3$/i.test(f))) {
    const full = path.join(folder, f);
    byHash.set(crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 16) + '.mp3', full);
  }
  const missing = list.tracks.filter((t) => !byHash.has(t.file));
  if (missing.length) throw new Error(`not in that folder: ${missing.map((t) => t.source ?? t.file).join(', ')}`);
  for (const t of list.tracks) put(PREFIX + t.file, byHash.get(t.file), 'audio/mpeg', 'public, max-age=31536000, immutable');
  pushList(list);
} else if (cmd === 'push') {
  // kept in order: newest first
  const list = byDate(readList());
  if (!dry) writeList(list);
  pushList(list);
} else if (cmd === 'list') {
  readList().tracks.forEach((t, i) => console.log(`${String(i + 1).padStart(2, '0')}  ${(t.date ?? '').padEnd(10)}  ${clock(t.secs).padStart(5)}  ${t.zh}${t.en !== t.zh ? `  /  ${t.en}` : ''}`));
} else {
  console.log('usage: node scripts/open-mic.mjs add <folder> | mirror <folder> | push | list   [--local] [--dry]');
  process.exitCode = 1;
}
