import type { Env } from "../env";
import type { FinderAsk, FinderResult } from "../finder";
import type { Blocks } from "../leftout";
import type { Raw } from "../tidy";

export type KindName = "who" | "company" | "signals" | "buyers";

/** What a caller may say besides the website, already checked. The finder gets it, and copies are kept under it. */
export type Fields = Record<string, string | number>;

/**
 * One of the questions this API answers. Money, pool, copies and errors are the same for all of
 * them and live in ask.ts; here is only what makes them different.
 */
export interface Kind<A> {
  name: KindName;
  /** Where the finder answers it. */
  path: "/find" | "/company" | "/signals" | "/buyers";
  price: "PRICE_WHO_MICRO" | "PRICE_COMPANY_MICRO" | "PRICE_SIGNALS_MICRO" | "PRICE_BUYERS_MICRO";
  /** Its price where that var is missing, as after a deploy with an older config: a new question must not break the pages of the others. */
  usualPrice?: string;
  /** The most that one question may cost us. Taken out of the pool before, settled after. */
  worstMicro: number;
  /** The same for our model alone, where it is more than RULES.modelWorstMicro. */
  modelWorstMicro?: number;
  /** Where each thing in an answer has its price: how many there can be. Otherwise an answer has one price. */
  most?: number;
  /** How long a copy is kept, in milliseconds. */
  keepFound: number;
  keepNothing: number | ((a: A) => number);
  fields(input: Raw): Fields;
  /** Where one call of the finder is not enough. `fresh`: the caller wants no copy. */
  ask?(env: Env, kind: Kind<A>, ask: FinderAsk, fresh: boolean): Promise<FinderResult<A>>;
  /** Checks what the finder said and cuts it to size. Null = not a usable answer. */
  tidy(body: Raw, website: string): A | null;
  /** Is this worth its price? */
  found(a: A): boolean;
  /** With `most`: how many things this answer has. */
  count?(a: A): number;
  why(a: A): string | null;
  /** Other websites whose people it could speak of. */
  speaksOf?(a: A): string[];
  /** Takes out everybody who asked to be left out. Only called when there is somebody. */
  withoutLeftOut(blocks: Blocks, a: A): Promise<A>;
  /** The fields of the public answer that only this question has. */
  say(a: A, fields: Fields): Raw;
}

// A list of kinds holds answers of different shapes; each one only ever meets its own.
export type AnyKind = Kind<any>;
