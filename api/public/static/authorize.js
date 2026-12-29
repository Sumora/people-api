import { $, api } from "./common.js";

// Signed in or not, the address of this page stays the same: it says which app asks and what it needs.
if ($("ask-code")) {
  const { signIn } = await import("./signin.js");
  signIn({ extra: { key: false }, back: location.pathname + location.search, done: () => location.reload() });
}

if ($("allow")) {
  // Another window can lie on top and vanish between the two clicks of a double click. So the first moment does not count.
  let since = performance.now();
  for (const [what, on] of [["focus", window], ["visibilitychange", document]]) on.addEventListener(what, () => (since = performance.now()));

  let busy = false;
  const decide = async (allow) => {
    if (busy || performance.now() - since < 500) return;
    busy = true;
    $("allow-say").textContent = "";
    try {
      const { to, go } = await api("POST", "/authorize", { ticket: $("allow").dataset.ticket, allow });
      $("go-back").href = to;
      if (!allow) {
        $("after-title").textContent = "Not connected";
        $("after-say").textContent = "The app gets nothing. You can close this page now.";
        $("go-back").classList.add("dark");
      }
      $("ask-them").hidden = true;
      $("after").hidden = false;
      $("after-title").focus();
      if (go) location.assign(to);
    } catch (e) {
      if (e.status === 401) return location.reload(); // signed out meanwhile
      $("allow-say").textContent = e.message;
      busy = false;
    }
  };
  $("allow").addEventListener("click", () => decide(true));
  $("no").addEventListener("click", () => decide(false));
  $("other").addEventListener("click", async () => {
    await api("POST", "/v1/signout").catch(() => {});
    location.reload();
  });
}
