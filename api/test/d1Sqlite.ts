/* Test helper: a minimal D1Database backed by Node's built-in `node:sqlite`,
 * so Drizzle queries can run against a real SQLite in unit tests. It covers
 * only what drizzle-orm/d1 calls (prepare → bind → run / all / raw). */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../db/migrations");

/** A fresh in-memory database with every migration in db/migrations applied. */
export function migratedSqlite(): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
  return sqlite;
}

export function d1FromSqlite(sqlite: DatabaseSync): D1Database {
  const statement = (sql: string, params: SQLInputValue[]) => ({
    bind: (...next: SQLInputValue[]) => statement(sql, next),
    run: async () => {
      const r = sqlite.prepare(sql).run(...params);
      return {
        success: true,
        results: [],
        meta: { changes: Number(r.changes) },
      };
    },
    all: async () => ({
      success: true,
      results: sqlite.prepare(sql).all(...params),
      meta: {},
    }),
    raw: async () => {
      const st = sqlite.prepare(sql);
      st.setReturnArrays(true);
      return st.all(...params);
    },
  });
  return {
    prepare: (sql: string) => statement(sql, []),
  } as unknown as D1Database;
}
