import { board, dollars, el } from "./ask.js";
import { $, api, copy, onSubmit, put } from "./common.js";

const isEmpty = (left) => $("left").toggleAttribute("data-empty", left <= 0);
isEmpty(Number($("left").textContent.slice(1)));

async function refresh() {
  const me = await api("GET", "/v1/account");
  const left = dollars(me.credit_left_usd);
  isEmpty(me.credit_left_usd);
  put($("left"), left);
  put($("answers"), Math.floor(Math.round(me.credit_left_usd * 1e6) / Math.max(1, Math.round(me.prices_usd.who * 1e6))).toLocaleString("en-US"));
  $("sure-left").textContent = left;
  $("used").textContent = dollars(me.used_today_usd);
  $("count").textContent = me.questions_today;
}

const SHORT = { who: "People", company: "Company", signals: "Signals", buyers: "Buyers" };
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
function countKeys() {
  $("no-keys").hidden = $("keys").children.length > 0;
}

onSubmit($("make-key"), $("key-say"), $("key-name"), async () => {
  const k = await api("POST", "/v1/keys", { name: $("key-name").value });
  $("key-name").value = "";
  $("new-key").hidden = false;
  $("key").textContent = k.api_key;
  const li = el("li", null, { "data-id": k.id });
  li.append(el("strong", k.name), el("code", `ppl_live_…${k.last4}`), el("span", "just made"), el("button", "Delete", { type: "button", class: "link", "data-delete": "", "aria-label": `Delete the key ${k.name}` }));
  $("keys").append(li);
  countKeys();
  $("key-label").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));

/** A list whose lines can be deleted. The first click asks, the second one deletes. */
function deletable(list, path, say, gone) {
  list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-delete]");
    if (!button) return;
    const before = button.dataset.before ?? button.textContent;
    if (!button.dataset.before) {
      button.dataset.before = before;
      button.textContent = `Really ${before.toLowerCase()}?`;
      setTimeout(() => {
        delete button.dataset.before;
        button.textContent = before;
      }, 4000);
      return;
    }
    const li = button.closest("li");
    try {
      await api("DELETE", `${path}/${encodeURIComponent(li.dataset.id)}`);
      li.remove();
      gone(li);
    } catch (e) {
      say.textContent = e.message;
    }
  });
}
deletable($("keys"), "/v1/keys", $("key-say"), (li) => {
  if (li.querySelector("code").textContent.slice(-4) === $("key").textContent.slice(-4)) $("new-key").hidden = true;
  countKeys();
  $("key-name").focus();
});
deletable($("apps"), "/v1/apps", $("app-say"), () => {
  $("no-apps").hidden = $("apps").children.length > 0;
  $("apps-title").focus();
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

// A link to something behind a line that opens
const open = () => {
  const at = document.getElementById(location.hash.slice(1));
  if (at?.tagName === "DETAILS") at.open = true;
};
addEventListener("hashchange", open);
open();
