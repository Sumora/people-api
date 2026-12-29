import { $, api, onSubmit, put } from "./common.js";

// Signing in with a code by mail, the same on /start and /authorize.
const ask = $("ask-code");
const give = $("give-code");
const first = $("title").textContent;

export const heading = (title, lede) => {
  put($("title"), title);
  put($("lede"), lede);
};
/** Shows the first step, the second, or none of them. */
export const step = (at) => [ask, give].forEach((part, i) => (part.hidden = i !== at));

/** `extra` goes along with the code. `done` gets the answer. `back` is where Google sends people after that. */
export function signIn({ extra = {}, back, done }) {
  let email = "";
  onSubmit(ask, $("email-say"), $("email"), async () => {
    email = $("email").value.trim();
    await api("POST", "/v1/signup", { email });
    heading("Type the code", `We sent six digits to ${email}.`);
    step(1);
    $("code").value = "";
    $("code").focus();
  });

  onSubmit(give, $("code-say"), $("code"), async () => {
    await done(await api("POST", "/v1/signup/verify", { email, code: $("code").value, ...extra }));
  });

  // The sixth digit sends the code. Spaces and dashes of a pasted code do not count.
  $("code").addEventListener("input", (e) => {
    const only = e.target.value.replace(/\D/g, "").slice(0, 6);
    if (only !== e.target.value) e.target.value = only;
    if (only.length === 6) give.requestSubmit();
  });

  $("again").addEventListener("click", () => {
    heading(first, "Type your address again, and we send a new code.");
    step(0);
    $("email").focus();
  });

  // There is such a button only where signing in with Google is set up.
  $("google")?.addEventListener("click", async () => {
    try {
      location.assign((await api("POST", "/signin/google", { back })).to);
    } catch (e) {
      $("email-say").textContent = e.message;
    }
  });
}
