// A key on the board. The flaps are the look; the key itself lies over them as text that can be selected.
import { wall } from "./flaps.js";

/** Every flap runs a long way before the key is there. */
export const LAND = { steps: [9, 22], spread: 1.7 };
export const keyFlaps = (box) => wall(box.querySelector(".key-wall .wall"), { letters: "mono" });

export function keyLines(key, { cols, rows }) {
  return Array.from({ length: rows }, (_, i) => ({
    k: 1,
    parts: [
      { at: 0, text: key.slice(i * cols, (i + 1) * cols) },
      ...(i ? [] : [{ at: 0, text: "ppl_live_".slice(0, cols), st: "gold" }]),
    ],
  }));
}
