import { $, api, copy, onSubmit } from "./common.js";
import { field, melt } from "./liquid.js";
import { ribbon, still } from "./ribbon.js";

const ask = $("ask-code");
const give = $("give-code");
const mail = field(ask.querySelector(".gap"));
const digits = field(give.querySelector(".gap"));
const pause = (ms) => new Promise((done) => setTimeout(done, still ? 0 : ms));
let email = "";

const heading = (title, lede) => {
  melt($("title"), title, { blur: 14 });
  $("lede").textContent = lede;
};
/** Shows one of the three steps, marks it in the list, and lets the ribbon take the way of that step. */
const STEPS = [["ask", ask], ["give", give], ["got", $("got")]];
const step = (at) => {
  STEPS.forEach(([name, part], i) => (part.hidden = $(`way-${name}`).hidden = i !== at));
  [...$("steps").children].forEach((li, i) => (i === at ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current")));
  dispatchEvent(new Event("resize"));
};

onSubmit(ask, $("email-say"), $("email"), async () => {
  email = $("email").value.trim();
  mail.busy(true);
  let message;
  try {
    ({ message } = await api("POST", "/v1/signup", { email }));
  } finally {
    mail.busy(false);
  }
  heading("The code is", `Look into your mail. You typed ${email}. ${message}`);
  step(1);
  $("code").value = "";
  digits.look();
  $("code").focus();
});

onSubmit(give, $("code-say"), $("code"), async () => {
  digits.busy(true);
  let said;
  try {
    [said] = await Promise.all([api("POST", "/v1/signup/verify", { email, code: $("code").value }), pause(700)]);
  } finally {
    digits.busy(false);
  }
  ribbon.pulse++;
  if (!said.api_key) {
    // an old friend, who is signed in now
    heading("Welcome back", "You are signed in. Your account opens now.");
    give.hidden = true;
    await pause(1500);
    return location.assign("/app");
  }
  for (const spot of document.querySelectorAll("[data-key]")) spot.textContent = said.api_key;
  heading(
    said.new_account ? "Your key is here" : "Welcome back",
    said.credit_usd > 0 ? `Your credit is $${said.credit_usd.toFixed(2)}.` : "This address had its free credit before, so your credit is $0.",
  );
  $("gets").hidden = true;
  $("done").hidden = false;
  step(2);
  melt($("key"), said.api_key, { blur: 18, ms: 1400 });
  scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  $("title").focus({ preventScroll: true });
});

// The sixth digit sends the code. Spaces and dashes of a pasted code do not count.
$("code").addEventListener("input", (e) => {
  const only = e.target.value.replace(/\D/g, "").slice(0, 6);
  if (only !== e.target.value) {
    e.target.value = only;
    digits.look();
  }
  if (only.length === 6) give.requestSubmit();
});

$("again").addEventListener("click", () => {
  heading("A free key for", "Type your address again, and we send a new code.");
  step(0);
  mail.look();
  $("email").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").dataset.melt));
