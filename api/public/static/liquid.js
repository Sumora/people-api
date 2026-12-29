// What moves on every page besides the ribbon: words that melt into other words, the line under a word that somebody
// types, the edges of the coloured grounds, and headlines that run together when they come into view.
import { ribbon, still } from "./ribbon.js";

const NS = "http://www.w3.org/2000/svg";
/** Work for each frame, only while the element is on the screen. */
function whileSeen(el, frame) {
  let raf = 0;
  const step = (now) => {
    frame(now);
    raf = requestAnimationFrame(step);
  };
  new IntersectionObserver(([e]) => {
    cancelAnimationFrame(raf);
    if (e.isIntersecting) raf = requestAnimationFrame(step);
  }).observe(el);
}

// ── Words that melt ──────────────────────────────────────────────────────────────────────────────

/** The filter that lets two blurred words run into each other like ink. */
const goo = document.createElementNS(NS, "svg");
goo.setAttribute("class", "goo");
goo.setAttribute("aria-hidden", "true");
goo.innerHTML = `<filter id="goo" x="-5%" y="-20%" width="110%" height="140%"><feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -6.5"/></filter>`;
document.body.append(goo);
const plain = matchMedia("(pointer: coarse)").matches;

/** Puts other words into an element. They are there at once for screen readers; only the look takes its time. */
export function melt(el, text, { blur = 9, ms = 760 } = {}) {
  const before = el.dataset.melt ?? el.textContent;
  if (before === text) return;
  el.dataset.melt = text;
  if (still) return void (el.textContent = text);
  const [now, old] = [text, before].map((t) => Object.assign(document.createElement("span"), { textContent: t }));
  old.setAttribute("aria-hidden", "true");
  el.classList.add("melt");
  el.replaceChildren(now, old);
  if (!plain) el.style.filter = "url(#goo)";
  const face = (e, f) => {
    e.style.opacity = String(f ** 0.5);
    e.style.filter = f > 0.995 ? "" : `blur(${Math.min(60, blur / Math.max(f, 0.02) - blur).toFixed(2)}px)`;
  };
  face(now, 0);
  const t0 = performance.now();
  const step = (t) => {
    if (now.parentNode !== el) return; // other words came in between
    const p = Math.min(1, Math.max(0, (t - t0) / ms));
    face(now, p);
    face(old, 1 - p);
    if (p < 1) return requestAnimationFrame(step);
    el.style.filter = "";
    el.classList.remove("melt");
    el.textContent = text;
  };
  requestAnimationFrame(step);
}

/** Long words in smaller letters, so that every answer fills about the same room. */
export const sizeOf = (s) => (s.length <= 18 ? 1 : s.length <= 26 ? 0.84 : s.length <= 44 ? 0.62 : s.length <= 80 ? 0.46 : s.length <= 130 ? 0.36 : 0.29);

// ── The line under a word that somebody types ────────────────────────────────────────────────────

/** The word is as large as the room lets it be, and stands on a small ribbon that waves while the page is busy. */
export function field(el) {
  const input = el.querySelector("input, textarea");
  const ghost = el.querySelector(".ghost");
  const [under, over] = el.querySelectorAll("path");
  const svg = el.querySelector("svg");
  let busy = false, heat = 0, t = 0, was = performance.now();

  const fit = () => {
    if (!ghost) return;
    ghost.textContent = input.value || input.placeholder;
    el.toggleAttribute("data-empty", !input.value);
    const row = el.parentElement;
    const room = row.parentElement.clientWidth - (row.querySelector(".go")?.offsetWidth ?? 0) - 26;
    const base = parseFloat(getComputedStyle(row.parentElement).fontSize);
    const wide = ghost.scrollWidth / parseFloat(getComputedStyle(ghost).fontSize);
    const least = innerWidth <= 760 ? 25 : 30;
    row.style.setProperty("--fit", String(Math.max(least / base, Math.min(1, room / (wide * base)))));
  };
  const paint = (now) => {
    const dt = Math.min(0.05, (now - was) / 1000);
    was = now;
    heat += ((busy ? 1 : 0) - heat) * (1 - Math.exp(-dt * 4));
    t += dt * (1 + heat * 7);
    const w = svg.clientWidth, h = svg.clientHeight;
    if (!w) return;
    const N = Math.max(14, Math.round(w / 14));
    let up = "", low = "", dark = "";
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * w;
      const end = Math.min(1, Math.min(i, N - i) / 1.2);
      const mid = h * 0.45 + Math.sin(x * 0.021 - t * 1.5) * h * (0.07 + heat * 0.2);
      const thick = end * h * (0.17 + 0.07 * Math.sin(x * 0.012 + t * 0.8) + heat * 0.12 * Math.sin(x * 0.03 - t * 1.8));
      up += `${i ? "L" : "M"}${x.toFixed(1)},${(mid - thick).toFixed(2)}`;
      low = `L${x.toFixed(1)},${(mid + thick).toFixed(2)}${low}`;
      dark += `${i ? "L" : "M"}${x.toFixed(1)},${(mid + thick * 0.9).toFixed(2)}`;
    }
    over.setAttribute("d", `${up}${low}Z`);
    under.setAttribute("d", dark);
    under.setAttribute("stroke-width", String(h * 0.1));
  };
  el.dataset.live = "";
  input.addEventListener("input", fit);
  input.addEventListener("change", fit); // a browser fills in by itself
  new ResizeObserver(() => (fit(), still && paint(performance.now()))).observe(ghost ? el.parentElement.parentElement : el);
  document.fonts?.ready.then(fit);
  fit();
  if (!still) whileSeen(el, paint);
  return { look: fit, busy: (on) => (busy = ribbon.busy = on) };
}
/** The fields of plain forms. The others are started by the script of their page. */
for (const el of document.querySelectorAll("[data-line]")) field(el);

// ── Grounds with liquid edges ────────────────────────────────────────────────────────────────────

/** The same line as `edge` in layout.ts, which draws it for whoever has no scripts. */
const height = (x, t, k, f) => 50 + Math.sin(x * 0.0052 * f + k + t * 0.35) * 30 + Math.sin(x * 0.0113 * f - k * 2 - t * 0.5) * 16;
const edge = (t, k, f) => {
  let d = "";
  for (let i = 0; i <= 24 * f; i++) {
    const x = (i / (24 * f)) * 1000;
    d += `${i ? "L" : "M"}${x.toFixed(1)},${height(x, t, k, f).toFixed(1)}`;
  }
  return d;
};
/** Where a ground begins and ends, in the window, straight above and below a place. */
export function reach(el, left) {
  const r = el.getBoundingClientRect();
  const [k, f] = el.dataset.ground.split(" ").map(Number);
  const h = el.firstElementChild.getBoundingClientRect().height / 100;
  const [x, t] = [((left - r.left) / r.width) * 1000, still ? 0 : performance.now() / 1000];
  return [r.top - (100 - height(x, t, k, f)) * h, r.bottom + height(x, t, k + 2, f) * h];
}
if (!still) {
  for (const el of document.querySelectorAll("[data-ground]")) {
    const [k, f] = el.dataset.ground.split(" ").map(Number);
    const [a, b] = el.querySelectorAll("path");
    whileSeen(el, (now) => {
      a.setAttribute("d", `${edge(now / 1000, k, f)}V101H0Z`);
      b?.setAttribute("d", `${edge(now / 1000, k + 2, f)}V-1H0Z`);
    });
  }

  // Headlines below the first screen run together when they come up. What can be seen already stays as it is.
  const io = new IntersectionObserver((all) => {
    for (const e of all) if (e.isIntersecting) e.target.classList.remove("wet"), io.unobserve(e.target);
  }, { rootMargin: "0px 0px -12% 0px" });
  for (const el of document.querySelectorAll("[data-wet]")) {
    if (el.getBoundingClientRect().top < innerHeight) continue;
    el.classList.add("wet");
    io.observe(el);
  }
}
