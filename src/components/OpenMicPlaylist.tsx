import { useEffect, useRef, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import { Mic, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useLanguage } from '@/lib/i18n';
import { loadOpenMic, type Song } from '@/lib/openMic';

const LIZHI_LIST = 'https://www.lizhi.fm/voicesheet/22471997697427355';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* The Livehouse open mic on its card: 大夏's 「乱弹琴」, the list from R2
   (or Lizhi's nine when it can't be had). One song at a time, on to the
   next when it ends; it stops when the card closes. */
export default function OpenMicPlaylist({ variants }: { variants: Variants }) {
  const { lang, t } = useLanguage();
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [current, setCurrent] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const songsRef = useRef<Song[]>([]);
  const currentRef = useRef(-1);

  useEffect(() => {
    let live = true;
    void loadOpenMic().then((list) => {
      if (!live) return;
      songsRef.current = list;
      setSongs(list);
    });
    return () => {
      live = false;
      const a = audio.current;
      if (a) {
        a.pause();
        a.removeAttribute('src');
        a.load();
      }
    };
  }, []);

  const player = () => {
    if (audio.current) return audio.current;
    const a = new Audio();
    a.preload = 'none';
    a.addEventListener('play', () => setPlaying(true));
    a.addEventListener('pause', () => setPlaying(false));
    a.addEventListener('timeupdate', () => setTime(a.currentTime));
    a.addEventListener('ended', () => {
      const list = songsRef.current;
      const next = (currentRef.current + 1) % list.length;
      currentRef.current = next;
      setCurrent(next);
      start(a, list[next]);
    });
    audio.current = a;
    return a;
  };

  const start = (a: HTMLAudioElement, song: Song) => {
    a.src = song.src;
    setTime(0);
    void a.play().catch(() => setPlaying(false));
  };

  const pick = (i: number) => {
    if (!songs) return;
    const a = player();
    if (i === current) {
      if (a.paused) void a.play().catch(() => setPlaying(false));
      else a.pause();
      return;
    }
    currentRef.current = i;
    setCurrent(i);
    start(a, songs[i]);
  };

  const step = (d: number) => {
    if (!songs) return;
    pick(((current < 0 ? 0 : current + d) + songs.length) % songs.length);
  };

  const now = songs && current >= 0 ? songs[current] : null;
  const title = (s: Song) => (lang === 'zh' ? s.zh : s.en);

  return (
    <motion.div variants={variants} className="mt-5">
      <div className="overflow-hidden rounded-[20px] border-[3px] border-white bg-white/60 shadow-sticker">
        <div className="flex items-center gap-2 border-b-2 border-dashed border-ink/10 px-4 py-2.5">
          <Mic className="h-4 w-4 text-coral" />
          <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-ink-soft">{t('detail.openMic')}</span>
          <a
            href={LIZHI_LIST}
            target="_blank"
            rel="noreferrer"
            className="ml-auto text-[0.7rem] font-bold text-ink-soft underline decoration-dotted underline-offset-2 transition-colors hover:text-ink"
          >
            lizhi.fm ↗
          </a>
        </div>

        {/* now playing: the buttons, the title, how far along */}
        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={!songs}
            aria-label={t('detail.openMicPrev')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-soft transition-colors hover:text-ink disabled:opacity-40"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => pick(current < 0 ? 0 : current)}
            disabled={!songs}
            aria-label={playing ? t('detail.openMicPause') : t('detail.openMicPlay')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px] border-white bg-coral text-white shadow-sticker transition-transform duration-300 ease-squash hover:scale-110 disabled:opacity-40"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={!songs}
            aria-label={t('detail.openMicNext')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-soft transition-colors hover:text-ink disabled:opacity-40"
          >
            <SkipForward className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-ink">{now ? title(now) : t('detail.openMicIdle')}</p>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#4a4470]/10">
                <div
                  className="h-full rounded-full bg-coral transition-[width] duration-300"
                  style={{ width: now ? `${Math.min(100, (time / now.secs) * 100)}%` : '0%' }}
                />
              </div>
              <span className="shrink-0 font-mono text-[0.7rem] tabular-nums text-ink-soft">
                {clock(time)} / {now ? clock(now.secs) : '0:00'}
              </span>
            </div>
          </div>
        </div>

        {/* the list, newest first */}
        <ol className="max-h-[264px] overflow-y-auto border-t-2 border-dashed border-ink/10 py-1" data-lenis-prevent>
          {!songs && <li className="px-4 py-3 text-sm font-semibold text-ink-soft">{t('detail.openMicLoading')}</li>}
          {songs?.map((s, i) => {
            const on = i === current;
            return (
              <li key={s.src}>
                <button
                  type="button"
                  onClick={() => pick(i)}
                  aria-current={on ? 'true' : undefined}
                  className={`flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-white/70 ${on ? 'bg-white/80' : ''}`}
                >
                  <span className="w-5 shrink-0 text-center font-mono text-[0.72rem] tabular-nums text-ink-soft">
                    {on && playing ? <span className="inline-block animate-pulse text-coral">♪</span> : String(i + 1).padStart(2, '0')}
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-sm ${on ? 'font-extrabold text-coral' : 'font-bold text-ink'}`}>{title(s)}</span>
                  {s.date && <span className="hidden shrink-0 font-mono text-[0.7rem] tabular-nums text-ink-soft sm:inline">{s.date}</span>}
                  <span className="w-10 shrink-0 text-right font-mono text-[0.7rem] tabular-nums text-ink-soft">{clock(s.secs)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </motion.div>
  );
}
