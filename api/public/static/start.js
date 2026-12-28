import { $, api, copy, onSubmit } from "./common.js";
import { field } from "./flaps.js";
import { LAND, keyFlaps, keyLines } from "./key.js";

const ask = $("ask-code");
const give = $("give-code");
const key = keyFlaps(document);
field(ask.querySelector(".field"));
const digits = field(give.querySelector(".field"));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
for (const id of ["email", "code"]) $(id).addEventListener("input", () => key.nudge()); // the key feels every letter
const pause = (ms) => new Promise((done) => setTimeout(done, still ? 0 : ms));
let email = "";

const heading = (title, lede) => {
  $("title").textContent = title;
  $("lede").textContent = lede;
};
/** Lights the lamps: address, code, key. */
const step = (at) =>
  [...$("steps").children].forEach((li, i) => {
    li.toggleAttribute("data-done", i < at);
    if (i === at) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });

const empty = (g) => keyLines("ppl_live_", g);

onSubmit(ask, $("email-say"), $("email"), async () => {
  email = $("email").value.trim();
  const { message } = await api("POST", "/v1/signup", { email });
  heading("Look into your mail", `You typed ${email}. ${message}`);
  ask.hidden = true;
  give.hidden = false;
  step(1);
  $("code").value = "";
  digits.look();
  $("code").focus();
});

onSubmit(give, $("code-say"), $("code"), async () => {
  key.show(empty, { steps: [1, 2] }, [0, 9]); // the whole board runs while we look
  let said;
  try {
    [said] = await Promise.all([api("POST", "/v1/signup/verify", { email, code: $("code").value }), pause(700)]);
  } catch (e) {
    digits.look("bad");
    key.show(empty, { steps: [1, 3], spread: 0.4 });
    throw e;
  }
  digits.look("sun");
  if (!said.api_key) {
    // an old friend, who is signed in now
    heading("Welcome back", "You are signed in. Your account opens now.");
    key.show(({ cols }) => (cols < 20 ? ["Welcome back"] : ["", "Welcome back"]).map((text) => ({ k: 1, parts: [{ at: 0, text }] })), LAND);
    await pause(1500);
    return location.assign("/app");
  }
  key.show((g) => keyLines(said.api_key, g), LAND);
  $("key").textContent = said.api_key;
  for (const spot of document.querySelectorAll("[data-key]")) spot.textContent = said.api_key;
  await pause(1100);
  give.hidden = true;
  step(3);
  heading(
    said.new_account ? "Your key is here" : "Welcome back",
    said.credit_usd > 0 ? `Your credit is $${said.credit_usd.toFixed(2)}.` : "This address had its free credit before, so your credit is $0.",
  );
  $("key").hidden = $("got").hidden = $("done").hidden = false;
  $("title").focus({ preventScroll: true });
});

// The sixth digit sends the code. Spaces and dashes of a pasted code do not count.
$("code").addEventListener("input", (e) => {
  const only = e.target.value.replace(/\D/g, "").slice(0, 6);
  if (only !== e.target.value) {
    e.target.value = only;
    digits.show();
  }
  if (only.length === 6) give.requestSubmit();
});

$("again").addEventListener("click", () => {
  give.hidden = true;
  ask.hidden = false;
  step(0);
  heading("Get your free key", "Type your address again, and we send a new code.");
  $("email").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));
