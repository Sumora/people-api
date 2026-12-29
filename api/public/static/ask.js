// The sentence that answers, on the front page and on the account page: a question, a website, and the answer below.
import { $, api, onSubmit } from "./common.js";
import { field, melt, sizeOf } from "./liquid.js";
import { ribbon } from "./ribbon.js";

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
  name: "Name", legal_name: "Legal name", industry: "Industry", customers: "Sells to", size: "Size", founded: "Founded", town: "Town", country: "Country",
  address: "Address", email: "E-mail", phone: "Phone", register: "Register",
};
const DOES = {
  who: ["Reading who they say they are", "Looking for a page that proves it", "Checking that they are still there"],
  company: ["Reading its own pages", "Looking for the imprint", "Keeping only what a page proves"],
  signals: ["Reading its news and open jobs", "Looking at the date of each", "Leaving out what is old"],
};

const box = (tag, cls, ...parts) => {
  const e = el(tag, null, cls ? { class: cls } : {});
  e.append(...parts.filter(Boolean));
  return e;
};
const short = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
/** Our API gives out only http(s) addresses, and we look once more. */
const linkTo = (url, text) => (/^https?:\/\//.test(url) ? el("a", text ?? short(url), { href: url, rel: "noopener noreferrer nofollow", target: "_blank" }) : "");
const mark = (sure) => el("mark", sure === "sure" ? "Sure" : "Likely", { "data-sure": sure });
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const kindOf = (s) => `${s.kind[0].toUpperCase()}${s.kind.slice(1)}, ${day(s.date)}`;

/** The pages that prove an answer, each on a thread that comes out of it. */
function threads(pages) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  const list = el("ul", null, { "aria-label": "The pages that say so" });
  const ways = pages.map((p, i) => {
    const way = document.createElementNS(NS, "path");
    way.setAttribute("pathLength", "1");
    way.style.animationDelay = `${0.35 + i * 0.12}s`;
    svg.append(way);
    const li = box("li", "", linkTo(p.url), p.title && el("small", p.title));
    li.style.animationDelay = `${0.75 + i * 0.12}s`;
    list.append(li);
    return way;
  });
  const out = box("div", "threads", svg, list);
  new ResizeObserver(() => {
    const r = out.getBoundingClientRect();
    [...list.children].forEach((li, i) => {
      const b = li.getBoundingClientRect();
      const x = b.left - r.left + 5, y = b.top - r.top + 13;
      ways[i].setAttribute("d", y < 60 || x > 12 ? `M5,0C5,${y * 0.55} ${x},${y * 0.25} ${x},${y - 9}` : `M5,0L5,${y - 9}`);
    });
  }).observe(out);
  return out;
}

/** The large words of an answer. */
const BIG = {
  who: (a) => `${a.name}.`,
  company: (a) => String(a.facts.what?.value ?? a.facts.name?.value ?? a.website),
  signals: (a) => a.signals[0].what,
};
/** What stands below them. */
const REST = {
  who: (a) => {
    const pages = [{ url: a.source, title: a.sources.find((s) => s.url === a.source)?.title }, ...a.sources.filter((s) => s.url !== a.source)].filter((p) => p.url);
    return [box("p", "job", a.job && `${a.job}. `, mark(a.sure), pages.length === 1 ? ", 1 page says so." : `, ${pages.length} pages say so.`), a.note && el("p", a.note, { class: "why" }), threads(pages)];
  },
  company: (a) => {
    const what = a.facts.what;
    const lines = Object.entries(FACTS).filter(([name]) => a.facts[name] && !(name === "name" && !what)).map(([name, label], i) => {
      const f = a.facts[name];
      const line = box("div", "", el("dt", label), box("dd", "", el("p", f.said ? `${f.value} (“${f.said}”)` : String(f.value)), box("small", "", `${f.sure === "sure" ? "Sure" : "Likely"}, `, linkTo(f.source))));
      line.style.animationDelay = `${0.25 + i * 0.06}s`;
      return line;
    });
    const links = Object.entries(a.links ?? {}).flatMap(([name, url], i) => [i ? ", " : "Profiles: ", linkTo(url, name)]);
    const first = what ?? a.facts.name;
    return [first && box("p", "job", mark(first.sure), ", ", linkTo(first.source)), box("dl", "facts", ...lines), links.length > 0 && box("p", "after", ...links)];
  },
  signals: (a) => {
    const proof = (s) => box("p", "proof", mark(s.sure), ", ", linkTo(s.source));
    const [first, ...others] = a.signals;
    return [
      el("p", kindOf(first), { class: "job" }), first.why && el("p", first.why, { class: "why" }), proof(first),
      others.length > 0 && box("ul", "news", ...others.map((s) => box("li", "", el("p", kindOf(s), { class: "after" }), el("h3", s.what), s.why && el("p", s.why, { class: "why" }), proof(s)))),
      el("p", `${a.signals.length} ${a.signals.length === 1 ? "event" : "events"} in ${a.days === 1 ? "one day" : `${a.days} days`}.`, { class: "after" }),
    ];
  },
};

/** Gets the sentence going. `done` hears of every answer. */
export function board(done) {
  const form = $("ask");
  const result = $("result");
  const site = field(form.querySelector(".gap"));
  const picked = () => form.querySelector("[name=kind]:checked");
  const days = $("days-row");
  const big = el("p", "", { class: "big" });
  const say = (text) => {
    big.style.setProperty("--len", String(sizeOf(text)));
    melt(big, text, { blur: 14 });
  };
  /** The large words, and under them something new. */
  const show = (text, ...parts) => {
    if (big.parentNode !== result) {
      big.textContent = "";
      delete big.dataset.melt;
      result.replaceChildren(big);
    }
    result.replaceChildren(big, box("div", "rest", ...parts));
    say(text);
  };
  /** What stands there before anybody asks. */
  const hello = () => {
    const { gives, after } = picked().dataset;
    result.replaceChildren(box("div", "rest", el("p", gives, { class: "gives" }), el("p", after, { class: "after" })));
  };
  const turn = () => {
    melt($("sentence"), picked().dataset.says);
    if (days) days.hidden = picked().value !== "signals";
  };
  form.addEventListener("change", (e) => {
    if (e.target.name !== "kind") return;
    turn();
    hello();
  });
  if (picked().value !== "who") turn(), hello(); // a browser may remember what was picked before

  onSubmit(form, $("ask-say"), $("website"), async () => {
    const kind = picked().value;
    // An empty gap asks for the example, but never at the cost of an account.
    if (form.dataset.to === "/try") $("website").value ||= $("website").placeholder;
    const website = $("website").value.trim();
    if (!website) throw Object.assign(new Error("Type the website of a company, like acme.com."), { status: 400 });
    site.look();
    site.busy(true);
    result.setAttribute("aria-busy", "true");
    const clock = el("span", "", { "aria-hidden": "true", class: "clock" });
    const steps = [`Opening ${short(website).slice(0, 40)}`, ...DOES[kind]].map((s) => `${s}…`);
    show(steps[0], box("p", "why", "Reading. This takes 2 to 30 seconds. ", clock));
    const t0 = performance.now();
    let at = 0;
    const tick = setInterval(() => (clock.textContent = `${((performance.now() - t0) / 1000).toFixed(1)} s`), 100);
    const next = setInterval(() => at < steps.length - 1 && say(steps[++at]), 2400);
    try {
      const a = form.dataset.to === "/try" ? await api("POST", "/try", { ask: kind, website }) : await api("POST", `/v1/${kind}`, { website, ...(kind === "signals" && { days: Number($("days").value) }) });
      const parts = a.found ? REST[kind](a) : [el("p", a.why === "left_out" ? LEFT_OUT : (a.why ?? ""), { class: "why" }), el("p", "Nothing found is free.", { class: "why" })];
      if (a.looked_at?.length) parts.push(el("p", `Looked at: ${a.looked_at.join(", ")}.`, { class: "after" }));
      parts.push(el("p", `${a.website}, ${a.charged_usd ? `cost ${dollars(a.charged_usd)}` : a.found ? "on us" : "free"}, ${a.seconds} seconds${a.cached ? ", from memory" : ""}`, { class: "after" }));
      show(a.found ? BIG[kind](a) : `${NOTHING[kind]}.`, ...parts);
      if (a.found) ribbon.pulse++;
      await done?.(kind, a);
    } catch (e) {
      hello();
      throw e;
    } finally {
      clearInterval(tick);
      clearInterval(next);
      site.busy(false);
      result.removeAttribute("aria-busy");
    }
  });
}
