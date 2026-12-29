import { $, api, copy, onSubmit, put } from "./common.js";

const ask = $("ask-code");
const give = $("give-code");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let email = "";

const heading = (title, lede) => {
  put($("title"), title);
  put($("lede"), lede);
};
/** Shows one of the three steps. */
const STEPS = [ask, give, $("got")];
const step = (at) => STEPS.forEach((part, i) => (part.hidden = i !== at));

onSubmit(ask, $("email-say"), $("email"), async () => {
  email = $("email").value.trim();
  await api("POST", "/v1/signup", { email });
  heading("Type the code", `We sent six digits to ${email}.`);
  step(1);
  $("code").value = "";
  $("code").focus();
});

onSubmit(give, $("code-say"), $("code"), async () => {
  const said = await api("POST", "/v1/signup/verify", { email, code: $("code").value });
  if (!said.api_key) {
    // an old friend, who is signed in now
    heading("Welcome back", "You are signed in. Your account opens now.");
    give.hidden = true;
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
  step(2);
  $("key").textContent = said.api_key;
  scrollTo({ top: 0 });
  $("title").focus({ preventScroll: true });
});

// The sixth digit sends the code. Spaces and dashes of a pasted code do not count.
$("code").addEventListener("input", (e) => {
  const only = e.target.value.replace(/\D/g, "").slice(0, 6);
  if (only !== e.target.value) {
    e.target.value = only;
    }
  if (only.length === 6) give.requestSubmit();
});

$("again").addEventListener("click", () => {
  heading("Get a free key", "Type your address again, and we send a new code.");
  step(0);
  $("email").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));
