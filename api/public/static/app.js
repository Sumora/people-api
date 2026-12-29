import { board, dollars, el } from "./ask.js";
import { $, api, copy, onSubmit } from "./common.js";
import { field, melt } from "./liquid.js";
import { ribbon } from "./ribbon.js";

// The ribbon is as long as what is left of all credit this account ever got.
let got = Number($("left").dataset.got);
let was = Number($("left").textContent.slice(1));
const measure = (left) => {
  got += Math.max(0, left - was); // some was bought
  was = left;
  ribbon.left = got > 0 ? Math.min(1, left / got) : 0;
  $("left").toggleAttribute("data-empty", left <= 0);
  $("left").dataset.long = Math.min(8, dollars(left).length);
  dispatchEvent(new Event("ribbon"));
};
measure(was);

async function refresh() {
  const me = await api("GET", "/v1/account");
  const left = dollars(me.credit_left_usd);
  measure(me.credit_left_usd);
  melt($("left"), left, { blur: 14 });
  melt($("answers"), Math.floor(Math.round(me.credit_left_usd * 1e6) / Math.max(1, Math.round(me.prices_usd.who * 1e6))).toLocaleString("en-US"));
  $("sure-left").textContent = left;
  $("used").textContent = dollars(me.used_today_usd);
  $("count").textContent = me.questions_today;
}

const SHORT = { who: "People", company: "Company", signals: "Signals" };
function addRow(kind, a) {
  const tr = el("tr", null, { role: "row" });
  const cell = (text, cls) => el("td", text, { role: "cell", ...(cls && { class: cls }) });
  const now = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  tr.append(el("th", a.website, { scope: "row", role: "rowheader" }), cell(SHORT[kind]), cell(now), cell(a.found ? "Found" : "Nothing", a.found ? "yes" : "no"), cell(dollars(a.charged_usd), "num"));
  $("rows").prepend(tr);
  $("no-rows").hidden = true;
}

board(async (kind, a) => {
  addRow(kind, a);
  await refresh();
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
const name = field($("make-key").querySelector(".gap"));
function countKeys() {
  $("no-keys").hidden = $("keys").children.length > 0;
}

onSubmit($("make-key"), $("key-say"), $("key-name"), async () => {
  const k = await api("POST", "/v1/keys", { name: $("key-name").value });
  $("key-name").value = "";
  name.look();
  $("new-key").hidden = false;
  melt($("key"), k.api_key, { blur: 18, ms: 1400 });
  const li = el("li", null, { "data-id": k.id });
  li.append(el("strong", k.name), el("code", `ppl_live_…${k.last4}`), el("span", "just made"), el("button", "Delete", { type: "button", class: "link", "data-delete": "", "aria-label": `Delete the key ${k.name}` }));
  $("keys").append(li);
  countKeys();
  $("key-label").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").dataset.melt));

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
    if (li.querySelector("code").textContent.slice(-4) === $("key").dataset.melt?.slice(-4)) $("new-key").hidden = true;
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
