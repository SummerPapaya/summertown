/* Cron-triggered cleanup. Bound via wrangler.toml `triggers.crons`.
 *
 * Runs once an hour on the production worker:
 *  - trims old `page_visits` rows (older than 90 days) and `rate_limits`
 *    bucket rows past their `resetAt`, which keeps the D1 storage quota
 *    healthy;
 *  - clears the `ip` column on user submissions (wishes, postcards, apple
 *    comments, apple likes) once they are older than 30 days. The IP is only
 *    kept for short-term abuse review; the rows themselves stay.
 *
 * Each step has its own try/catch so one failing table never stops the rest.
 */

import { and, isNotNull, lt } from "drizzle-orm";
import { getDb } from "../queries/connection";
import {
  appleComments,
  appleLikes,
  pageVisits,
  postcards,
  rateLimits,
  wishes,
} from "@db/schema";

const DAY_MS = 86_400_000;
const NINETY_DAYS_MS = 90 * DAY_MS;
/** How long a submitter's IP is kept on the row for abuse review. */
export const IP_RETENTION_MS = 30 * DAY_MS;

/** Tables whose `ip` column is cleared after IP_RETENTION_MS. */
const IP_TABLES = [
  ["wishes", wishes],
  ["postcards", postcards],
  ["apple_comments", appleComments],
  ["apple_likes", appleLikes],
] as const;

export async function handleScheduled(
  _controller: ScheduledController,
  env: Env,
  _ctx: ExecutionContext,
): Promise<void> {
  const db = getDb(env);
  const now = Date.now();
  const cutoff = new Date(now - NINETY_DAYS_MS);

  try {
    await db.delete(pageVisits).where(lt(pageVisits.visitedAt, cutoff));
  } catch (err) {
    console.warn("page_visits cleanup failed:", err);
  }

  try {
    await db.delete(rateLimits).where(lt(rateLimits.resetAt, new Date(now)));
  } catch (err) {
    console.warn("rate_limits cleanup failed:", err);
  }

  const ipCutoff = new Date(now - IP_RETENTION_MS);
  for (const [name, table] of IP_TABLES) {
    try {
      // `ip IS NOT NULL` keeps the hourly run from rewriting rows that were
      // already cleared (D1 bills rows written).
      await db
        .update(table)
        .set({ ip: null })
        .where(and(lt(table.createdAt, ipCutoff), isNotNull(table.ip)));
    } catch (err) {
      console.warn(`${name} ip cleanup failed:`, err);
    }
  }
}
