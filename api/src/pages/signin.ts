import type { Ctx } from "../env";
import { hasGoogle } from "../google";
import { html, type Html } from "../html";
import { pill } from "./layout";

/** Google asks for its own sign in its own colours. */
const G = html`<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

/** The two steps of signing in, for /start and /authorize: the address, then the six digits. signin.js does the work and needs #title and #lede above. */
export const signInForms = (c: Ctx, last: string): Html => html`
<noscript><p class="sub">This page needs JavaScript. You can also sign up from a terminal, <a href="/docs#key">as the docs show</a>.</p></noscript>

<form id="ask-code" novalidate>
<label class="sr" for="email">Your e-mail address</label>
${pill(html`<input id="email" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com" required aria-describedby="email-say email-help">`, "Send me a code")}
<p id="email-say" class="say" role="alert"></p>
${hasGoogle(c.env) && html`<p class="act or"><button type="button" class="btn white" id="google">${G}Continue with Google</button></p>`}
<p class="fine" id="email-help">Have an account? This signs you in too.<br>By going on you agree to the <a href="/terms">terms</a>: business use only, no spam, one account per person. See also <a href="/privacy">privacy</a>.</p>
</form>

<form id="give-code" novalidate hidden>
<label class="sr" for="code">The six digits from the mail</label>
${pill(html`<input id="code" class="digits" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="000000" required aria-describedby="code-say code-help">`, last)}
<p id="code-say" class="say" role="alert"></p>
<p class="fine" id="code-help">Nothing came? Look into the spam folder, or <button type="button" class="link" id="again">send it again</button>.</p>
</form>`;
