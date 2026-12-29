// The box that answers, on the front page and on the account page: a question, a website, and the answer below.
import { $, api, onSubmit } from "./common.js";

/** <tag class>text</tag>. Text from outside only ever goes in as text. */
export const el = (tag, text, attrs = {}) => {
  const e = document.createElement(tag);
  if (text !== null) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
export const dollars = (n) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;

/** The same as READ_FIRST in words.ts. */
const READ_FIRST = "New. The reason is our conclusion, so read the page before you write.";
const LEFT_OUT = "A person at this company asked not to be shown.";
const NOTHING = { who: "Nobody could be named", company: "Nothing could be proved", signals: "No news could be proved", buyers: "No company with a proved reason" };
const FACTS = {
  name: "Name", legal_name: "Legal name", industry: "Industry", customers: "Sells to", size: "Size", founded: "Founded", town: "Town", country: "Country",
  address: "Address", email: "E-mail", phone: "Phone", register: "Register",
};
const DOES = {
  who: ["Reading who they say they are", "Looking for a page that proves it", "Checking that they are still there"],
  company: ["Reading its own pages", "Looking for the imprint", "Keeping only what a page proves"],
  signals: ["Reading its news and open jobs", "Looking at the date of each", "Leaving out what is old"],
  buyers: ["Reading what you sell", "Looking through what just happened", "Who of them may need that now?", "Checking each reason", "Leaving out what does not hold"],
};

const box = (tag, cls, ...parts) => {
  const e = el(tag, null, cls ? { class: cls } : {});
  e.append(...parts.filter(Boolean));
  return e;
};
const short = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
/** Our API gives out only http(s) addresses, and we look once more. */
const linkTo = (url, text) => (/^https?:\/\//.test(url) ? el("a", text ?? short(url), { href: url, rel: "noopener noreferrer nofollow", target: "_blank" }) : "");
/** Only whose page it is: the rest of an address can contain the name of a person. */
const host = (url) => short(url).split(/[/?#]/)[0];
const likely = (sure) => (sure === "sure" ? "" : "Likely, so look at the page. ");
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const near = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The large words of an answer. */
const BIG = {
  who: (a) => a.name,
  company: (a) => String(a.facts.what?.value ?? a.facts.name?.value ?? a.website),
  signals: (a) => `${a.signals.length} ${a.signals.length === 1 ? "thing" : "things"} happened in ${a.days === 1 ? "one day" : `${a.days} days`}`,
  buyers: (a) => `${a.companies.length} ${a.companies.length === 1 ? "company" : "companies"} may need what you sell now`,
};
const commas = (parts) => parts.flatMap((p, i) => (i ? [", ", p] : [p]));
/** What stands below them. */
const REST = {
  who: (a) => {
    const pages = [...new Set([a.source, ...a.sources.map((s) => s.url)])].filter(Boolean).slice(0, 4);
    return [a.job && el("p", a.job, { class: "job" }), pages.length > 0 && box("p", "proof", likely(a.sure), "Proof: ", ...commas(pages.map((p) => linkTo(p)))), a.note && el("p", a.note, { class: "why" })];
  },
  company: (a) => {
    const what = a.facts.what;
    const lines = Object.entries(FACTS).filter(([name]) => a.facts[name] && !(name === "name" && !what)).map(([name, label]) => {
      const f = a.facts[name];
      return box("div", "", el("dt", label), box("dd", "", el("p", f.said ? `${f.value} (“${f.said}”)` : String(f.value)), box("small", "", f.sure === "sure" ? "" : "Likely, ", linkTo(f.source))));
    });
    const links = Object.entries(a.links ?? {}).map(([name, url]) => linkTo(url, name)).filter(Boolean);
    const first = what ?? a.facts.name;
    return [first && box("p", "proof", likely(first.sure), "Proof: ", linkTo(first.source)), box("dl", "facts", ...lines), links.length > 0 && box("p", "proof", "Profiles: ", ...commas(links))];
  },
  signals: (a) => [
    box("ul", "news", ...a.signals.map((s) => box("li", "", el("time", near(s.date), { datetime: s.date, title: day(s.date) }), box("div", "", s.what, box("small", "", s.why && `${s.why} `, likely(s.sure), linkTo(s.source)))))),
  ],
  buyers: (a) => [
    a.seller.what && el("p", `We think this is what you sell: ${a.seller.what}`, { class: "why" }),
    box("ul", "news", ...a.companies.map((c) => box("li", "", el("time", near(c.date), { datetime: c.date, title: day(c.date) }), box("div", "", box("strong", "", linkTo(`https://${c.website}`, c.company)), ` ${c.why}`, box("small", "", `${c.what} `, likely(c.sure), "Proof: ", linkTo(c.source, host(c.source))))))),
    el("p", READ_FIRST, { class: "proof" }),
  ],
};

/** Gets the box going. `done` hears of every answer. */
export function board(done) {
  const form = $("ask");
  const result = $("result");
  const picked = () => form.querySelector("[name=kind]:checked");
  const days = $("days-row");
  const field = $("website");
  const label = form.querySelector("[for=website]");
  const usualWords = [field.placeholder, label.textContent];
  const show = (...parts) => result.replaceChildren(box("div", "", ...parts));
  const big = (text, cls = "") => box("p", text.length > 34 ? "big long" : "big", el("span", text, cls ? { class: cls } : {}));
  /** What stands there before anybody asks. */
  const hello = () => {
    const { gives, after } = picked().dataset;
    show(el("p", gives, { class: "gives" }), el("p", after, { class: "fine" }));
  };
  const turn = () => {
    const { days: usual, own } = picked().dataset;
    // Who could buy is asked about their own website, so our example must not stand there.
    if (own && field.value === usualWords[0]) field.value = "";
    [field.placeholder, label.textContent] = own ? ["your own website", "Your own website"] : usualWords;
    if (!days) return;
    days.hidden = !usual;
    if (usual) $("days").value = usual;
  };
  form.addEventListener("change", (e) => {
    if (e.target.name !== "kind") return;
    turn();
    hello();
  });
  if (picked().value !== "who") turn(), hello(); // a browser may remember what was picked before

  onSubmit(form, $("ask-say"), field, async () => {
    const kind = picked().value;
    // An empty box asks for the example, but never at the cost of an account.
    const { own } = picked().dataset;
    if (form.dataset.to === "/try" && !own) field.value ||= field.placeholder;
    const website = field.value.trim();
    if (!website) throw Object.assign(new Error(own ? "Type your own website, like acme.com." : "Type the website of a company, like acme.com."), { status: 400 });
    result.setAttribute("aria-busy", "true");
    const clock = el("span", "", { "aria-hidden": "true" });
    const now = el("p", "", { class: "gives" });
    const steps = [`Opening ${short(website).slice(0, 40)}`, ...DOES[kind]].map((s) => `${s}…`);
    now.textContent = steps[0];
    show(now, el("span", null, { class: "wait", "aria-hidden": "true" }), box("p", "fine", "2 to 30 seconds. ", clock));
    const t0 = performance.now();
    let at = 0;
    const tick = setInterval(() => (clock.textContent = `${((performance.now() - t0) / 1000).toFixed(1)} s`), 100);
    const next = setInterval(() => at < steps.length - 1 && (now.textContent = steps[++at]), 2400);
    try {
      const a = form.dataset.to === "/try" ? await api("POST", "/try", { ask: kind, website }) : await api("POST", `/v1/${kind}`, { website, ...(picked().dataset.days && { days: Number($("days").value) }) });
      const cost = `${a.charged_usd ? `Cost ${dollars(a.charged_usd)}` : "Free"}, ${a.seconds} seconds${a.cached ? ", from memory" : ""}`;
      const none = [el("p", a.why === "left_out" ? LEFT_OUT : (a.why ?? ""), { class: "why" }), a.looked_at?.length > 0 && el("p", `Looked at: ${a.looked_at.join(", ")}.`, { class: "proof" })];
      show(el("p", a.website, { class: "about" }), big(a.found ? BIG[kind](a) : NOTHING[kind], a.found && kind === "who" ? "pen" : ""), ...(a.found ? REST[kind](a) : none), el("p", cost, { class: "fine" }));
      await done?.(kind, a);
    } catch (e) {
      hello();
      throw e;
    } finally {
      clearInterval(tick);
      clearInterval(next);
      result.removeAttribute("aria-busy");
    }
  });
}
