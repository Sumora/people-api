import { Container } from "@cloudflare/containers";
import { RULES, secret, type Env } from "./env";
import type { Kind } from "./kinds/kind";
import { object, type Raw } from "./tidy";

/** What the Worker asks the finder: the website, the fields of this kind of question, and who pays for searches. */
export interface FinderAsk {
  website: string;
  search?: { provider: string; key: string };
  pool: boolean;
  paid?: boolean;
  /** Look again: pages that the finder read a moment ago for another question do not count. */
  fresh?: boolean;
  [field: string]: unknown;
}

/** What a question cost us, in micro-dollars. null = the finder did not say, so it counts as the worst case. */
export interface Bill {
  /** Searches and model. */
  cost: number | null;
  /** The model alone: with a caller's own search key `cost` also holds searches that they pay themselves. */
  model: number | null;
  /** How often the web was searched. */
  searches: number;
}

export type FinderResult<A> = { bill: Bill } & (
  | { kind: "answer"; answer: A }
  | { kind: "refused"; error: string }
  /** `busy`: too many questions at once, and this one was not even begun. */
  | { kind: "trouble"; busy: boolean }
);

interface Reply {
  asked: boolean;
  status: number;
  text: string;
}

/** So many questions share the first container's small processor before the second one gets the next. */
const SHARE = 3;
/** So many it takes at once: AT_ONCE in the finder's server.py. */
const FULL = 12;

/** The container with the Python finder. The same class is the Durable Object that looks after it. */
export class Finder extends Container<Env> {
  override defaultPort = 8080;
  override sleepAfter = "10m";
  override enableInternet = true;

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    // Secrets for the finder are set on the Worker as FINDER_ENV_<NAME> and arrive there as <NAME>.
    const forFinder: Record<string, string> = { HOST: "0.0.0.0", INTERNAL_SECRET: env.FINDER_SECRET ?? "" };
    for (const [name, value] of Object.entries(env)) {
      if (name.startsWith("FINDER_ENV_") && typeof value === "string") forFinder[name.slice("FINDER_ENV_".length)] = value;
    }
    this.envVars = forFinder;
  }

  /** Questions that are with this container right now. */
  private asking = 0;
  /** This object has seen its door open, and hears when the container stops. */
  private seenOpen = false;

  /** Null: `most` questions are here already, and this one was not begun. */
  async ask(path: string, body: string, internal: string, most = Infinity): Promise<Reply | null> {
    if (this.asking >= most) return null;
    this.asking++;
    try {
      // Knocking first is another journey to the container for every question, so only when it may be shut.
      const open = this.seenOpen && this.ctx.container?.running === true && (await this.getState()).status === "healthy";
      if (!open) {
        try {
          await this.start8080();
        } catch {
          return { asked: false, status: 503, text: "" };
        }
      }
      const res = await this.containerFetch(`http://finder${path}`, request(body, internal), 8080);
      const text = await res.text();
      return { asked: !notBegun(res.status, text), status: res.status, text };
    } finally {
      this.asking--;
    }
  }

  private async start8080(): Promise<void> {
    await this.startAndWaitForPorts({ ports: 8080, cancellationOptions: { portReadyTimeoutMS: 45_000 } });
    this.seenOpen = true;
  }

  /** Starts it when it sleeps, and puts off its next sleep. */
  async stayAwake(): Promise<void> {
    await this.start8080();
    this.renewActivityTimeout();
  }
}

/**
 * With these words nobody has begun with the question, so another container may be asked: the finder says that it is about to
 * stop, because a new version comes; or `Container` says that it could not start one, or that nobody listens in it. Of a
 * connection that broke we do not know that, and it could cost twice.
 */
function notBegun(status: number, text: string): boolean {
  if (status === 503) return text.startsWith('{"error": "leaving"') || text.startsWith("There is no Container instance available");
  return status === 500 && /^(Failed to start container: |Error proxying request to container: .*the container is not listening)/i.test(text);
}

const request = (body: string, internal: string) => ({
  method: "POST",
  headers: { "content-type": "application/json", "x-internal": internal },
  body,
});

async function send(env: Env, path: string, body: string): Promise<Reply> {
  const internal = secret(env, "FINDER_SECRET");
  if (env.FINDER_URL) {
    const res = await fetch(new URL(path, env.FINDER_URL), request(body, internal));
    return { asked: true, status: res.status, text: await res.text() };
  }
  if (!env.FINDER) throw new Error("neither FINDER nor FINDER_URL is set");
  return askContainers(env, env.FINDER, path, body, internal);
}

/**
 * The first container gets every question as long as it has room, so it stays awake: by chance between two,
 * each of them sleeps now and then, and who meets a sleeping one waits until it has started. The second one
 * helps out when the first is full, or does not start.
 */
async function askContainers(env: Env, finder: NonNullable<Env["FINDER"]>, path: string, body: string, internal: string): Promise<Reply> {
  const both = [container(env, finder, 0), container(env, finder, 1)];
  const shut = new Set<unknown>();
  // Up to its share, then up to what a container takes at once, and then it has to wait there for a place.
  for (const most of [SHARE, FULL, Infinity]) {
    for (const one of both) {
      if (shut.has(one)) continue;
      const reply = await one.ask(path, body, internal, most);
      if (reply?.asked) return reply;
      if (reply) shut.add(one);
    }
  }
  return { asked: false, status: 503, text: "" };
}

/** An object stays for ever where it was first asked for. So the place is in the name: another place, other objects. */
function container(env: Env, finder: NonNullable<Env["FINDER"]>, n: number) {
  const near = env.FINDER_NEAR as DurableObjectLocationHint | undefined;
  return finder.get(finder.idFromName(near ? `${near}-${n}` : `instance-${n}`), near && { locationHint: near });
}

/** For the cron, every 5 minutes: with FINDER_AWAKE="1" the first container never sleeps, so nobody waits for its start. */
export async function keepAwake(env: Env): Promise<void> {
  if (env.FINDER_AWAKE !== "1" || !env.FINDER || env.FINDER_URL) return;
  await container(env, env.FINDER, 0).stayAwake().catch(() => console.error("the first container did not start"));
}

/** What the finder said, not yet read as an answer. null = it did not answer in time, or not at all. */
export interface Said {
  asked: boolean;
  status: number;
  body: Raw;
  bill: Bill;
}

export async function sayTo(env: Env, path: string, body: string, seconds: number = RULES.finderSeconds): Promise<Said | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const reply = await Promise.race([
      send(env, path, body),
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new Error("too slow")), seconds * 1000);
      }),
    ]);
    let said: Raw = {};
    try {
      said = object(JSON.parse(reply.text));
    } catch {}
    return { asked: reply.asked, status: reply.status, body: said, bill: billOf(said) };
  } catch {
    // Never log the error itself: it could quote the request, and with it a caller's search key.
    console.error(`finder ${path}: no answer`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const askFinder = async <A>(env: Env, kind: Kind<A>, ask: FinderAsk): Promise<FinderResult<A>> => resultOf(kind, ask.website, await sayTo(env, kind.path, JSON.stringify(ask)));

export function resultOf<A>(kind: Kind<A>, website: string, reply: Said | null): FinderResult<A> {
  if (!reply) return { kind: "trouble", busy: false, bill: { cost: null, model: null, searches: 0 } };
  const { body, bill } = reply;
  // It never reached the finder, so it cannot have cost anything.
  if (!reply.asked) return { kind: "trouble", busy: false, bill: { cost: 0, model: 0, searches: 0 } };

  if (reply.status === 400) return { kind: "refused", error: String(body.error ?? ""), bill: { ...bill, cost: bill.cost ?? 0, model: bill.model ?? 0 } };
  // 502 = its model or its search was down. That is an outage and no answer, but it can have cost something.
  const answer = reply.status === 200 ? kind.tidy(body, website) : null;
  if (answer) return { kind: "answer", answer, bill };
  console.error(`finder ${kind.path}: trouble, status ${reply.status}`);
  return { kind: "trouble", busy: body.error === "busy", bill };
}

/** 403, 404 and "busy" come with a cost of 0: nothing was searched and no model was asked. */
function billOf(body: Raw): Bill {
  const cost = costOf(body.cost_usd);
  const searches = Number.isSafeInteger(body.searches) && Number(body.searches) > 0 ? Number(body.searches) : 0;
  return { cost, model: costOf(body.model_usd) ?? (cost === 0 ? 0 : null), searches };
}

const costOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.ceil(v * 1e6) : null);
