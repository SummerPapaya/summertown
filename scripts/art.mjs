#!/usr/bin/env node
/**
 * The town's artwork — illustrations, scenes, the map, textures and
 * screenshots — is kept out of the repo. It lives in the summertown-photos
 * bucket under art/, and the Worker (api/boot.ts) serves it at the root paths
 * the pages ask for, e.g. /scene-hotel.png. Locally it sits in art/ (ignored
 * by git), which the Vite dev server serves the same way.
 *
 * scripts/art.json lists every file with its checksum, so a fresh checkout
 * knows what to fetch and `push` only sends what changed.
 *
 *   node scripts/art.mjs pull            # fetch the artwork from R2 into art/ (a fresh checkout)
 *   node scripts/art.mjs push            # upload new or changed files in art/, and update art.json
 *   node scripts/art.mjs push --local    # put all of art/ into wrangler dev's local R2 (.wrangler/state)
 *   node scripts/art.mjs list            # what's on the list, and what differs locally
 *
 *   --dry  say what would happen, change nothing
 *
 * A file is served by its name, which is not content-hashed: browsers and the
 * edge keep a copy for up to a day, so a redrawn picture can take that long to
 * show everywhere. Give it a new name when it has to change at once.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'art');
const LIST = path.join(ROOT, 'scripts/art.json');
const BUCKET = 'summertown-photos';
const PREFIX = 'art/';
const CACHE = 'public, max-age=86400, stale-while-revalidate=604800';
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const [cmd] = args.filter((a) => !a.startsWith('--'));
const local = flags.has('--local');
const dry = flags.has('--dry');
const where = local ? ['--local', '--persist-to', '.wrangler/state'] : [];

const readList = () => (fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : { version: 1, files: {} });
const writeList = (list) => {
  const files = Object.fromEntries(Object.entries(list.files).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(LIST, JSON.stringify({ ...list, files }, null, 2) + '\n');
};
const md5 = (file) => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
const localFiles = () =>
  fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => TYPES[path.extname(f).toLowerCase()]).sort() : [];

function wrangler(...a) {
  const r = spawnSync('npx', ['wrangler', 'r2', 'object', ...a, ...where], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`wrangler r2 object ${a[0]} failed:\n${r.stderr || r.stdout}`);
}

function push() {
  const list = readList();
  const files = localFiles();
  if (!files.length) return console.log('art/ is empty — `node scripts/art.mjs pull` first');
  let sent = 0;
  for (const name of files) {
    const file = path.join(DIR, name);
    const sum = md5(file);
    // the real bucket only gets what changed; a local one is filled whole
    if (!local && list.files[name]?.md5 === sum) continue;
    const kb = Math.round(fs.statSync(file).size / 1024);
    console.log(`${dry ? '(dry) ' : ''}${local ? '(local) ' : ''}upload ${name}  ${kb} KB`);
    if (!dry) wrangler('put', `${BUCKET}/${PREFIX}${name}`, '--file', file, '--content-type', TYPES[path.extname(name).toLowerCase()], '--cache-control', CACHE);
    list.files[name] = { md5: sum, size: fs.statSync(file).size };
    sent++;
  }
  for (const name of Object.keys(list.files)) {
    if (!files.includes(name)) console.log(`note: ${name} is on the list but not in art/ (left in R2; remove it from scripts/art.json by hand if it's gone for good)`);
  }
  if (!dry && !local) writeList(list);
  console.log(sent ? `${dry ? 'would upload' : 'uploaded'} ${sent} file(s)` : 'nothing new to upload');
}

function pull() {
  const list = readList();
  fs.mkdirSync(DIR, { recursive: true });
  let got = 0;
  for (const [name, { md5: sum }] of Object.entries(list.files)) {
    const file = path.join(DIR, name);
    if (fs.existsSync(file) && md5(file) === sum) continue;
    console.log(`${dry ? '(dry) ' : ''}fetch ${name}`);
    if (dry) continue;
    wrangler('get', `${BUCKET}/${PREFIX}${name}`, '--file', file);
    if (md5(file) !== sum) console.log(`  warning: ${name} in R2 differs from scripts/art.json`);
    got++;
  }
  console.log(got ? `fetched ${got} file(s) into art/` : 'art/ is up to date');
}

function list() {
  const { files } = readList();
  const here = new Set(localFiles());
  for (const [name, { md5: sum, size }] of Object.entries(files)) {
    const state = !here.has(name) ? 'not in art/' : md5(path.join(DIR, name)) === sum ? '' : 'changed locally';
    console.log(`${name.padEnd(36)} ${String(Math.round(size / 1024)).padStart(6)} KB  ${state}`);
    here.delete(name);
  }
  for (const name of here) console.log(`${name.padEnd(36)}            new (not uploaded)`);
}

const run = { push, pull, list }[cmd];
if (run) run();
else console.log('usage: node scripts/art.mjs pull | push | list   [--local] [--dry]');
