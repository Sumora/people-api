// The band of the Sumora logo, yellow on top and black below, let loose: one long ribbon that runs down the page
// behind the words. Its way goes through marks that the pages put down (`way` in layout.ts), so it moves with the
// layout. It is drawn as far as the page has been read, leans away from the pointer, and gets restless while the API
// searches. Plain WebGL2. Without it the pages are the same, only quieter.

/** What the rest of a page can tell it: `busy` while a question is out, `pulse` once when an answer lands, and `left`,
 *  how much of a way with data-meter it may cover, from 0 to 1. */
export const ribbon = { busy: false, pulse: 0, left: null };

const STEP = 6;
const ACROSS = 7;
const FLOATS = 8;
export const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

const VERT = `#version 300 es
in vec3 p; in vec3 n; in vec2 q;
uniform vec2 size; uniform vec2 off;
out vec3 vn; out vec2 vq;
void main(){ vn=n; vq=q; vec2 c=(p.xy+off)/size*2.-1.; gl_Position=vec4(c.x,-c.y,-p.z/2000.,1.); }`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vn; in vec2 vq;
uniform float head; uniform float tail; uniform float shade; uniform float glow; uniform float thin;
out vec4 o;
void main(){
  if(thin>0.){ float a=.34*smoothstep(0.,2.,vq.x-head)*smoothstep(1.,.4,abs(vq.y)); o=vec4(vec3(.15,.1,.07)*a,a); return; }
  // The ends are cut at a slant, like the blades of the logo.
  float s=vq.x+vq.y*46.;
  float cut=smoothstep(0.,1.6,head-s)*smoothstep(0.,1.6,s-tail);
  if(cut<=.002) discard;
  if(shade>0.){ float e=1.-abs(vq.y); float a=smoothstep(0.,.62,e)*shade*cut*smoothstep(0.,90.,head-s); o=vec4(vec3(.15,.1,.07)*a,a); return; }
  vec3 N=normalize(vn);
  bool front=N.z>0.; if(!front) N=-N;
  vec3 L=normalize(vec3(-.42,-.62,.72));
  float d=clamp(dot(N,L),0.,1.);
  vec3 H=normalize(L+vec3(0.,0.,1.));
  float sp=pow(clamp(dot(N,H),0.,1.),front?26.:14.);
  vec3 c;
  if(front){ c=mix(vec3(.93,.66,.02),vec3(1.,.878,.15),smoothstep(.12,.74,d)); c=mix(c,vec3(1.,.957,.5),sp*.55); }
  else { c=mix(vec3(.055,.05,.045),vec3(.15,.135,.12),d); c+=vec3(.34,.31,.26)*sp*.55; }
  // A light runs down the ribbon when an answer lands.
  c+=vec3(1.,.98,.75)*exp(-pow((vq.x-glow)/150.,2.))*(front?.35:.22);
  o=vec4(c*cut,cut);
}`;

/** From marks to a way: Catmull-Rom, then walked in steps of the same length. Kept for each step: where it is, how
 *  wide, how far turned, what lies on top, and the lowest point so far. */
function build({ name, meter, marks: m }) {
  const at = (i) => m[Math.max(0, Math.min(m.length - 1, i))];
  const x = [], y = [], z = [], w = [], a = [];
  let left = 0;
  let last = null;
  for (let i = 0; i < m.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const N = 160;
    for (let j = i ? 1 : 0; j <= N; j++) {
      const t = j / N, t2 = t * t, t3 = t2 * t;
      const cr = (k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3);
      const now = [cr("x"), cr("y")];
      const e = t * t * (3 - 2 * t);
      const mix = (k) => p1[k] + (p2[k] - p1[k]) * e;
      if (last) {
        const d = Math.hypot(now[0] - last[0], now[1] - last[1]);
        let go = STEP - left;
        while (go <= d) {
          const f = go / d;
          x.push(last[0] + (now[0] - last[0]) * f), y.push(last[1] + (now[1] - last[1]) * f), z.push(mix("z")), w.push(mix("w")), a.push(mix("t") * Math.PI);
          go += STEP;
        }
        left = d - (go - STEP);
      }
      last = now;
    }
  }
  let most = -1e9;
  const low = y.map((v) => (most = Math.max(most, v)));
  return { name, meter, n: x.length, x, y, z, w, a, low, from: y.reduce((p, v) => Math.min(p, v), 1e9), to: most, head: 0 };
}

function run() {
  const root = document.body;
  const c = document.createElement("canvas");
  const gl = c.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return;
  c.className = "ribbon";
  c.setAttribute("aria-hidden", "true");
  const make = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  const U = Object.fromEntries(["size", "off", "head", "tail", "shade", "glow", "thin"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const [name, size, at] of [["p", 3, 0], ["n", 3, 12], ["q", 2, 24]]) {
    const l = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, size, gl.FLOAT, false, FLOATS * 4, at);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthFunc(gl.LEQUAL);
  root.prepend(c);

  const dpr = Math.min(devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches ? 1.5 : 1.75);
  let strands = [];
  let W = 0, H = 0, vh = 0, total = 0;
  let verts = new Float32Array(0);

  const measure = () => {
    const r = root.getBoundingClientRect();
    const vw = root.clientWidth;
    vh = innerHeight;
    total = r.height;
    const h = Math.min(Math.round(vh * 1.24), Math.round(total));
    if (W !== vw || H !== h) {
      W = vw;
      H = h;
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.height = `${H}px`;
      gl.viewport(0, 0, c.width, c.height);
    }
    const all = [];
    const thick = Math.min(1, Math.max(0.46, vw / 1440));
    for (const e of root.querySelectorAll("[data-way]")) {
      const b = e.parentElement.getBoundingClientRect();
      if (!b.width) continue; // in a part that is not shown now
      if (e.dataset.way || !all.length) all.push({ name: e.dataset.way, meter: "meter" in e.dataset, marks: [] });
      for (const [x, y, w, t, z = 0, mx = x, my = y] of JSON.parse(e.dataset.marks)) {
        const [px, py] = vw <= 760 ? [mx, my] : [x, y];
        all.at(-1).marks.push({ x: b.left - r.left + (b.width * px) / 100, y: b.top - r.top + (b.height * py) / 100, w: w * thick, t, z });
      }
    }
    const old = new Map(strands.map((s) => [s.name, s.head]));
    strands = all.filter((s) => s.marks.length > 1).map(build);
    for (const s of strands) s.head = still ? 1e9 : Math.min(old.get(s.name) ?? 0, s.n * STEP + 99);
    const most = Math.max(2, ...strands.map((s) => s.n));
    verts = new Float32Array(most * ACROSS * FLOATS);
    const idx = new Uint32Array((most - 1) * (ACROSS - 1) * 6);
    let k = 0;
    for (let i = 0; i < most - 1; i++)
      for (let j = 0; j < ACROSS - 1; j++) {
        const a = i * ACROSS + j;
        idx.set([a, a + 1, a + ACROSS, a + 1, a + ACROSS + 1, a + ACROSS], k);
        k += 6;
      }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  };

  const mouse = { x: -9999, y: -9999, sx: -9999, sy: -9999 };
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (mouse.sx < -999) (mouse.sx = mouse.x), (mouse.sy = mouse.y);
  }, { passive: true });

  let was = performance.now(), heat = 0, pulse = ribbon.pulse, glow = -9999, flow = 0;

  /** Puts the part of a strand that can be seen into the buffer. `thin` is a plain line without turns. */
  const lay = (s, si, from, to, y0, mx, my, thin) => {
    let k = 0;
    for (let i = from; i <= to; i++) {
      const d = i * STEP;
      const i0 = Math.max(0, i - 1), i1 = Math.min(s.n - 1, i + 1);
      let tx = s.x[i1] - s.x[i0], ty = s.y[i1] - s.y[i0];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const nx = -ty, ny = tx;
      const wide = s.w[i];
      const w = thin ? 3.2 : wide;
      const dx = s.x[i] - mx, dy = s.y[i] - my;
      const near = Math.exp(-(dx * dx + dy * dy) / 44000);
      const side = dx * nx + dy * ny >= 0 ? 1 : -1;
      const sway = Math.sin(d * 0.0052 - flow * 0.9 + si) * wide * 0.07 + Math.sin(d * 0.0021 + flow * 0.5) * wide * 0.05 + heat * Math.sin(d * 0.013 - flow * 1.6) * wide * 0.2 + near * side * 34;
      const a = thin ? 0 : s.a[i] + Math.sin(d * 0.0038 - flow * 0.55 + si * 2) * 0.24 + heat * Math.sin(d * 0.009 - flow * 1.5) * 0.75 + near * side * 0.5;
      const ca = Math.cos(a), sa = Math.sin(a);
      const x = s.x[i] + nx * sway, y = s.y[i] + ny * sway - y0;
      for (let j = 0; j < ACROSS; j++) {
        const v = (j / (ACROSS - 1)) * 2 - 1;
        // Across: the turned direction. Up: out of the band. A slight curl makes the light run over it.
        const o = v * w * 0.5, up = (v * v - 0.4) * w * 0.09, tilt = -v * 0.42;
        verts[k++] = x + nx * (ca * o - sa * up);
        verts[k++] = y + ny * (ca * o - sa * up);
        verts[k++] = s.z[i] + sa * o + ca * up;
        verts[k++] = nx * (-sa + ca * tilt);
        verts[k++] = ny * (-sa + ca * tilt);
        verts[k++] = ca + sa * tilt;
        verts[k++] = d;
        verts[k++] = v;
      }
    }
    gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, k), gl.DYNAMIC_DRAW);
  };

  const draw = (now) => {
    if (!still) requestAnimationFrame(draw);
    const dt = Math.min(0.05, (now - was) / 1000);
    was = now;
    if (document.hidden) return;
    heat += ((ribbon.busy ? 1 : 0) - heat) * (1 - Math.exp(-dt * (ribbon.busy ? 3 : 1.8)));
    flow += dt * (1 + heat * 5);
    if (pulse !== ribbon.pulse) (pulse = ribbon.pulse), (glow = 0);
    if (glow > -999) glow = glow > 6000 ? -9999 : glow + dt * 2300;
    const top = root.getBoundingClientRect().top;
    const y0 = Math.max(0, Math.min(total - H, -top - vh * 0.12));
    c.style.transform = `translate3d(0,${y0}px,0)`;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    mouse.sx += (mouse.x - mouse.sx) * (1 - Math.exp(-dt * 7));
    mouse.sy += (mouse.y - mouse.sy) * (1 - Math.exp(-dt * 7));
    const mx = mouse.sx, my = mouse.sy - top;
    const read = -top + vh * 0.86;
    gl.uniform2f(U.size, W, H);
    gl.uniform1f(U.glow, glow);

    strands.forEach((s, si) => {
      // As far as the page has been read. The lowest point so far only grows, so loops are drawn in one go.
      let a = 0, b = s.n;
      while (a < b) {
        const m = (a + b) >> 1;
        if (s.low[m] <= read) a = m + 1;
        else b = m;
      }
      let goal = a >= s.n ? s.n * STEP + 99 : a * STEP;
      if (s.meter && ribbon.left !== null) {
        // The part of the way that is on the screen, so that half of the credit is half of the width.
        const inside = [s.x.findIndex((x) => x > 0), s.x.findLastIndex((x) => x < W)];
        goal = ribbon.left >= 1 ? s.n * STEP + 99 : ribbon.left <= 0 ? 0 : (inside[0] + (inside[1] - inside[0]) * Math.max(0.03, ribbon.left)) * STEP;
      }
      s.head = still ? (s.meter ? goal : 1e9) : s.head + (goal - s.head) * (1 - Math.exp(-dt * 2.6));
      if (s.to < y0 - 200 || s.from > y0 + H + 200) return;
      let from = -1, to = -1;
      for (let i = 0; i < s.n; i++) {
        if (!s.meter && i * STEP > s.head + 90) break;
        if (s.y[i] <= y0 - 260 || s.y[i] >= y0 + H + 260) continue;
        if (from < 0) from = i;
        to = i;
      }
      if (from < 0 || to - from < 2) return;
      const count = (to - from) * (ACROSS - 1) * 6;
      const paint = (shade, x, y, on) => {
        gl[on ? "enable" : "disable"](gl.DEPTH_TEST);
        gl.uniform1f(U.shade, shade);
        gl.uniform2f(U.off, x, y);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      };
      gl.uniform1f(U.head, s.head);
      gl.uniform1f(U.tail, -60);
      if (s.meter) {
        gl.uniform1f(U.thin, 1);
        lay(s, si, from, to, y0, mx, my, true);
        paint(0, 0, 0, false);
      }
      gl.uniform1f(U.thin, 0);
      if (s.head < 4) return;
      lay(s, si, from, to, y0, mx, my, false);
      paint(0.17, 12, 30, false);
      paint(0, 0, 0, true);
    });
  };

  measure();
  let wait = 0;
  const later = () => {
    clearTimeout(wait);
    wait = setTimeout(() => {
      measure();
      if (still) draw(performance.now());
    }, 80);
  };
  new ResizeObserver(later).observe(root);
  addEventListener("resize", later);
  if (still) {
    draw(performance.now());
    addEventListener("scroll", () => draw(performance.now()), { passive: true });
    addEventListener("ribbon", () => draw(performance.now()));
  } else requestAnimationFrame(draw);
}

if (document.querySelector("[data-way]")) run();
