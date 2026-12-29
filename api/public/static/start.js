import { $, copy } from "./common.js";
import { heading, signIn, step } from "./signin.js";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

signIn({
  back: "/app",
  done: async (said) => {
    if (!said.api_key) {
      // an old friend, who is signed in now
      heading("Welcome back", "You are signed in. Your account opens now.");
      step(-1);
      await pause(1500);
      return location.assign("/app");
    }
    for (const spot of document.querySelectorAll("[data-key]")) spot.textContent = said.api_key;
    heading(
      said.new_account ? "Here is your key" : "Welcome back",
      said.credit_usd > 0 ? `Your credit is $${said.credit_usd.toFixed(2)}.` : "This address had its free credit before, so your credit is $0.",
    );
    $("gets").hidden = true;
    $("done").hidden = false;
    step(-1);
    $("got").hidden = false;
    $("key").textContent = said.api_key;
    scrollTo({ top: 0 });
    $("title").focus({ preventScroll: true });
  },
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));
