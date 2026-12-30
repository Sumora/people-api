import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const VERSION = "0.1.0";
export const HOME = "https://freeapi.trysumora.com";

/** Where `sumora login` keeps the key. The Python package uses the same file. */
export const keyFile = () => {
  const base = process.env.XDG_CONFIG_HOME || (process.platform === "win32" && process.env.APPDATA) || join(homedir(), ".config");
  return join(base, "sumora", "key");
};

export function findKey() {
  if (process.env.SUMORA_API_KEY) return process.env.SUMORA_API_KEY.trim();
  try {
    return readFileSync(keyFile(), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** `code` never changes, the message may. All codes: https://freeapi.trysumora.com/docs#errors */
export class SumoraError extends Error {
  constructor(code, message, status = 0, retryAfter = null) {
    super(message);
    this.name = "SumoraError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export class Sumora {
  #key;
  constructor({ apiKey = findKey(), baseUrl = process.env.SUMORA_BASE_URL || HOME, searchProvider, searchKey, timeoutMs = 120_000 } = {}) {
    this.#key = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
    this.own = searchProvider && searchKey ? { "x-search-provider": searchProvider, "x-search-key": searchKey } : {};
  }

  /** Who runs this company? */
  who(website, { company, country, ...more } = {}) {
    return this.#ask("who", { website, company, country }, more);
  }
  /** What kind of company is this? */
  company(website, { country, ...more } = {}) {
    return this.#ask("company", { website, country }, more);
  }
  /** What happened there lately? */
  signals(website, { days, ...more } = {}) {
    return this.#ask("signals", { website, days }, more);
  }
  /** Who has a reason to buy from you now? Give it your own website. */
  buyers(website, { days, ...more } = {}) {
    return this.#ask("buyers", { website, days }, more);
  }
  /** Credit left, used today, and the prices. */
  account() {
    return this.request("GET", "/v1/account");
  }

  #ask(kind, input, { fresh, idempotencyKey, signal } = {}) {
    const query = new URLSearchParams(Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== ""));
    if (fresh) query.set("fresh", "1");
    return this.request("GET", `/v1/${kind}?${query}`, { headers: { ...this.own, ...(idempotencyKey && { "idempotency-key": idempotencyKey }) }, signal });
  }

  async request(method, path, { body, headers = {}, signal, needsKey = true } = {}) {
    if (needsKey && !this.#key) throw new SumoraError("no_key", "No key yet. Run `npx sumora login`, or set SUMORA_API_KEY.", 401);
    const limit = AbortSignal.timeout(this.timeoutMs);
    let answer, text;
    try {
      answer = await fetch(this.baseUrl + path, {
        method,
        redirect: "error", // the key goes to one place only
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
        headers: { "user-agent": `sumora-js/${VERSION}`, ...(body && { "content-type": "application/json" }), ...(needsKey && { authorization: `Bearer ${this.#key}` }), ...headers },
        body: body && JSON.stringify(body),
      });
      text = await answer.text();
    } catch (e) {
      if (signal?.aborted) throw e;
      throw limit.aborted ? new SumoraError("timeout", `No answer within ${this.timeoutMs / 1000} seconds.`) : new SumoraError("no_connection", `Could not reach ${this.baseUrl}.`);
    }
    let said;
    try {
      said = JSON.parse(text);
    } catch {
      throw new SumoraError("not_json", `${this.baseUrl} gave an answer that is not JSON (status ${answer.status}).`, answer.status);
    }
    if (!answer.ok) throw new SumoraError(said.error ?? "error", said.message ?? `Status ${answer.status}`, answer.status, Number(answer.headers.get("retry-after")) || null);
    return said;
  }
}

export default Sumora;
