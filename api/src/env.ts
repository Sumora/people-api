import type { Finder } from "./finder";

/** What somebody pays and what they get. */
export interface Pack {
  id: string;
  usd: number;
  credit_usd: number;
  product: string;
  /** The part of the price that may go into searches, when it is not PAID_SEARCH_SHARE. */
  search_share?: number;
}

export interface Env {
  DB: D1Database;
  FINDER?: DurableObjectNamespace<Finder>;
  /** Local work and self-hosting without containers: ask this address instead. */
  FINDER_URL?: string;
  /** Where the finder's containers are looked after, best where they run: "enam", "weur", ... Empty: where the first question came from. */
  FINDER_NEAR?: string;
  /** "1": the first container never sleeps. Costs its memory and disk around the clock. */
  FINDER_AWAKE?: string;
  /** Secrets */
  HASH_SALT?: string;
  FINDER_SECRET?: string;
  RESEND_API_KEY?: string;
  DODO_API_KEY?: string;
  DODO_WEBHOOK_KEY?: string;
  /** Both together put "Continue with Google" beside the e-mail field. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Vars */
  /** A list, or the same as JSON text (from .dev.vars). */
  PACKS: Pack[] | string;
  PAID_SEARCH_SHARE: string;
  DODO_URL: string;
  API_ON: string;
  /** What one answer costs, in millionths of a dollar. */
  PRICE_WHO_MICRO: string;
  PRICE_COMPANY_MICRO: string;
  PRICE_SIGNALS_MICRO: string;
  /** For each company that is named. Half a cent when it is missing. */
  PRICE_BUYERS_MICRO?: string;
  OWN_KEY_PRICE_MICRO: string;
  CREDIT_MICRO: string;
  POOL_USD_PER_DAY: string;
  /** What one account may take out of the pool in a day. */
  ACCOUNT_POOL_USD_PER_DAY: string;
  /** Our model, for questions that neither the pool nor bought credit pays. */
  MODEL_USD_PER_DAY: string;
  FREE_MISSES_PER_DAY: string;
  OWN_KEY_MISSES_PER_DAY: string;
  CODE_MAILS_PER_DAY: string;
  NEW_ACCOUNTS_PER_DAY: string;
  SEARCH_PROVIDERS: string;
  MAIL_FROM: string;
  REMOVE_MAIL: string;
  REPO_URL: string;
  /** Questions without an account: how many a day from one network, and what all of them may take out of the pool. "0" closes it. */
  TRIES_PER_DAY: string;
  TRY_USD_PER_DAY: string;
  /** For the pool of events that "buyers" chooses from: web searches in a day, for all together. "0": only the registers fill it. Missing: nothing does. */
  EVENT_SEARCHES_PER_DAY?: string;
  /** What our model may cost for that in a day. */
  EVENT_MODEL_USD_PER_DAY?: string;
  /** Other websites whose pages may ask such a question, with commas between them. */
  TRY_ORIGINS?: string;
  /** Send visitors of the front page here instead. Empty: our own front page. */
  HOME_URL?: string;
}

/** Everything one request carries around. */
export interface Ctx {
  req: Request;
  url: URL;
  env: Env;
  exec: ExecutionContext;
  /** Headers to put on the answer, whether it goes well or not. */
  headers: Headers;
  /** The request's own number, also in the answer. */
  id: string;
}

/** Fixed numbers. What an operator may want to change is a var instead. */
export const RULES = {
  codeMinutes: 10,
  codeTries: 5,
  codesPerAddressAndNetwork: 5,
  codesPerAddressAndDay: 15,
  codesPerNetworkAndDay: 10,
  accountsPerNetworkAndDay: 3,
  removalsPerNetworkAndDay: 20,
  /** The same for a whole IPv6 /48, which one customer can own. */
  codesPerWideNetwork: 30,
  accountsPerWideNetwork: 6,
  removalsPerWideNetwork: 40,
  /** This part of the daily codes is for everybody. The rest is kept for addresses that have an account. */
  codesForAll: 2 / 3,
  accountsPerDomainAndDay: 4,
  removalMailsPerDay: 30,
  removalsInOneList: 200,
  /** The most that our model may cost for one question. */
  modelWorstMicro: 4_000,
  /** What a name costs us as a rule. Only for sentences like "about 100 names a day". */
  usualNameMicro: 3_000,
  sessionDays: 30,
  keysPerAccount: 10,
  newKeysPerDay: 20,
  checkoutsPerDay: 20,
  asksPerMinute: 30,
  asksAtOnce: 3,
  reserveMinutes: 5,
  finderSeconds: 120,
  keepLogDays: 30,
  keepOpenCheckoutDays: 30,
  /** The pool of events for "buyers": how long a row and what we read of a seller is kept. */
  keepEventDays: 30,
  keepSellerDays: 30,
  /** One piece of work for the collector: so many stories are checked, with so many searches and so much money at the most. */
  storiesAtOnce: 8,
  searchesAtOnce: 24,
  /** So many stories that one question found on its way are kept, for so many days, to be checked last. */
  storiesOfQuestion: 5,
  keepAskedDays: 3,
  collectWorstMicro: 30_000,
  collectSeconds: 100,
  bodyBytes: 10_240,
  hookBytes: 262_144,
  /** Apps that are signed in (OAuth). */
  appCodeSeconds: 60,
  appTokenSeconds: 3_600,
  /** An app that did not ask for a new token for so long has to sign in again. */
  appDays: 60,
  appsPerAccount: 20,
  allowsPerDay: 50,
  allowMinutes: 10,
  refreshesPerMinute: 10,
  /** So long the same refresh token may come twice. */
  refreshAgainSeconds: 30,
  registrationsPerMinute: 20,
  appLooksPerMinute: 30,
  googlePerMinute: 20,
  appFileBytes: 5_120,
} as const;

export const MINUTE = 60_000;
export const DAY = 86_400_000;

/** A var that has to be a whole number of zero or more. A typing mistake must not make things free. */
export function whole(value: string | undefined, name: string): number {
  const n = Number(value);
  if (value === undefined || value.trim() === "" || !Number.isSafeInteger(n) || n < 0) throw new Error(`var ${name} is not a whole number`);
  return n;
}

export function usdToMicro(value: string | undefined, name: string): number {
  const n = Number(value);
  if (value === undefined || value.trim() === "" || !Number.isFinite(n) || n < 0) throw new Error(`var ${name} is not a number`);
  return Math.round(n * 1e6);
}

export const providers = (env: Env): string[] => env.SEARCH_PROVIDERS.split(",").map((p) => p.trim()).filter(Boolean);

export const usd = (micro: number): number => micro / 1e6;

/** For sentences: "2 cents", "0.1 cents", "1 cent", "half a cent". */
export const cents = (micro: number): string => micro === 5_000 ? "half a cent" : `${micro / 10_000} cent${micro === 10_000 ? "" : "s"}`;

export function secret(env: Env, name: "HASH_SALT" | "FINDER_SECRET"): string {
  const value = env[name];
  if (!value || value.length < 16) throw new Error(`secret ${name} is missing or too short`);
  return value;
}
