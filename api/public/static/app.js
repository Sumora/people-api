import { $, api, copy, onSubmit } from "./common.js";

/** <tag class>text</tag>. Text from outside only ever goes in as text. */
const el = (tag, text, attrs = {}) => {
  const e = document.createElement(tag);
  if (text !== null) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
const dollars = (n) => `$${n.toFixed(n === 0 || Math.round(n * 1000) % 10 === 0 ? 2 : 3)}`;

async function refresh() {
  const me = await api("GET", "/v1/account");
  $("left").textContent = $("sure-left").textContent = dollars(me.credit_left_usd);
  $("used").textContent = dollars(me.used_today_usd);
  $("count").textContent = me.questions_today;
}

// Try it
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
  who: (a) => [el("h3", a.name), a.job && el("p", a.job), proof(a.sure, a.source), a.note && el("p", a.note)],
  company: (a) => {
    const lines = Object.entries(FACTS).filter(([name]) => a.facts[name]).map(([name, label]) => {
      const f = a.facts[name];
      return box("div", "", el("dt", label), box("dd", "", el("p", f.said ? `${f.value} (“${f.said}”)` : String(f.value)), proof(f.sure, f.source)));
    });
    const links = Object.entries(a.links).flatMap(([name, url], i) => [i ? ", " : "Profiles: ", linkTo(url, name)]);
    return [el("h3", a.facts.name?.value ?? a.website), box("dl", "list", ...lines), links.length > 0 && box("p", "", ...links)];
  },
  signals: (a) => [
    el("h3", `${a.signals.length} ${a.signals.length === 1 ? "event" : "events"} in ${a.days === 1 ? "one day" : `${a.days} days`}`),
    box("ul", "list", ...a.signals.map((s) => {
      const day = new Date(`${s.date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      return box("li", "", el("p", `${s.kind[0].toUpperCase()}${s.kind.slice(1)}, ${day}`, { class: "when" }), el("p", s.what, { class: "told" }), s.why && el("p", s.why), proof(s.sure, s.source));
    })),
  ],
};

function show(kind, a) {
  const parts = a.found ? SHOW[kind](a) : [el("h3", NOTHING[kind]), el("p", a.why === "left_out" ? LEFT_OUT : (a.why ?? ""))];
  if (a.looked_at?.length) parts.push(el("p", `Looked at: ${a.looked_at.join(", ")}.`));
  parts.push(el("p", `${a.website}, ${a.charged_usd ? `cost ${dollars(a.charged_usd)}` : "free"}, ${a.seconds} seconds${a.cached ? ", from memory" : ""}`, { class: "last" }));
  $("result").replaceChildren(...parts.filter(Boolean));
}

const SHORT = { who: "People", company: "Company", signals: "Signals" };
function addRow(kind, a) {
  const tr = el("tr", null);
  const now = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  tr.append(el("th", a.website, { scope: "row" }), el("td", SHORT[kind]), el("td", now, { class: "when" }), el("td", a.found ? "Found" : "Nothing"), el("td", dollars(a.charged_usd), { class: "num" }));
  $("rows").prepend(tr);
  $("no-rows").hidden = true;
}

const picked = () => $("ask").elements.kind.value;
const showDays = () => ($("days-row").hidden = picked() !== "signals");
$("ask").addEventListener("change", showDays);
showDays(); // a browser may remember what was picked before

onSubmit($("ask"), $("ask-say"), $("website"), async () => {
  const kind = picked();
  const result = $("result");
  result.hidden = false;
  result.replaceChildren(el("p", "Reading. This takes 2 to 30 seconds."));
  try {
    const a = await api("POST", `/v1/${kind}`, { website: $("website").value, ...(kind === "signals" && { days: Number($("days").value) }) });
    show(kind, a);
    addRow(kind, a);
    await refresh();
  } catch (e) {
    result.hidden = true;
    throw e;
  }
});

// Buy: off to the checkout, and look for the credit when we come back
for (const button of document.querySelectorAll("[data-pack]")) {
  button.addEventListener("click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    $("buy-say").textContent = "";
    try {
      location.assign((await api("POST", "/v1/buy", { pack: button.dataset.pack })).checkout_url);
    } catch (e) {
      $("buy-say").textContent = e.message;
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}

async function lookForCredit(id) {
  const box = $("bought");
  box.hidden = false;
  box.textContent = "We are waiting for word of your payment. This takes a few seconds.";
  history.replaceState(null, "", "/app#buy");
  for (let i = 0; i < 20; i++) {
    const { purchases } = await api("GET", "/v1/purchases").catch(() => ({ purchases: [] }));
    const mine = purchases.find((p) => p.id === id);
    if (mine && mine.state !== "open") {
      await refresh();
      box.textContent = `Thank you. ${dollars(mine.credit_usd)} of credit is on your account.`;
      return;
    }
    await new Promise((done) => setTimeout(done, 3000));
  }
  box.textContent = "Your payment has not reached us yet. If you did pay, the credit comes by itself. Is it not here in an hour? Write to support@trysumora.com.";
}
const back = new URLSearchParams(location.search).get("bought");
if (back && $("bought")) lookForCredit(back);

// Keys
function countKeys() {
  $("no-keys").hidden = $("keys").children.length > 0;
}

onSubmit($("make-key"), $("key-say"), $("key-name"), async () => {
  const k = await api("POST", "/v1/keys", { name: $("key-name").value });
  $("key-name").value = "";
  $("key").textContent = k.api_key;
  $("new-key").hidden = false;
  const li = el("li", null, { "data-id": k.id });
  li.append(el("strong", k.name), el("code", `ppl_live_…${k.last4}`), el("span", "just made"), el("button", "Delete", { type: "button", class: "link", "data-delete": "", "aria-label": `Delete the key ${k.name}` }));
  $("keys").append(li);
  countKeys();
  $("key-label").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));

// The first click asks, the second one deletes.
$("keys").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete]");
  if (!button) return;
  if (!button.dataset.asked) {
    button.dataset.asked = "yes";
    button.textContent = "Really delete?";
    setTimeout(() => {
      delete button.dataset.asked;
      button.textContent = "Delete";
    }, 4000);
    return;
  }
  const li = button.closest("li");
  try {
    await api("DELETE", `/v1/keys/${encodeURIComponent(li.dataset.id)}`);
    if (li.querySelector("code").textContent.slice(-4) === $("key").textContent.slice(-4)) $("new-key").hidden = true;
    li.remove();
    countKeys();
    $("key-name").focus();
  } catch (e) {
    $("key-say").textContent = e.message;
  }
});

// Leave
$("signout").addEventListener("click", async () => {
  await api("POST", "/v1/signout").catch(() => {});
  location.assign("/");
});
$("delete-account").addEventListener("click", () => $("sure").showModal());
$("sure-no").addEventListener("click", () => $("sure").close());
$("sure-yes").addEventListener("click", async () => {
  try {
    await api("DELETE", "/v1/account");
    location.assign("/");
  } catch (e) {
    $("sure-say").textContent = e.message;
  }
});
