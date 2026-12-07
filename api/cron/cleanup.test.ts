import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { handleScheduled } from "./cleanup";
import { d1FromSqlite, migratedSqlite } from "../test/d1Sqlite";

const DAY = 86_400_000;
const IP_TABLES = [
  "wishes",
  "postcards",
  "apple_comments",
  "apple_likes",
] as const;

function seed(sqlite: DatabaseSync, now: number) {
  const old = now - 31 * DAY;
  const recent = now - 29 * DAY;
  for (const [createdAt, ip] of [
    [old, "203.0.113.1"],
    [recent, "203.0.113.2"],
  ] as const) {
    sqlite
      .prepare(
        "INSERT INTO wishes (text, accent, ip, created_at) VALUES ('a', 'b', ?, ?)"
      )
      .run(ip, createdAt);
    sqlite
      .prepare(
        "INSERT INTO postcards (message, signature, doodle, ip, created_at) VALUES ('a', 'b', 'c', ?, ?)"
      )
      .run(ip, createdAt);
    sqlite
      .prepare(
        "INSERT INTO apple_comments (nickname, body, ip, created_at) VALUES ('a', 'b', ?, ?)"
      )
      .run(ip, createdAt);
    sqlite
      .prepare(
        "INSERT INTO apple_likes (photo_id, device, day, ip, created_at) VALUES (1, ?, 'd', ?, ?)"
      )
      .run(ip, ip, createdAt);
  }
}

function ips(sqlite: DatabaseSync, table: string) {
  return sqlite
    .prepare(`SELECT ip FROM ${table} ORDER BY created_at`)
    .all()
    .map(r => r.ip);
}

async function runCleanup(sqlite: DatabaseSync) {
  const env = { DB: d1FromSqlite(sqlite) } as Env;
  await handleScheduled({} as ScheduledController, env, {} as ExecutionContext);
}

afterEach(() => vi.restoreAllMocks());

describe("handleScheduled", () => {
  it("clears ip on submissions older than 30 days and keeps the rows", async () => {
    const sqlite = migratedSqlite();
    seed(sqlite, Date.now());

    await runCleanup(sqlite);

    for (const table of IP_TABLES) {
      expect(ips(sqlite, table), table).toEqual([null, "203.0.113.2"]);
    }
  });

  it("still trims old page_visits", async () => {
    const sqlite = migratedSqlite();
    const now = Date.now();
    const insert = sqlite.prepare(
      "INSERT INTO page_visits (visitor_hash, path, visited_at) VALUES ('h', '/', ?)"
    );
    insert.run(now - 91 * DAY);
    insert.run(now - DAY);

    await runCleanup(sqlite);

    expect(
      sqlite.prepare("SELECT count(*) AS n FROM page_visits").get()?.n
    ).toBe(1);
  });

  it("keeps going when one table fails", async () => {
    const sqlite = migratedSqlite();
    seed(sqlite, Date.now());
    sqlite.exec("DROP TABLE postcards");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await runCleanup(sqlite);

    expect(warn).toHaveBeenCalledWith(
      "postcards ip cleanup failed:",
      expect.anything()
    );
    for (const table of ["wishes", "apple_comments", "apple_likes"]) {
      expect(ips(sqlite, table), table).toEqual([null, "203.0.113.2"]);
    }
  });
});
