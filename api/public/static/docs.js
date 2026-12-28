import "./common.js";
import "./flaps.js";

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
let asked = 0;
addEventListener("scroll", () => (asked ||= requestAnimationFrame(() => ((asked = 0), look()))), { passive: true });
look();
