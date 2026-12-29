import type { Shown } from "../clients";
import type { Ctx } from "../env";
import { html, type Html } from "../html";
import type { ApiError } from "../http";
import { PRODUCT, numbers } from "../words";
import { page } from "./layout";
import { signInForms } from "./signin";

/** Where an app sends somebody to sign in: the address and the code, then one question with two buttons. */
const small = (c: Ctx, title: string, body: Html, status = 200): Response =>
  page(c, { title: `${title} | ${PRODUCT}`, own: true, bare: true, status, scripts: ["authorize.js"], body: html`<section class="top one"><div class="w">${body}</div></section>` });

export const signInFirst = (c: Ctx, app: Shown): Response =>
  small(c, "Sign in", html`<h1 id="title" tabindex="-1">Sign in to connect <span class="whole">${app.title}</span></h1>
<p class="sub" id="lede">New here? You get ${numbers(c.env).credit} of free credit. No card and no password.</p>
${signInForms(c, "Sign in")}`);

export const consent = (c: Ctx, app: Shown, email: string, balanceMicro: number, ticket: string): Response =>
  small(c, `Connect ${app.title}`, html`<div id="ask-them">
<h1>Connect <span class="whole">${app.title}?</span></h1>
<p class="sub">It may ask questions here, paid from your credit ($${(balanceMicro / 1e6).toFixed(2)} left). Nothing else.</p>
<p class="sub">${app.local ? (!app.title.endsWith(app.place) && html`It runs on <strong>${app.place}</strong>. `) : html`You go back to <strong>${app.place}</strong>. `}${app.claims && html`It calls itself “${app.claims}”, but we cannot check that. `}${app.local && "Press Allow only if you have just started this yourself."}</p>
<p class="act"><button type="button" class="btn" id="allow" data-ticket="${ticket}">Allow</button><button type="button" class="btn dark" id="no">No</button></p>
<p class="say" id="allow-say" role="alert"></p>
<p class="fine">You are signed in as <strong>${email}</strong>. <button type="button" class="link" id="other">Not you?</button><br>You can disconnect it at any time <a href="/app#apps-title">on your account page</a>.</p>
</div>
<div id="after" hidden>
<h1 id="after-title" tabindex="-1">Connected</h1>
<p class="sub" id="after-say">You can close this page now.</p>
<p class="act"><a class="btn" id="go-back" href="/app">Go back to ${app.local ? "your app" : app.place}</a></p>
</div>
<noscript><p class="sub">This page needs JavaScript. Or use <a href="/docs#with-key">a key</a>.</p></noscript>`);

/** The app asked for something that is not possible. `back` is an address that belongs to it, or nothing. */
export const cannot = (c: Ctx, e: ApiError, back: string | null): Response =>
  small(c, "That did not work", html`<h1>That did not work</h1>
<p class="sub">${e.message}</p>
<p class="act">${back ? html`<a class="btn dark" href="${back}">Go back to your app</a>` : html`<a class="btn dark" href="/docs#agents">How to connect an app</a>`}</p>`, e.status);
