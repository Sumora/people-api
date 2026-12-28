import type { Blocks } from "../leftout";
import type { Raw } from "../tidy";

export type KindName = "who" | "company" | "signals";

/** What a caller may say besides the website, already checked. The finder gets it, and copies are kept under it. */
export type Fields = Record<string, string | number>;

/**
 * One of the questions this API answers. Money, pool, copies and errors are the same for all of
 * them and live in ask.ts; here is only what makes them different.
 */
export interface Kind<A> {
  name: KindName;
  /** Where the finder answers it. */
  path: "/find" | "/company" | "/signals";
  price: "PRICE_WHO_MICRO" | "PRICE_COMPANY_MICRO" | "PRICE_SIGNALS_MICRO";
  /** The most that one question may cost us. Taken out of the pool before, settled after. */
  worstMicro: number;
  /** How long a copy is kept, in milliseconds. */
  keepFound: number;
  keepNothing: number;
  fields(input: Raw): Fields;
  /** Checks what the finder said and cuts it to size. Null = not a usable answer. */
  tidy(body: Raw, website: string): A | null;
  /** Is this worth its price? */
  found(a: A): boolean;
  why(a: A): string | null;
  /** Takes out everybody who asked to be left out. Only called when there is somebody. */
  withoutLeftOut(blocks: Blocks, a: A): Promise<A>;
  /** The fields of the public answer that only this question has. */
  say(a: A, fields: Fields): Raw;
}

// A list of kinds holds answers of different shapes; each one only ever meets its own.
export type AnyKind = Kind<any>;
