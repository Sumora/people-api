import type { Ctx } from "../env";
import { html } from "../html";
import { ApiError, readText, refuseOtherSites } from "../http";
import { leaveOut } from "../leftout";
import { ARROW, line, page, way } from "./layout";

type Typed = Record<string, string>;

const RIBBON = way("remove", [[64, -5, 150, 0.1, 0, 70, -3], [88, 4, 170, 0.3, 40, 102, 2], [98, 18, 190, 0.9, 60, 116, 10], [80, 30, 180, 1.4, 0, 118, 26], [76, 46, 170, 2, 0, 118, 44], [94, 60, 180, 2.5, 0, 118, 60], [100, 78, 190, 3, 0, 114, 80], [80, 102, 220, 3, 0, 112, 102]]);

/** A plain form that also works without scripts: this page is a right, not a feature. */
function form(c: Ctx, typed: Typed, trouble: string | null, status = 200): Response {
  const v = (name: string) => typed[name] ?? "";
  return page(c, {
    title: "Leave me out | Sumora Free API",
    description: "You work at a company and do not want to be named by Sumora Free API? Fill in three fields and you are out at once.",
    here: "/remove",
    status,
    own: status !== 200,
    body: html`
<section class="quiet">${RIBBON}<div class="w">
<h1>Leave me out</h1>
<p class="lead">You do not want to be named here? Fill this in and it works at once. You need no account, no proof and no reason.</p>
${trouble && html`<p class="say" role="alert">${trouble}</p>`}
<form class="plain" method="post" action="/remove">
<label for="website">Website of the company</label>
${line(html`<input id="website" name="website" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="acme.com" required maxlength="500" value="${v("website")}">`)}
<label for="name">Your name, first and last</label>
${line(html`<input id="name" name="name" type="text" autocomplete="name" required maxlength="200" value="${v("name")}">`)}
<label for="email">Your e-mail address, in case we have a question</label>
${line(html`<input id="email" name="email" type="email" autocomplete="email" required maxlength="254" value="${v("email")}">`)}
<label for="note">Anything we should know? <span>(you can leave this empty)</span></label>
${line(html`<textarea id="note" name="note" rows="3" maxlength="1000">${v("note")}</textarea>`)}
<p class="act"><button class="btn l" type="submit">Leave me out ${ARROW}</button></p>
</form>
<h2>What happens</h2>
<ul>
<li>From this moment our answers for this website no longer name you, whether somebody asks for people, facts or news. Copies we kept are deleted.</li>
<li>We do not keep your name for this, only a scrambled fingerprint of it that we can compare with.</li>
<li>Your message comes to us by mail. A person reads it, to see that nobody plays tricks.</li>
<li>We need a first and a last name. If you have only one, or the company has your name, write to <a href="mailto:support@trysumora.com">support@trysumora.com</a> and we do it by hand.</li>
<li>If your name is on several websites, fill this in once for each.</li>
<li>The page we read is not ours. To be gone from there as well, write to its owner.</li>
</ul>
</div></section>`,
  });
}

export const remove = (c: Ctx): Response => form(c, {}, null);

export async function removeSent(c: Ctx): Promise<Response> {
  refuseOtherSites(c);
  const typed: Typed = Object.fromEntries(new URLSearchParams(await readText(c.req)));
  try {
    const { website } = await leaveOut(c, typed);
    return page(c, {
      title: "You are left out | Sumora Free API",
      own: true,
      body: html`<section class="quiet done">${RIBBON}<div class="w"><h1>Done, you are left out</h1><p class="lead">From now on our answers for ${website} do not name you.</p><p>If you see your name there anyway, write to <a href="mailto:support@trysumora.com">support@trysumora.com</a>. We take it out by hand.</p></div></section>`,
    });
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    for (const [name, value] of Object.entries(e.headers)) c.headers.set(name, value);
    return form(c, typed, e.message, e.status);
  }
}
