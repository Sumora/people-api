import { $, api, copy, onSubmit } from "./common.js";

const ask = $("ask-code");
const give = $("give-code");
let email = "";

const heading = (title, lede) => {
  $("title").textContent = title;
  $("lede").textContent = lede;
};

onSubmit(ask, $("email-say"), $("email"), async () => {
  email = $("email").value.trim();
  const { message } = await api("POST", "/v1/signup", { email });
  heading("Look into your mail", `You typed ${email}. ${message}`);
  ask.hidden = true;
  give.hidden = false;
  $("code").value = "";
  $("code").focus();
});

onSubmit(give, $("code-say"), $("code"), async () => {
  const said = await api("POST", "/v1/signup/verify", { email, code: $("code").value });
  if (!said.api_key) return location.assign("/app"); // an old friend, who is signed in now
  give.hidden = true;
  heading(
    said.new_account ? "You are in" : "Welcome back",
    said.credit_usd > 0 ? `Your credit is $${said.credit_usd.toFixed(2)}.` : "This address had its free credit before, so your credit is $0.",
  );
  $("key").textContent = said.api_key;
  for (const spot of document.querySelectorAll("[data-key]")) spot.textContent = said.api_key;
  $("done").hidden = false;
  $("title").focus();
});

$("again").addEventListener("click", () => {
  give.hidden = true;
  ask.hidden = false;
  $("email").focus();
});

$("copy-key").addEventListener("click", (e) => copy(e.currentTarget, $("key").textContent));
