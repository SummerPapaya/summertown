/**
 * The Livehouse open mic's playlist: 大夏's covers, the town's 「乱弹琴」.
 *
 * The songs live in R2 (the summertown-photos bucket, under media/open-mic/),
 * uploaded with `node scripts/open-mic.mjs add <folder>`; the Worker serves
 * them, and their list, at /media/open-mic/. The list is read each time the
 * Livehouse card opens, so a new song needs no deploy. Should it not come
 * (the Vite dev server has no Worker), the open mic falls back on the nine
 * songs that are public on Lizhi, played from Lizhi's own CDN.
 */

export interface Song {
  src: string;
  zh: string;
  en: string;
  /** its length in seconds */
  secs: number;
  /** the day it first went up on Lizhi, as its page gives it (YYYY-MM-DD) */
  date?: string;
}

const BASE = '/media/open-mic/';

const lizhi = (id: string, day: string, secs: number, zh: string, en: string): Song => ({ src: `https://cdn5.lizhi.fm/audio/${day}/${id}_hd.mp3`, zh, en, secs, date: day.replaceAll('/', '-') });

/** the nine public on Lizhi (voicesheet 22471997697427355): the voice id, the day it went up, its length */
export const LIZHI_SONGS: Song[] = [
  lizhi('5119236718211652614', '2020/06/28', 188, '敬你', '敬你 (A Toast to You)'),
  lizhi('2812234780612165126', '2020/06/22', 155, '光', '光 (Light)'),
  lizhi('5114009051662904966', '2020/05/31', 140, 'T1213121', 'T1213121'),
  lizhi('2799103176535155718', '2020/04/12', 196, 'Auld Lang Syne', 'Auld Lang Syne'),
  lizhi('5101207285307462278', '2020/03/23', 215, '花枝春野', '花枝春野 (Spring Blossoms)'),
  lizhi('5093261924234241542', '2020/02/09', 205, '岁岁平安', '岁岁平安 (Peace, Year on Year)'),
  lizhi('5084624090161045638', '2019/12/24', 88, "Santa Claus Is Comin' to Town", "Santa Claus Is Comin' to Town"),
  lizhi('2639266343687077382', '2017/12/03', 210, '理想三旬', '理想三旬 (Thirty Days of Dreams)'),
  lizhi('2633135804005506054', '2017/10/30', 114, '秋风词 · 古琴', '秋风词 (Autumn Wind, on the guqin)'),
];

interface Listed {
  file: string;
  zh: string;
  en: string;
  secs: number;
  date?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

let loading: Promise<Song[]> | null = null;

/** The full playlist from R2, or the Lizhi nine when it can't be had (and it tries again next time). */
export function loadOpenMic(): Promise<Song[]> {
  loading ??= fetch(BASE + 'playlist.json')
    .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? (r.json() as Promise<{ tracks?: Listed[] }>) : Promise.reject(new Error(`playlist: ${r.status}`))))
    .then((d) => {
      const songs = (d.tracks ?? [])
        .filter((t) => typeof t.file === 'string' && /^[\w.-]+\.mp3$/.test(t.file) && t.zh && t.en && t.secs > 0)
        .map((t) => ({ src: BASE + t.file, zh: t.zh, en: t.en, secs: t.secs, date: typeof t.date === 'string' && DAY.test(t.date) ? t.date : undefined }));
      if (!songs.length) throw new Error('playlist: empty');
      return songs;
    })
    .catch(() => {
      loading = null;
      return LIZHI_SONGS;
    });
  return loading;
}
