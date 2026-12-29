import "./common.js";
import { reach } from "./liquid.js";

// The list at the side shows where you are.
const links = new Map([...document.querySelectorAll(".toc a")].map((a) => [a.hash.slice(1), a]));
const heads = [...links.keys()].map((id) => document.getElementById(id));
let on = null;
function look() {
  const past = heads.filter((h) => h.getBoundingClientRect().top < 140);
  const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  const now = links.get((end ? heads : past).at(-1)?.id);
  if (now === on) return;
  on?.removeAttribute("aria-current");
  now?.setAttribute("aria-current", "true");
  on = now;
}
// The list stays where it is while the dark grounds pass under it, so each of its lines takes the colour that can be read there.
const list = document.querySelector(".toc");
const dark = [...document.querySelectorAll(".band .ground")];
function shade() {
  if (getComputedStyle(list).position !== "sticky") return;
  const near = dark.filter((e) => ((r) => r.bottom > -99 && r.top < innerHeight + 99)(e.getBoundingClientRect())).map((e) => reach(e, list.getBoundingClientRect().left + 50));
  for (const a of links.values()) {
    const b = a.getBoundingClientRect();
    const mid = (b.top + b.bottom) / 2;
    a.toggleAttribute("data-ink", near.some(([from, to]) => mid > from && mid < to));
    // Right on an edge no colour can be read.
    a.toggleAttribute("data-cut", near.some((ends) => ends.some((y) => Math.abs(y - mid) < 12)));
  }
}
setInterval(shade, 300); // the edges move by themselves too
let asked = 0;
addEventListener("scroll", () => (asked ||= requestAnimationFrame(() => ((asked = 0), look(), shade()))), { passive: true });
look();
shade();
