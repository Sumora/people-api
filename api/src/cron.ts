import { DAY, RULES, type Env } from "./env";
import { collect } from "./events";
import { keepAwake } from "./finder";
import { sendRemovalList } from "./leftout";
import { releaseStuck } from "./money";

const OFTEN = "*/5 * * * *";

/** Every 5 minutes: give back stuck reservations, and one piece of work for the pool of events. At every other time in the config, once an hour: delete what is old. */
export async function runCron(env: Env, cron: string): Promise<void> {
  await releaseStuck(env);
  if (cron === OFTEN) return void (await Promise.all([keepAwake(env), collect(env)]));
  await forget(env);
  await sendRemovalList(env);
}

/** Deletes everything whose time is over. What is kept for how long also stands on /privacy. */
export async function forget(env: Env): Promise<void> {
  const now = Date.now();
  const { DB } = env;
  await DB.batch([
    ...["answers", "codes", "sessions", "counters", "apps", "app_tokens", "app_codes", "events", "sellers"].map((t) => DB.prepare(`DELETE FROM ${t} WHERE expires_at <= ?1`).bind(now)),
    DB.prepare("DELETE FROM questions WHERE created_at < ?1").bind(now - RULES.keepLogDays * DAY),
    DB.prepare("DELETE FROM purchases WHERE state = 'open' AND created_at < ?1").bind(now - RULES.keepOpenCheckoutDays * DAY),
    DB.prepare("DELETE FROM idempotency WHERE created_at < ?1").bind(now - DAY),
    DB.prepare("DELETE FROM pool WHERE day < ?1").bind(new Date(now - 90 * DAY).toISOString().slice(0, 10)),
  ]);
}
