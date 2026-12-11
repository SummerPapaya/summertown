import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "./router";
import { createContext } from "./context";
import type { ApiEnv } from "./lib/types";
import { handleVisit, handleStats } from "./visit";

const app = new Hono<ApiEnv>();

/* 5 MB covers everything we expect except Apple-photo binaries, which now
 * stream through R2 (handled in api/admin.ts and never hits this route). */
app.use("/api/*", bodyLimit({ maxSize: 5 * 1024 * 1024 }));

/* tRPC over fetch — works on Workers + Node with the same handler. */
app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext: (opts) => createContext(opts, c.env, c.executionCtx),
  });
});

/* Bare Hono routes for the visit counter (low overhead, no tRPC). */
app.post("/api/visit", (c) => handleVisit(c));
app.get("/api/stats/site", (c) => handleStats(c));

/* R2 objects are private by default. Serve them through the Worker so the
 * Apple album needs no R2 custom domain — set R2_PUBLIC_HOST to bypass. */
app.get("/photos/*", async (c) => {
  const key = c.req.path.slice("/photos/".length);
  if (!key) return c.json({ error: "Not Found" }, 404);
  const object = await c.env.PHOTOS.get(key);
  if (!object) return c.json({ error: "Not Found" }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(object.body, { headers });
});

/* Things to play — the Livehouse open mic's songs and their playlist —
 * live in the same bucket under media/ (media/open-mic/…, uploaded by
 * scripts/open-mic.mjs). Served with byte ranges, so a player can seek and
 * Safari will play them at all. Song files are named by their content and
 * cache forever; a playlist only for a few minutes, so new songs show up. */
app.get("/media/*", async (c) => {
  const key = c.req.path.slice(1);
  if (key === "media/" || key.includes("..")) return c.json({ error: "Not Found" }, 404);
  const ranged = c.req.header("range")?.startsWith("bytes=");
  let object: R2ObjectBody | R2Object | null;
  try {
    object = await c.env.PHOTOS.get(key, ranged ? { range: c.req.raw.headers } : undefined);
  } catch {
    // a range the file can't satisfy
    const head = await c.env.PHOTOS.head(key);
    if (!head) return c.json({ error: "Not Found" }, 404);
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${head.size}` } });
  }
  if (!object || !("body" in object)) return c.json({ error: "Not Found" }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", key.endsWith(".json") ? "public, max-age=300" : "public, max-age=31536000, immutable");
  const r = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (ranged && r) {
    const start = r.suffix !== undefined ? Math.max(0, object.size - r.suffix) : (r.offset ?? 0);
    const end = r.suffix !== undefined ? object.size - 1 : r.length !== undefined ? start + r.length - 1 : object.size - 1;
    headers.set("content-range", `bytes ${start}-${end}/${object.size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
});

app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

/* ---- Per-page link cards ------------------------------------------------
 * WeChat, iMessage, Slack & co. read the <meta> tags out of the *server*
 * response; they never run our JS. So a client-side <head> tweak is invisible
 * to them, and every page would otherwise share the town's card from
 * index.html. A deep link has no file behind it, which means this Worker is
 * the only place that sees the request — the swap happens here.
 *
 * Note that the platforms cache card metadata per URL, so a changed card can
 * take a while to show up on a link that has already been shared. */
type LinkCard = {
  title: string;
  description: string;
  image: string;
  imageAlt: string;
};

const LINK_CARDS: Record<string, LinkCard> = {
  "/apple-album": {
    title: "An Apple A Day - 苹果相册",
    description: "一天一颗小苹果，来自夏天镇的果园 · Daily apple photos from Summer Town.",
    image: "/og/apple-album.jpg",
    imageAlt: "An Apple A Day — a polaroid of the Apple Cottage",
  },
};

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/* Rewrites the card by walking the <meta> tags one at a time. Matching a whole
 * tag (rather than expecting `name="…" content="…"` side by side) matters: the
 * bundler happily wraps a long tag across lines, which silently defeats a
 * naive regex. */
function withCard(html: string, card: LinkCard, pathname: string, origin: string): string {
  const title = escapeAttr(card.title);
  const values: Record<string, string> = {
    title,
    description: escapeAttr(card.description),
    "og:title": title,
    "og:description": escapeAttr(card.description),
    "og:image": escapeAttr(new URL(card.image, origin).toString()),
    "og:image:alt": escapeAttr(card.imageAlt),
    /* apple-album ships as a compact JPEG (WeChat Moments drops thumbnails
     * for large PNGs), so its type must not inherit the shell's image/png. */
    "og:image:type": "image/jpeg",
    "og:url": escapeAttr(new URL(pathname, origin).toString()),
    "twitter:title": title,
    "twitter:description": escapeAttr(card.description),
    "twitter:image": escapeAttr(new URL(card.image, origin).toString()),
  };

  return html
    .replace(/<meta\b[^>]*>/gi, (tag) => {
      const key = /\b(?:property|name)\s*=\s*"([^"]+)"/i.exec(tag)?.[1];
      const value = key === undefined ? undefined : values[key.toLowerCase()];
      if (value === undefined) return tag;
      if (/\bcontent\s*=\s*"/i.test(tag)) {
        return tag.replace(/(\bcontent\s*=\s*")[^"]*(")/i, (_m, before: string, after: string) => before + value + after);
      }
      return tag.replace(/(\s*\/?>)$/, (_m, end: string) => ` content="${value}"${end}`);
    })
    /* <title> is what the crawler falls back to, and what the tab shows. */
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`);
}

/* Artwork — the town's illustrations, scenes, map, textures and screenshots —
 * is kept out of the repo and lives in R2 under art/ (uploaded by
 * scripts/art.mjs). It is served at the root paths it always had, such as
 * /scene-hotel.png. A real file in dist/public still wins, because the assets
 * layer answers before this Worker runs, so only paths with no file get here.
 * Names are stable rather than content-hashed: browsers keep a copy for a day
 * and then revalidate by etag, and the edge cache in front saves R2 reads. */
const ART_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
const ART_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
app.get("/:file{[A-Za-z0-9][A-Za-z0-9@._-]*\\.(?:png|jpe?g|webp)}", async (c) => {
  const file = c.req.param("file");
  const edge = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const hit = await edge?.match(c.req.raw);
  if (hit) return hit;

  const object = await c.env.PHOTOS.get(`art/${file}`, { onlyIf: c.req.raw.headers });
  if (!object) return c.json({ error: "Not Found" }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("content-type")) headers.set("content-type", ART_TYPES[file.split(".").pop()!.toLowerCase()]);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", ART_CACHE);
  // the browser's copy is still current
  if (!("body" in object)) return new Response(null, { status: 304, headers });

  headers.set("content-length", String(object.size));
  const res = new Response(object.body, { headers });
  if (edge) c.executionCtx.waitUntil(edge.put(c.req.url, res.clone()));
  return res;
});

/* The Magic Room moved out: it is now its own Cloudflare Worker at
 * `magic-room.summercommences.com`, built and deployed from the magic-room
 * repo. Keep the old `/magic-room` path alive for bookmarks and for the
 * town's own card, and preserve any query string so `?lang=` still carries
 * the town's language across. Once `public/magic-room/` is deleted these
 * paths no longer match a file, so the wildcard arm is what catches them. */
app.get("/magic-room", (c) => c.redirect(`https://magic-room.summercommences.com/${new URL(c.req.url).search}`, 301));
app.get("/magic-room/*", (c) => c.redirect(`https://magic-room.summercommences.com/${new URL(c.req.url).search}`, 301));

/* Static assets — produced by `vite build` into `dist/public/`. Requests that
 * match a real file (`/`, `/assets/*`, `/logo.svg`, …) are served by the
 * assets layer *before* this Worker runs, so this handler only sees paths with
 * no matching file: `/api/*` (handled above) and client-side routes such as
 * `/town-admin` or `/apple-album`.
 *
 * `env.STATIC` is a Workers Static Assets binding — a Fetcher, so it exposes
 * `fetch()`, not `get()`. Delegating with fetch() returns 404 for an unmatched
 * path; we then serve `/index.html` so the SPA router can resolve the deep
 * link. (Without this, deep links 500 instead of rendering.) */
app.get("*", async (c) => {
  const res = await c.env.STATIC.fetch(c.req.raw);
  if (res.status !== 404) return res;

  const indexUrl = new URL("/index.html", c.req.url).toString();
  const index = await c.env.STATIC.fetch(new Request(indexUrl));

  const pathname = c.req.path.replace(/\/+$/, "") || "/";
  const card = LINK_CARDS[pathname];
  if (!card || !index.ok) return index;

  const headers = new Headers(index.headers);
  /* The body is rewritten, and the runtime has already undone any content
   * encoding, so every validator for the original file has to go. */
  for (const stale of ["content-length", "content-encoding", "etag", "last-modified"]) {
    headers.delete(stale);
  }
  headers.set("content-type", "text/html; charset=utf-8");
  /* The OG card is rewritten per-request. If Cloudflare caches it at the edge,
   * different edges (and WeChat's China-based crawler) can serve a stale
   * snapshot with no OG tags — producing the "domain + URL" fallback card.
   * Never cache the rewritten HTML so every fetch gets fresh tags. */
  headers.set("cache-control", "no-store");
  return new Response(withCard(await index.text(), card, pathname, new URL(c.req.url).origin), {
    status: 200,
    headers,
  });
});

export default app;
