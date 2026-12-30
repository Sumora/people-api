export type Sure = "sure" | "likely";
export interface Common {
  /** Is there an answer? Only then you pay. */
  found: boolean;
  /** Why nothing was found. */
  why: string | null;
  charged_usd: number;
  credit_left_usd: number;
  /** True when answered from memory. */
  cached: boolean;
  request_id: string;
  seconds: number;
}
export interface PersonAnswer extends Common {
  website: string;
  name: string | null;
  job: string | null;
  sure: Sure | null;
  source: string | null;
  sources: { url: string; title: string }[];
  note: string | null;
}
export interface Fact<T = string> {
  value: T;
  source: string;
  sure: Sure;
  /** Only with size: the words on the page. */
  said?: string;
}
export type FactName = "name" | "legal_name" | "what" | "industry" | "customers" | "address" | "town" | "country" | "size" | "email" | "phone" | "register";
export interface CompanyAnswer extends Common {
  website: string;
  facts: { [K in FactName]?: Fact } & { founded?: Fact<number> };
  links: Record<string, string>;
}
export interface SignalsAnswer extends Common {
  website: string;
  signals: { kind: string; what: string; why: string | null; date: string; source: string; title: string; sure: Sure }[];
  days: number;
  looked_at: string[];
}
export interface BuyersAnswer extends Common {
  /** Look here first: if this is wrong, so are the companies. */
  seller: { website: string; what: string | null; buyers: string | null };
  companies: { company: string; website: string; what: string; kind: string; date: string; source: string; title: string; why: string; sure: Sure }[];
  days: number;
  looked_at: string[];
}
export interface Account {
  credit_left_usd: number;
  used_today_usd: number;
  questions_today: number;
  prices_usd: { who: number; company: number; signals: number; buyers: number };
  own_search_key_price_usd: number;
  created_at: string;
}
export interface Options {
  /** Default: SUMORA_API_KEY, then the key that `sumora login` saved. */
  apiKey?: string | null;
  baseUrl?: string;
  /** Your own key for a web search. Answers cost less then. */
  searchProvider?: string;
  searchKey?: string;
  timeoutMs?: number;
}
export interface Ask {
  /** Look again, do not take an answer from memory. */
  fresh?: boolean;
  /** The same key gives the same answer for 24 hours and is charged once. */
  idempotencyKey?: string;
  signal?: AbortSignal;
}
export class SumoraError extends Error {
  code: string;
  status: number;
  /** Seconds to wait before you ask again, if the API said so. */
  retryAfter: number | null;
}
export class Sumora {
  constructor(options?: Options);
  /** Who runs this company? */
  who(website: string, options?: Ask & { company?: string; country?: string }): Promise<PersonAnswer>;
  /** What kind of company is this? */
  company(website: string, options?: Ask & { country?: string }): Promise<CompanyAnswer>;
  /** What happened there lately? */
  signals(website: string, options?: Ask & { days?: number }): Promise<SignalsAnswer>;
  /** Who has a reason to buy from you now? Give it your own website. */
  buyers(website: string, options?: Ask & { days?: number }): Promise<BuyersAnswer>;
  /** Credit left, used today, and the prices. */
  account(): Promise<Account>;
}
export const VERSION: string;
export default Sumora;
