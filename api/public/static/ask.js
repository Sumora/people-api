// The board that answers, on the front page and on the account page: a question, a website, and the answer in flaps.
import { $, api, onSubmit } from "./common.js";
import { cut, field, fit, wall, wrap } from "./flaps.js";

/** <tag class>text</tag>. Text from outside only ever goes in as text. */
export const el = (tag, text, attrs = {}) => {
  const e = document.createElement(tag);
  if (text !== null) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
export const dollars = (n) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;

const LEFT_OUT = "A person at this company asked not to be shown.";
const NOTHING = { who: "Nobody could be named", company: "Nothing could be proved", signals: "No news could be proved" };
const FACTS = {
  legal_name: "Legal name", what: "What it does", industry: "Industry", customers: "Sells to", size: "Size", founded: "Founded", town: "Town", country: "Country",
  address: "Address", email: "E-mail", phone: "Phone", register: "Register",
};

const box = (tag, cls, ...parts) => {
  const e = el(tag, null, cls ? { class: cls } : {});
  e.append(...parts.filter(Boolean));
  return e;
};
/** Our API gives out only http(s) addresses, and we look once more. */
const linkTo = (url, text) => (/^https?:\/\//.test(url) ? el("a", text ?? url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), { href: url, rel: "noopener noreferrer nofollow", target: "_blank" }) : "");
const proof = (sure, url) => box("span", "proof", el("b", sure === "sure" ? "Sure" : "Likely", { class: sure }), url && linkTo(url));

const SHOW = {
  who: (a) => {
    const pages = [{ url: a.source, title: a.sources.find((s) => s.url === a.source)?.title || "The page that says so" }, ...a.sources.filter((s) => s.url !== a.source)];
    return [el("h3", `${a.name}${a.job ? `, ${a.job}` : ""}`, { class: "sr" }), box("ul", "list", ...pages.map((s, i) => box("li", "", el("p", s.title || "Another page that says so"), i ? box("span", "proof", linkTo(s.url)) : proof(a.sure, s.url)))), a.note && el("p", a.note, { class: "note" })];
  },
  company: (a) => {
    const lines = Object.entries(FACTS).filter(([name]) => a.facts[name]).map(([name, label]) => {
      const f = a.facts[name];
      return box("div", "", el("dt", label), box("dd", "", el("p", f.said ? `${f.value} (“${f.said}”)` : String(f.value)), proof(f.sure, f.source)));
    });
    const links = Object.entries(a.links ?? {}).flatMap(([name, url], i) => [i ? ", " : "Profiles: ", linkTo(url, name)]);
    return [el("h3", a.facts.name?.value ?? a.website, { class: "sr" }), box("dl", "list", ...lines), links.length > 0 && box("p", "", ...links)];
  },
  signals: (a) => [
    el("h3", `${a.signals.length} ${a.signals.length === 1 ? "event" : "events"} in ${a.days === 1 ? "one day" : `${a.days} days`}`, { class: "sr" }),
    box("ul", "list news", ...a.signals.map((s) => {
      const day = new Date(`${s.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      return box("li", "", el("p", `${s.kind[0].toUpperCase()}${s.kind.slice(1)}, ${day}`, { class: "when" }), el("p", s.what, { class: "told" }), s.why && el("p", s.why), proof(s.sure, s.source));
    })),
  ],
};

function show(kind, a) {
  const parts = a.found ? SHOW[kind](a) : [el("h3", NOTHING[kind], { class: "sr" }), el("p", a.why === "left_out" ? LEFT_OUT : (a.why ?? ""), { class: "sr" })];
  if (a.looked_at?.length) parts.push(el("p", `Looked at: ${a.looked_at.join(", ")}.`));
  parts.push(el("p", `${a.website}, ${a.charged_usd ? `cost ${dollars(a.charged_usd)}` : a.found ? "on us" : "free"}, ${a.seconds} seconds${a.cached ? ", from memory" : ""}`, { class: "last" }));
  $("result").replaceChildren(...parts.filter(Boolean));
}

// The same in short on the wall: the name, how sure, and a line about it.
const text = (k, t, st) => ({ k, parts: [{ at: 0, text: t, st }] });
const small = (g) => g.cols < 40;
/** On the largest flaps that take it. */
const big = (t, g, rows, most) => {
  const f = fit(t, g.cols, rows, small(g) ? Math.min(3, most) : most);
  return f.lines.map((l) => text(f.k, l));
};
const badge = (sure) => (sure === "sure" ? { text: " Sure ", st: "sun" } : { text: "Likely", st: "gold" });
const second = (left, sure, g) => {
  const n = Math.floor(g.cols / 2);
  const right = sure && { ...badge(sure), at: n - 6 };
  if (left.length <= n - (sure ? 7 : 0)) return [{ k: 2, parts: [{ at: 0, text: left }, right].filter(Boolean) }];
  return [...wrap(left, g.cols, 2).map((t) => text(1, t)), ...(sure ? [{ k: 2, parts: [right] }] : [])];
};
/** What is left of the wall shows what stands in the list below it too: a name for it, and the thing itself. */
const rest = (l, rows, g) => {
  const left = g.rows - l.reduce((n, x) => n + x.k, 0);
  const gap = left > rows.length ? [text(1, "")] : [];
  return [...l, ...gap, ...rows.slice(0, left - gap.length)];
};
const pair = (a, b, g) => ({ k: 1, parts: [{ at: 0, text: a, st: "dim" }, { at: small(g) ? 10 : 12, text: cut(b, g.cols - (small(g) ? 10 : 12)) }] });
const short = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const LINES = {
  who: (a, g) => {
    const pages = [a.source, ...a.sources.map((s) => s.url).filter((u) => u !== a.source)].filter(Boolean);
    return rest([...big(a.name, g, 4, 4), ...second(a.job ?? "", a.sure, g)], pages.map((u, i) => (small(g) ? text(1, cut(short(u), g.cols), "dim") : pair(i ? "" : "Proof", short(u), g))), g);
  },
  company: (a, g) => {
    const f = a.facts;
    const facts = ["customers", "industry", "size", "town", "founded"].filter((n) => f[n]).map((n) => pair(FACTS[n], String(f[n].value), g));
    return rest([...big(String(f.name?.value ?? a.website), g, small(g) ? 6 : 3, 3), ...wrap(String(f.what?.value ?? ""), g.cols, small(g) ? 3 : 2).map((t) => text(1, t))], facts, g);
  },
  signals: (a, g) => {
    const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    const top = big(`${a.signals.length} ${a.signals.length === 1 ? "event" : "events"}`, g, 3, 3);
    // The newest is told in up to three lines, the others in one.
    const at = small(g) ? 7 : 8;
    const told = a.signals.flatMap((s, i) => wrap(s.what, g.cols - at, i || !small(g) ? 1 : 3).map((t, n) => ({ k: 1, parts: [{ at: 0, text: n ? "" : day(s.date), st: "gold" }, { at, text: t }] })));
    return rest(top, told, g);
  },
};
const DOES = {
  who: ["Reading who they say they are", "Looking for a page that proves it", "Checking that they are still there"],
  company: ["Reading its own pages", "Looking for the imprint", "Keeping only what a page proves"],
  signals: ["Reading its news and open jobs", "Looking at the date of each", "Leaving out what is old"],
};
const TURN = { steps: [4, 9], spread: 0.6 };

/** Gets the board going. `done` hears of every answer. */
export function board(done) {
  const form = $("ask");
  const result = $("result");
  const w = wall($("ask-wall"));
  const site = field(form.querySelector(".field"));
  const picked = () => form.elements.kind.value;
  const kinds = [...form.elements.kind];
  /** What stands on the wall before anybody asks: on a large one all three questions, else the one that is picked. */
  const hello = () => {
    result.hidden = true;
    if (w.grid().rows * (small(w.grid()) ? 1 : 2) >= 15) {
      return w.show((g) => kinds.flatMap((k) => {
        const [asks, price] = [k.dataset.asks, { at: g.cols - k.dataset.price.length, text: k.dataset.price, st: k.checked ? "gold" : "dim" }];
        const lines = wrap(asks, g.cols / 2, 2).map((t) => text(2, t, k.checked ? "cream" : "dim"));
        return [...lines, { k: 1, parts: [{ at: 0, text: small(g) ? k.dataset.api : `GET /v1/${k.value}?website=acme.com`, st: "dim" }, price] }];
      }), TURN);
    }
    const { asks, gives, price } = kinds.find((k) => k.checked).dataset;
    w.show((g) => [...big(asks, g, 4, 2), ...wrap(gives, g.cols, 3).map((t) => text(1, t, "dim")), text(1, `${price[0].toUpperCase()}${price.slice(1)}, nothing if nothing is found`, "gold")], TURN);
  };
  const days = $("days-row");
  const showDays = () => days && (days.hidden = picked() !== "signals");
  form.addEventListener("change", (e) => {
    if (e.target.name !== "kind") return;
    showDays();
    hello();
  });
  showDays(); // a browser may remember what was picked before
  if (picked() !== "who") hello();

  onSubmit(form, $("ask-say"), $("website"), async () => {
    const kind = picked();
    // An empty box asks for the example, but never at the cost of an account.
    if (form.dataset.to === "/try") $("website").value ||= $("website").placeholder;
    const website = $("website").value.trim();
    if (!website) throw Object.assign(new Error("Type the website of a company, like acme.com."), { status: 400 });
    site.show();
    result.hidden = false;
    result.replaceChildren(el("p", "Reading. This takes 2 to 30 seconds."));
    const steps = [`Opening ${website.replace(/^https?:\/\//, "").slice(0, 40)}`, ...DOES[kind]];
    let at = 0;
    const busy = () => {
      const top = small(w.grid()) ? 4 : 2;
      w.show((g) => {
        const l = big(steps[at], g, top, 2);
        const used = l.reduce((n, x) => n + x.k, 0);
        return [...l, ...Array.from({ length: top - used }, () => text(1, ""))];
      }, { steps: [2, 5], spread: 0.35 }, [top, w.grid().rows]);
    };
    busy();
    const next = setInterval(() => at < steps.length - 1 && (at++, busy()), 2400);
    try {
      const a = form.dataset.to === "/try" ? await api("POST", "/try", { ask: kind, website }) : await api("POST", `/v1/${kind}`, { website, ...(kind === "signals" && { days: Number($("days").value) }) });
      clearInterval(next);
      w.show((g) => (a.found ? LINES[kind](a, g) : [...big(NOTHING[kind], g, 4, 2), text(1, "Nothing found is free", "gold"), text(1, ""), ...wrap(a.why === "left_out" ? LEFT_OUT : (a.why ?? ""), g.cols, 4).map((t) => text(1, t, "dim"))]), { steps: [6, 14], spread: 0.9 });
      show(kind, a);
      await done?.(kind, a);
    } catch (e) {
      hello();
      throw e;
    } finally {
      clearInterval(next);
    }
  });
}
