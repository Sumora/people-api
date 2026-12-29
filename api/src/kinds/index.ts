import { RULES, whole, type Env } from "../env";
import { buyers } from "./buyers";
import { company } from "./company";
import type { AnyKind, KindName } from "./kind";
import { signals } from "./signals";
import { who } from "./who";

export type { AnyKind, Fields, KindName } from "./kind";

/** The questions this API answers, in the order they are shown. */
export const KINDS: Record<KindName, AnyKind> = { who, company, signals, buyers };

/** What one answer costs, or each thing in it, in millionths of a dollar. */
export const priceOf = (env: Env, kind: AnyKind): number => whole(env[kind.price] || kind.usualPrice, kind.price);

/** As how many of the usual questions one counts that may cost us so much. */
export const countsAs = (worst: number, usual: number = RULES.usualWorstMicro): number => Math.max(1, Math.ceil(worst / usual));
