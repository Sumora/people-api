import { DAY, whole, type Ctx, type Env } from "./env";
import { askAsGuest, questionOf } from "./ask";
import { ApiError, json, readObject } from "./http";
import { KINDS, countsAs, type KindName } from "./kinds";
import { networkWants, takeAll } from "./limits";

/** One question without an account, for the box on our own pages: few a day for each network, and all of them out of one small pot. */

/** Pages that may ask: our own, and those in TRY_ORIGINS. A program can say it is one of them, so the limits count, not this. */
function origin(c: Ctx): string | null {
  const from = c.req.headers.get("origin");
  const good = [c.url.origin, ...(c.env.TRY_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean)];
  return from && good.includes(from) ? from : null;
}

function letIn(c: Ctx): void {
  const from = origin(c);
  c.headers.set("vary", "origin");
  if (!from) throw new ApiError(403, "origin", "This address is for the box on our own page. Programs use /v1 with a key, which is free: see /start.");
  c.headers.set("access-control-allow-origin", from);
}

export function mayTry(c: Ctx): Response {
  letIn(c);
  return new Response(null, { status: 204, headers: { "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } });
}

const over = (env: Env, message: string) => new ApiError(429, "tries_used_up", `${message} A key of your own is free, needs no card and takes a minute.`, { tries_a_day: whole(env.TRIES_PER_DAY, "TRIES_PER_DAY") });

export async function tryOut(c: Ctx): Promise<Response> {
  letIn(c);
  const most = whole(c.env.TRIES_PER_DAY, "TRIES_PER_DAY");
  const { ask, website } = await readObject(c.req);
  if (typeof ask !== "string" || !Object.hasOwn(KINDS, ask)) throw new ApiError(400, "bad_request", `"ask" has to be one of: ${Object.keys(KINDS).join(", ")}.`);
  // Read before it is counted, so a typing mistake costs no try. No other field and no search key gets through.
  const q = questionOf(c.env, ask as KindName, { website, ...(ask === "signals" && { days: 30 }) }, new Headers());
  // A dear question takes more than half of the tries, so there is one of them a day for a network.
  const places = countsAs(q.kind.worstMicro) > 1 ? Math.floor(most / 2) + 1 : 1;
  const { full } = await takeAll(c.env, await networkWants(c, "try", most, most * 4), DAY, places);
  if (full) throw over(c.env, places > 1 ? `Without an account this question can be asked once a day, and it counts as ${places} of your ${most}.` : `Those were your ${most} questions for today.`);
  try {
    return json(200, await askAsGuest(c, q));
  } catch (e) {
    if (e instanceof ApiError && ["free_pool_empty", "free_share_used_up", "free_misses_used_up"].includes(e.code)) throw over(c.env, "Today's free questions on this page are used up.");
    throw e;
  }
}
