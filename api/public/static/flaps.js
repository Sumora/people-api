// The split-flap engine: a wall of letter flaps on one canvas. A wall is a grid of small flaps; a line on it is printed
// on flaps of one to four times that size, so everything stays on the same lattice. Only flaps that move are
// drawn again, all walls share one clock, and the clock stops when nothing turns.
//
// At the end stands what the pages use: wall(box) turns a box of plain HTML into a wall of flaps. The HTML stays in the
// page for screen readers, and is what people see without scripts. The grid comes from --cols and --rows in the CSS.

/** @typedef {"cream" | "dim" | "gold" | "sun" | "bad" | "grey" | "none" | "void"} Print the look of a flap */
/** @typedef {{ at: number, text: string, st?: Print }} Part */
/** @typedef {{ k: number, parts: Part[], lamp?: string, href?: string, label?: string }} Line k: how many small flaps high */
/** @typedef {{ steps?: [number, number], spread?: number, ms?: number, still?: boolean }} How */

const LOW = "abcdefghijklmnopqrstuvwxyzäöüßéèáàçñøåæ";
const UP = "ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜÉÈÁÀÇÑØÅÆ";
const NUM = "0123456789";
const DRUMS = [LOW, UP, NUM, "/-.,:&@()'’"];
const GROUND = "#120e0a";
const PRINTS = {
  cream: { top: ["#40352b", "#382e25"], low: ["#2c241d", "#332a22"], ink: "#f6f0e4" },
  dim: { top: ["#40352b", "#382e25"], low: ["#2c241d", "#332a22"], ink: "#c2b39b" },
  gold: { top: ["#40352b", "#382e25"], low: ["#2c241d", "#332a22"], ink: "#e2c688" },
  sun: { top: ["#fff870", "#fff44f"], low: ["#f0e43a", "#f8ec45"], ink: "#201b15" },
  bad: { top: ["#e35a3b", "#d9482b"], low: ["#c23c21", "#cc4226"], ink: "#fff6ee" },
  grey: { top: ["#85776a", "#7a6c60"], low: ["#6a5d52", "#726459"], ink: "#fbf5ea" },
  void: { top: [GROUND, GROUND], low: [GROUND, GROUND], ink: GROUND },
  none: { top: ["#2a221b", "#261f18"], low: ["#1f1813", "#231c16"], ink: "#8f8271" },
};
const walls = new Set();
let raf = 0;
const beat = (now) => {
  raf = 0;
  let more = false;
  walls.forEach((w) => (more = w.tick(now) || more));
  if (more)
    raf = requestAnimationFrame(beat);
};
const wake = () => (raf ||= requestAnimationFrame(beat));
const letters = (s) => Array.from(s.normalize("NFC"));
const some = (a, b) => a + Math.random() * (b - a);
export class FlapWall {
  canvas;
  fonts;
  cols;
  rows;
  ratio;
  /** Size of the smallest flap in CSS pixels. */
  p = 0;
  h = 0;
  cx;
  cells = [];
  map = [];
  live = new Set();
  faces = new Map();
  lines = [];
  dpr = 1;
  pp = 0;
  hh = 0;
  spinning = false;
  last = null;
  seen = true;
  constructor(canvas, fonts, o) {
    this.canvas = canvas;
    this.fonts = fonts;
    this.cx = canvas.getContext("2d", { alpha: false });
    this.cols = o.cols;
    this.rows = o.rows;
    this.ratio = o.ratio ?? 1.44;
    this.calm = Boolean(o.plain);
    walls.add(this);
  }
  /** No movement at all. */
  calm;
  end() {
    walls.delete(this);
    this.live.clear();
  }
  size(width, cols = this.cols, rows = this.rows, ratio = this.ratio) {
    const dpr = Math.max(1.5, Math.min(2, window.devicePixelRatio || 1));
    // Whole pixels for every flap; the canvas is then drawn a hair smaller to fill its box.
    const pp = Math.ceil((width * dpr) / cols);
    const p = width / cols;
    if (width < 8 || !cols || (pp === this.pp && p === this.p && dpr === this.dpr && cols === this.cols && rows === this.rows && ratio === this.ratio))
      return;
    this.ratio = ratio;
    this.cols = cols;
    this.rows = rows;
    this.dpr = dpr;
    this.pp = pp;
    this.hh = Math.round((pp * this.ratio) / 2) * 2;
    this.p = p;
    this.h = (p * this.hh) / pp;
    this.canvas.width = pp * cols;
    this.canvas.height = this.hh * rows;
    this.canvas.style.width = `${this.p * cols}px`;
    this.canvas.style.height = `${this.h * rows}px`;
    this.faces.clear();
    this.live.clear();
    this.cells = [];
    this.map = new Array(cols * rows).fill(null);
    this.lay(this.lines, true);
    this.cells.forEach((c) => this.draw(c, 0));
  }
  face(k, ch, st) {
    if (ch === " " && st !== "sun" && st !== "none" && st !== "void")
      st = "cream";
    const id = k + st + ch;
    let f = this.faces.get(id);
    if (!f)
      this.faces.set(id, (f = { ch, st, img: this.print(k, ch, st) }));
    return f;
  }
  /** One flap pair with its letter, drawn once. */
  print(k, ch, st) {
    const w = this.pp * k;
    const h = this.hh * k;
    const H = h / 2;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    if (st === "void") {
      x.fillStyle = GROUND;
      x.fillRect(0, 0, w, h);
      return c;
    }
    const g = this.gap(k);
    const P = PRINTS[st];
    const r = Math.max(1, Math.round(w * 0.055));
    x.fillStyle = GROUND;
    x.fillRect(0, 0, w, h);
    const half = (y, hh, tone, rr) => {
      const lg = x.createLinearGradient(0, y, 0, y + hh);
      lg.addColorStop(0, tone[0]);
      lg.addColorStop(1, tone[1]);
      x.fillStyle = lg;
      x.beginPath();
      x.roundRect(g, y, w - 2 * g, hh, rr);
      x.fill();
    };
    half(g, H - g, P.top, [r, r, 0, 0]);
    half(H, H - g, P.low, [0, 0, r, r]);
    // Light on the upper edge.
    x.fillStyle = st === "sun" ? "rgba(255,255,255,.55)" : "rgba(255,240,215,.13)";
    x.fillRect(g + r, g, w - 2 * g - 2 * r, Math.max(1, Math.round(h * 0.008)));
    if (ch !== " ")
      this.letter(x, k, ch, w, h, g, P.ink);
    // The hinge, with the two pins the flap hangs on.
    const line = Math.max(1, Math.round(h * 0.014));
    x.fillStyle = "rgba(12,8,5,.92)";
    x.fillRect(0, H - Math.ceil(line / 2), w, line);
    x.fillStyle = st === "sun" ? "rgba(255,255,255,.35)" : "rgba(255,240,215,.07)";
    x.fillRect(g, H + line - Math.ceil(line / 2), w - 2 * g, Math.max(1, Math.round(line / 2)));
    if (w > 22) {
      const n = Math.max(2, Math.round(w * 0.045));
      const nh = Math.round(h * 0.085);
      x.fillStyle = GROUND;
      x.fillRect(0, H - nh / 2, g + n, nh);
      x.fillRect(w - g - n, H - nh / 2, g + n, nh);
      x.fillStyle = "#6d5c48";
      x.fillRect(g, H - nh / 4, n - 1, nh / 2);
      x.fillRect(w - g - n + 1, H - nh / 4, n - 1, nh / 2);
    }
    return c;
  }
  letter(x, k, ch, w, h, g, ink) {
    const H = h / 2;
    if (ch === "✓" || ch === "✕" || ch === "–") {
      const s = w * 0.23;
      x.strokeStyle = ink;
      x.lineWidth = w * 0.085;
      x.lineCap = "round";
      x.lineJoin = "round";
      x.beginPath();
      if (ch === "✓")
        (x.moveTo(w / 2 - s, H + s * 0.05), x.lineTo(w / 2 - s * 0.25, H + s * 0.75), x.lineTo(w / 2 + s, H - s * 0.75));
      else if (ch === "✕")
        (x.moveTo(w / 2 - s * 0.8, H - s * 0.8), x.lineTo(w / 2 + s * 0.8, H + s * 0.8), x.moveTo(w / 2 + s * 0.8, H - s * 0.8), x.lineTo(w / 2 - s * 0.8, H + s * 0.8));
      else
        (x.moveTo(w / 2 - s * 0.8, H - w * 0.09), x.lineTo(w / 2 + s * 0.8, H - w * 0.09));
      x.stroke();
      return;
    }
    const mono = this.letters === "mono" || (k === 1 && this.letters === "both");
    const em = mono ? Math.min(w * 1.3, h * 0.86) : w * 1.2;
    x.font = mono ? `500 ${em}px ${this.fonts.mono}` : `400 ${em}px ${this.fonts.serif}`;
    x.fillStyle = ink;
    x.textAlign = "center";
    x.textBaseline = "alphabetic";
    const wide = x.measureText(ch).width;
    const room = (w - 2 * g) * (mono ? 0.96 : 0.88);
    const sx = wide > room ? room / wide : 1;
    x.save();
    x.translate(w / 2, H + em * (mono ? 0.345 : 0.335));
    x.scale(sx, 1);
    x.fillText(ch, 0, 0);
    x.restore();
  }
  /** "both": small flaps in Mono, larger ones in Serif. "mono" or "serif": all of them. */
  letters = "both";
  gap(k) {
    return Math.max(this.dpr > 1 ? 1 : 0.5, Math.round(this.pp * k * 0.028));
  }
  /** What a cell passes on its way to a letter: the flaps before it on the drum. */
  way(k, goal, was, n) {
    const out = [];
    const drum = DRUMS.find((d) => d.includes(goal.ch)) ?? DRUMS.find((d) => d.includes(was.ch)) ?? LOW;
    const i = drum.indexOf(goal.ch);
    // Blank comes after z.
    const end = i < 0 ? Math.min(26, drum.length) : i;
    const st = goal.ch === " " ? "dim" : goal.st === "dim" || goal.st === "gold" ? goal.st : "cream";
    // What ends blank clears early, so the answer stands out while it settles.
    if (goal.ch === " " && was.ch !== " ")
      n = Math.min(n, 3);
    // Before "a" comes "z" again; letters with accents only pass by on the way to one of them.
    const turn = Math.min(26, drum.length);
    for (let j = n; j > 0; j--)
      out.push(this.face(k, drum[end - j < 0 ? (end - j + turn * 4) % turn : end - j], st));
    out.push(goal);
    return out;
  }
  /** Puts lines on the wall: flaps of the same size turn, where the size changes new blank ones take their place. */
  lay(lines, still, how = {}) {
    const now = performance.now();
    const full = [...lines];
    let used = full.reduce((n, l) => n + l.k, 0);
    while (used < this.rows)
      (full.push({ k: 1, parts: [] }), used++);
    let y = 0;
    let moved = 0;
    const [lo, hi] = how.steps ?? [4, 10];
    const spread = how.spread ?? 1;
    const put = (parts, k, y, n, skip) => {
      const chs = new Array(n);
      const blank = this.face(k, " ", "cream");
      chs.fill(blank);
      for (const part of parts) {
        letters(part.text).forEach((ch, i) => {
          const at = part.at + i;
          if (at >= 0 && at < n)
            chs[at] = this.face(k, ch === " " || ch === " " ? " " : ch, part.st ?? "cream");
        });
      }
      for (let i = 0; i < n; i++) {
        if (skip(i))
          continue;
        const goal = chs[i];
        let c = this.map[y * this.cols + i * k];
        if (!c || c.k !== k || c.row !== y || c.col !== i * k) {
          this.clear(i * k, y, k);
          c = { x: i * k * this.pp, y: y * this.hh, w: k * this.pp, h: k * this.hh, k, col: i * k, row: y, cur: blank, nxt: null, q: [], goal: blank, from: 0, t0: 0, ms: 0, lift: false, spin: false, on: false };
          this.cells.push(c);
          for (let a = 0; a < k; a++)
            for (let b = 0; b < k; b++)
              this.map[(y + a) * this.cols + i * k + b] = c;
          if (!still)
            this.draw(c, now);
        }
        const spun = c.spin;
        c.spin = false;
        if (still) {
          c.cur = c.goal = goal;
          c.nxt = null;
          c.q = [];
          c.on = false;
          continue;
        }
        if (c.goal === goal && !spun && !c.lift)
          continue;
        c.goal = goal;
        if (c.lift)
          (c.nxt = null), (c.lift = false);
        const steps = Math.round(some(lo, hi)) + (k > 2 && !how.steps ? 2 : 0);
        c.q = this.way(k, goal, c.cur, steps);
        c.ms = how.ms ?? some(52, 74);
        c.from = now + (c.col * 7 + c.row * 26) * spread + Math.random() * 150 * spread;
        this.start(c);
        moved++;
      }
    };
    for (const line of full) {
      const k = line.k;
      if (y + k > this.rows)
        break;
      const n = Math.floor(this.cols / k);
      // Where no more flap of this size fits, small ones close the gap at the right edge.
      const side = line.side ?? (n * k < this.cols ? { from: n * k, to: this.cols, rows: Array(k).fill([]) } : null);
      put(line.parts, k, y, n, (i) => Boolean(side && i * k >= side.from && i * k < side.to));
      side?.rows.slice(0, k).forEach((parts, a) => put(parts.map((x) => ({ ...x, at: x.at + side.from })), 1, y + a, side.to, (i) => i < side.from));
      y += k;
    }
    if (moved)
      wake();
  }
  clear(col, row, k) {
    for (let a = 0; a < k; a++)
      for (let b = 0; b < k; b++) {
        const old = this.map[(row + a) * this.cols + col + b];
        if (!old)
          continue;
        this.live.delete(old);
        this.cells = this.cells.filter((c) => c !== old);
        for (let i = 0; i < this.map.length; i++)
          if (this.map[i] === old)
            this.map[i] = null;
        this.cx.fillStyle = GROUND;
        this.cx.fillRect(old.x, old.y, old.w, old.h);
      }
  }
  show(lines, how = {}) {
    this.spinning = false;
    this.lines = lines;
    if (!this.pp)
      return;
    const still = this.calm || !this.seen || Boolean(how.still);
    this.lay(lines, still, how);
    if (still)
      this.cells.forEach((c) => this.draw(c, 0));
  }
  /** All flaps of the rows from `row` on keep turning, in gusts, until the next show(). */
  spin(row = 0, to = this.rows) {
    if (this.calm)
      return;
    this.spinning = true;
    const now = performance.now();
    for (const c of this.cells) {
      if (c.row < row || c.row >= to)
        continue;
      c.spin = true;
      c.q = [];
      c.goal = c.cur;
      c.from = now + Math.random() * 260;
      c.ms = some(66, 92);
      this.start(c);
    }
    wake();
  }
  start(c) {
    c.on = true;
    this.live.add(c);
  }
  /** The pointer brushes over the flaps: the one under it runs through a few letters, its neighbours lift. */
  touch(px, py) {
    if (this.calm || !this.pp)
      return;
    const from = this.last ?? [px, py];
    this.last = [px, py];
    const far = Math.hypot(px - from[0], py - from[1]);
    const n = Math.min(24, Math.max(1, Math.ceil(far / (this.p * 0.8))));
    for (let i = 1; i <= n; i++)
      this.brush(from[0] + ((px - from[0]) * i) / n, from[1] + ((py - from[1]) * i) / n);
    wake();
  }
  leave() {
    this.last = null;
  }
  at(px, py) {
    const c = Math.floor(px / this.p);
    const r = Math.floor(py / this.h);
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? null : this.map[r * this.cols + c];
  }
  brush(px, py) {
    const c = this.at(px, py);
    if (!c || c.on)
      return;
    const now = performance.now();
    c.goal = c.cur;
    c.q = this.way(c.k, c.cur, c.cur, 3 + Math.floor(Math.random() * 3));
    c.ms = some(58, 80);
    c.from = now;
    this.start(c);
    const d = c.k * this.p;
    for (const [dx, dy] of [
      [d, 0],
      [-d, 0],
      [0, c.k * this.h],
      [0, -c.k * this.h],
    ]) {
      const m = this.at(px + dx, py + dy);
      if (!m || m.on || Math.random() < 0.3)
        continue;
      m.lift = true;
      m.nxt = this.face(m.k, LOW[Math.floor(Math.random() * 26)], "cream");
      m.t0 = now + Math.random() * 60;
      m.ms = some(220, 320);
      this.start(m);
    }
  }
  /** Moves every live flap on; false when all of them hang still. */
  tick(now) {
    if (!this.live.size)
      return false;
    if (!this.seen && !this.spinning) {
      // Scrolled away: finish at once.
      this.live.forEach((c) => {
        c.cur = c.goal;
        c.nxt = null;
        c.q = [];
        c.on = c.lift = false;
        this.draw(c, now);
      });
      this.live.clear();
      return false;
    }
    if (!this.seen)
      return false;
      this.live.forEach((c) => {
      if (c.lift) {
        if (now - c.t0 >= c.ms) {
          c.lift = false;
          c.nxt = null;
          this.rest(c, now);
          return;
        }
        this.draw(c, now);
        return;
      }
      if (c.nxt) {
        const last = !c.q.length && !c.spin;
        const t = now - c.t0;
        if (t >= (last ? FALL + B1 + B2 : c.ms)) {
          c.cur = c.nxt;
          c.nxt = null;
        }
        else {
          this.draw(c, now);
          return;
        }
      }
      if (now < c.from)
        return;
      if (c.q.length) {
        c.nxt = c.q.shift();
        c.t0 = now;
        this.draw(c, now);
      }
      else if (c.spin) {
        // Gusts run over the wall while it searches.
        const gust = Math.sin(c.col * 0.16 - now * 0.0042 + Math.sin(c.row * 1.7 + now * 0.0011) * 1.6);
        if (gust > 0.15) {
          // Blank flaps between them, so it looks like words that do not fit yet.
          const i = LOW.indexOf(c.cur.ch);
          c.nxt = this.face(c.k, Math.random() < 0.3 ? " " : LOW[i < 0 ? Math.floor(Math.random() * 26) : (i + 1) % 26], c.k > 1 ? "cream" : "dim");
          c.t0 = now;
        }
        else
          c.from = now + 40 + Math.random() * 60;
        this.draw(c, now);
      }
      else
        this.rest(c, now);
    });
    return this.live.size > 0;
  }
  rest(c, now) {
    c.on = false;
    this.live.delete(c);
    this.draw(c, now);
  }
  draw(c, now) {
    const { x, y, w, h } = c;
    const cx = this.cx;
    if (!c.nxt || now < c.t0) {
      cx.drawImage(c.cur.img, x, y);
      return;
    }
    const t = now - c.t0;
    let p;
    if (c.lift)
      p = 0.2 * Math.sin((Math.PI * t) / c.ms) * (1 - (0.35 * t) / c.ms);
    else if (c.q.length || c.spin)
      p = Math.min(1, Math.pow(t / c.ms, 1.25));
    else if (t < FALL)
      p = Math.pow(t / FALL, 1.7);
    else if (t < FALL + B1)
      p = 1 - 0.13 * Math.sin((Math.PI * (t - FALL)) / B1);
    else
      p = 1 - 0.045 * Math.sin((Math.PI * (t - FALL - B1)) / B2);
    const H = h / 2;
    const a = c.nxt.img;
    const b = c.cur.img;
    const g = this.gap(c.k);
    const cos = Math.cos(p * Math.PI);
    const sin = Math.sin(p * Math.PI);
    cx.drawImage(a, 0, 0, w, H, x, y, w, H);
    cx.drawImage(b, 0, H, w, H, x, y + H, w, H);
    const out = g * 0.9 * sin;
    const sw = w - 2 * g;
    const edge = Math.max(1, Math.round(h * 0.014));
    if (cos > 0) {
      // The old upper half falls towards you and darkens; its shadow runs down the lower half.
      const hh = H * cos;
      cx.fillStyle = `rgba(8,5,3,${0.62 * cos})`;
      cx.fillRect(x + g, y + g, sw, H - g);
      cx.globalAlpha = 0.72 * sin;
      cx.drawImage(shade(), x + g, y + H, sw, (H - g) * (0.45 + 0.55 * sin));
      cx.globalAlpha = 1;
      cx.drawImage(b, g, 0, sw, H, x + g - out, y + H - hh, sw + 2 * out, hh);
      cx.fillStyle = `rgba(8,5,3,${0.42 * sin})`;
      cx.fillRect(x + g - out, y + H - hh, sw + 2 * out, hh);
      cx.fillStyle = `rgba(214,190,150,${0.55 * sin})`;
      cx.fillRect(x + g - out, y + H - hh, sw + 2 * out, edge);
    }
    else {
      // Its back, the new lower half, comes down out of the light.
      const hh = -H * cos;
      cx.fillStyle = `rgba(8,5,3,${0.55 * Math.min(1, sin + 0.12)})`;
      cx.fillRect(x + g, y + H, sw, H - g);
      cx.drawImage(a, g, H, sw, H, x + g - out, y + H, sw + 2 * out, hh);
      cx.fillStyle = `rgba(255,236,205,${0.13 * sin})`;
      cx.fillRect(x + g - out, y + H, sw + 2 * out, hh);
      cx.fillStyle = `rgba(214,190,150,${0.4 * sin})`;
      cx.fillRect(x + g - out, y + H + hh - edge, sw + 2 * out, edge);
    }
    const line = Math.max(1, Math.round(h * 0.014));
    cx.fillStyle = "rgba(12,8,5,.92)";
    cx.fillRect(x, y + H - Math.ceil(line / 2), w, line);
  }
}
/** A soft shadow, dark at the hinge. */
let soft = null;
function shade() {
  if (soft)
    return soft;
  soft = document.createElement("canvas");
  soft.width = 4;
  soft.height = 64;
  const x = soft.getContext("2d");
  const g = x.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, "rgba(8,5,3,1)");
  g.addColorStop(0.6, "rgba(8,5,3,.6)");
  g.addColorStop(1, "rgba(8,5,3,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 4, 64);
  return soft;
}
const FALL = 135;
const B1 = 105;
const B2 = 70;
/** Words, and the parts of a word with a hyphen: where a line may end. */
const pieces = (text) => text.match(/\s*[^\s-]*-(?=[^\s-])|\s*\S+/g) ?? [];
/** Words on lines of at most `w` letters. A word that is too long is cut; what does not fit ends in "…". */
export function wrap(text, w, max = 99) {
  const out = [];
  let line = "";
  for (const piece of pieces(text.trim())) {
    let word = piece.trim();
    const gap = line && /^\s/.test(piece) ? " " : "";
    if (letters(line + gap + word).length <= w) {
      line += gap + word;
      continue;
    }
    if (line)
      out.push(line);
    while (letters(word).length > w) {
      out.push(letters(word).slice(0, w).join(""));
      word = letters(word).slice(w).join("");
    }
    line = word;
  }
  if (line)
    out.push(line);
  if (out.length > max) {
    out.length = max;
    out[max - 1] = cut(`${out[max - 1]}…………`, w).replace(/[\s,.]*…+$/, "…");
  }
  return out;
}
export const cut = (s, w) => (letters(s).length > w ? `${letters(s).slice(0, w - 1).join("").trimEnd()}…` : s);
/** The largest flaps on which a text fits into `rows` small rows without breaking a word. */
export function fit(text, cols, rows, most = 4) {
  for (let k = most; k > 1; k--) {
    const w = Math.floor(cols / k);
    if (pieces(text).some((x) => letters(x.trim()).length > w))
      continue;
    const lines = wrap(text, w);
    if (lines.length * k <= rows)
      return { k: k, lines };
  }
  return { k: 1, lines: wrap(text, cols, rows) };
}

// ── What the pages use ───────────────────────────────────────────────────────────────────────────

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The lines of a box of plain HTML: each <p> is one, data-k its size, data-st its look, data-end puts a part at the right edge. */
function read(plain) {
  return [...plain.querySelectorAll("p")].map((p) => {
    const parts = p.children.length && [...p.children].every((c) => c.matches("span, b, a")) ? [...p.children] : [p];
    const link = p.querySelector("a");
    const said = {
      on: p.dataset.on,
      k: Number(p.dataset.k ?? 1),
      most: Number(p.dataset.most ?? 1),
      href: link?.getAttribute("href"),
      label: link?.getAttribute("aria-label") ?? link?.textContent,
      lamp: p.dataset.lamp,
      parts: parts.map((c) => ({ text: c.textContent, st: c.dataset.st ?? p.dataset.st, end: "end" in c.dataset, at: Number(c.dataset.at ?? 0) })),
    };
    link?.replaceWith(...link.childNodes); // the row gets a link of its own, over the flaps
    return said;
  });
}

/** Those lines on a wall of this width. Words that do not fit get smaller flaps or another line. */
function lay(said, { cols }) {
  const out = [];
  for (const l of said) {
    if (l.on && l.on !== (cols < 40 ? "phone" : "wide")) continue;
    const more = { lamp: l.lamp, href: l.href, label: l.label };
    if (l.parts.length === 1 && !l.parts[0].end) {
      const { text, st } = l.parts[0];
      const f = fit(text, cols, l.k * l.most, l.k);
      f.lines.forEach((t) => out.push({ k: f.k, parts: [{ at: 0, text: t, st }], ...more }));
      if (!f.lines.length) out.push({ k: l.k, parts: [] });
      continue;
    }
    const n = Math.floor(cols / l.k);
    out.push({ k: l.k, parts: l.parts.map(({ text, st, end, at }) => ({ at: end ? n - Array.from(text).length : at, text, st })), ...more });
  }
  return out;
}

/**
 * Makes a wall out of a box. show() takes lines, or a function that makes them for a grid of { cols, rows }.
 * Until it is seen for the first time nothing moves.
 */
export function wall(box, { letters = box.dataset.letters ?? "both", how } = {}) {
  const plain = box.querySelector(".plain");
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  box.append(canvas);
  const css = getComputedStyle(box);
  const num = (name) => Number(css.getPropertyValue(name));
  const said = plain ? read(plain) : [];
  const now = { make: (g) => lay(said, g), how, spin: null, met: false };
  let w = null;
  let marks = [];

  const lines = () => (typeof now.make === "function" ? now.make({ cols: w.cols, rows: w.rows }) : now.make);
  /** Lamps and links lie over the flaps. */
  const mark = (all) => {
    for (const m of marks) m.remove();
    marks = [];
    let y = 0;
    for (const l of all) {
      if (l.href || l.lamp) {
        const row = document.createElement("span");
        row.className = "row";
        row.style.setProperty("--y", y);
        row.style.setProperty("--k", l.k);
        if (l.lamp) row.append(Object.assign(document.createElement("i"), { className: `lamp is-${l.lamp}` }));
        if (l.href) {
          const a = document.createElement("a");
          a.href = l.href;
          a.setAttribute("aria-label", l.label);
          row.append(a);
        }
        box.append(row);
        marks.push(row);
      }
      y += l.k;
    }
  };
  let fits = null;
  const turn = (how) => {
    if (w.cols !== num("--cols") || w.rows !== num("--rows")) fits(); // not while the wall is hidden: it has no width then
    const all = lines();
    mark(all);
    w.show(all, how);
    if (now.spin) w.spin(...now.spin);
  };

  const go = () => {
    w = new FlapWall(canvas, { serif: css.getPropertyValue("--serif"), mono: css.getPropertyValue("--mono") }, { cols: num("--cols"), rows: num("--rows"), ratio: num("--ratio"), plain: calm() });
    w.letters = letters;
    w.seen = false;
    fits = () => {
      const other = w.cols !== num("--cols") || w.rows !== num("--rows");
      w.size(box.clientWidth, num("--cols"), num("--rows"), num("--ratio"));
      box.style.setProperty("--p", `${w.p}px`);
      box.style.setProperty("--h", `${w.h}px`);
      if (other && w.cols === num("--cols") && w.rows === num("--rows")) turn({ still: true });
    };
    fits();
    if (w.calm) turn({ still: true });
    box.dataset.live = "";
    new ResizeObserver(fits).observe(box);
    new IntersectionObserver(([e]) => {
      w.seen = e.isIntersecting;
      if (!w.seen) return;
      if (now.met) return now.spin && w.spin(...now.spin);
      now.met = true;
      if (!w.calm) turn(now.how);
    }, { threshold: 0.15 }).observe(box);
  };
  Promise.all([document.fonts.load(`40px ${css.getPropertyValue("--serif")}`, "Ann"), document.fonts.load(`500 20px ${css.getPropertyValue("--mono")}`, "ann")]).then(go, go);

  const brush = (e) => {
    const r = canvas.getBoundingClientRect();
    w?.touch(e.clientX - r.left, e.clientY - r.top);
  };
  box.addEventListener("pointermove", brush);
  box.addEventListener("pointerdown", brush);
  box.addEventListener("pointerleave", () => w?.leave());

  return {
    /** `spin`: the rows [from, to) keep turning until the next show(). */
    show(make, how, spin = null) {
      now.make = make;
      now.how = how;
      now.spin = spin;
      if (w && (now.met || w.calm)) turn(how);
    },
    /** A few flaps somewhere run through their letters and come back. */
    nudge(n = 3) {
      if (!w || w.calm || !w.seen || now.spin) return;
      for (let i = 0; i < n; i++) w.brush(Math.random() * w.p * w.cols, Math.random() * w.h * w.rows);
      wake();
    },
    /** How many flaps it has now. */
    grid: () => ({ cols: num("--cols"), rows: num("--rows") }),
  };
}

/** One short text on flaps. Its width in letters comes from data-cols, and grows when the text is longer. */
export function word(box, how) {
  const cols = Number(box.dataset.cols);
  const end = "end" in box.dataset;
  const plain = box.querySelector(".plain");
  const make = (text) => ({ cols }) => [{ k: 1, parts: [{ at: end ? cols - Array.from(text).length : 0, text, st: box.dataset.st }] }];
  const room = (text) => box.style.setProperty("--cols", Math.max(cols, Array.from(text).length));
  room(plain.textContent);
  const w = wall(box, { letters: box.dataset.letters ?? "serif", how });
  w.show(make(plain.textContent), how);
  return (text) => {
    if (plain.textContent === text) return;
    plain.textContent = text;
    room(text);
    w.show(make(text), how);
  };
}

const TYPE = { steps: [1, 3], spread: 0.15, ms: 46 };

/**
 * A box to type in: every letter falls onto the flaps, the real input lies on top of them. --steps in the CSS says how many
 * flaps it can have: few wide ones for a short text, more and narrower ones for a long one, always equally high.
 */
export function field(box) {
  const input = box.querySelector("input");
  const board = box.querySelector(".wall");
  const w = wall(board, { letters: "mono" });
  const hint = input.placeholder;
  let look;
  const show = () => {
    const text = input.value || hint;
    const n = Array.from(text).length;
    const steps = getComputedStyle(board).getPropertyValue("--steps").trim().split(/\s+/).map(Number);
    const cols = steps.find((c) => c >= n) ?? steps.at(-1);
    // Longer than the wall: plain letters over blank flaps, so that nothing is cut.
    const long = n > cols;
    box.style.setProperty("--fc", cols);
    board.style.setProperty("--cols", cols);
    board.style.setProperty("--ratio", (1.44 * cols) / steps[0]);
    box.toggleAttribute("data-long", long);
    box.toggleAttribute("data-empty", !input.value);
    w.show([{ k: 1, parts: long ? [] : [{ at: 0, text, st: look ?? (input.value ? "cream" : "dim") }] }], TYPE);
  };
  input.addEventListener("input", () => ((look = undefined), show()));
  addEventListener("pageshow", show); // a browser may put back what was typed before
  matchMedia("(max-width: 759px)").addEventListener("change", show);
  box.dataset.ready = "";
  show();
  return { show, /** "sun" when it was right, "bad" when it was wrong, until somebody types again. */ look: (st) => ((look = st), show()) };
}

for (const box of document.querySelectorAll("[data-wall]")) wall(box);
/** The words on the page that have an id, to change them: words.left("$0.98"). */
export const words = {};
for (const box of document.querySelectorAll("[data-word]")) {
  const set = word(box, { steps: [6, 14], spread: 0.8 });
  if (box.id) words[box.id] = set;
}
