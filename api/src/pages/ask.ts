import type { Ctx } from "../env";
import { html, type Html } from "../html";
import { BUYER_DAYS } from "../kinds/buyers";
import { DAYS } from "../kinds/signals";
import { KINDS, type KindName } from "../kinds";
import { NAMES, WORDS, numbers } from "../words";
import { pill } from "./layout";

/**
 * Pick a question, type a website, and the answer comes below. ask.js does the asking. `to` is where it asks: "/v1" with
 * the account of somebody signed in, "/try" without one.
 */
export function board(c: Ctx, o: { to: "/v1" | "/try"; help: Html }): Html {
  const n = numbers(c.env);
  const after = (k: KindName) => `${n.price[k][0]!.toUpperCase()}${n.price[k].slice(1)}${KINDS[k].most ? ` ${WORDS[k].paid}` : ""}, nothing if nothing is found.`;
  const days: Partial<Record<KindName, number>> = { signals: DAYS.usual, buyers: BUYER_DAYS.usual };
  const gives = (k: KindName) => (k === "buyers" ? `Type your own website. ${WORDS[k].brief}` : WORDS[k].gives);
  // Without an account three are enough to choose from. The fourth is in the API, the tools and on the account page.
  const names = o.to === "/try" ? NAMES.filter((k) => k !== "signals") : NAMES;
  return html`<div class="board">
<form id="ask" data-to="${o.to}" novalidate>
<fieldset class="tabs"><legend class="sr">What do you want to know?</legend>${names.map((k, i) => html`<label><input type="radio" name="kind" value="${k}" data-gives="${gives(k)}" data-after="${after(k)}"${days[k] && html` data-days="${days[k]}"`}${k === "buyers" && html` data-own="1"`}${i === 0 && html` checked`}><span>${WORDS[k].tab}</span></label>`)}</fieldset>
<label class="sr" for="website">The company's website</label>
${pill(html`<input id="website" name="website" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${o.to === "/try" ? "trysumora.com" : "acme.com"}" required aria-describedby="ask-say">`, "Find out")}
${o.to === "/v1" && html`<p class="fine" id="days-row" hidden><label for="days">How far to look back</label> <select id="days" name="days">${[1, 3, DAYS.usual, 14, DAYS.most].map((d) => html`<option value="${d}"${d === DAYS.usual && html` selected`}>${d === 1 ? "1 day" : `${d} days`}</option>`)}</select></p>`}
<p class="fine">${o.help}</p>
<p id="ask-say" class="say" role="alert"></p>
</form>
<div id="result" class="result" aria-live="polite"><p class="gives">${gives("who")}</p><p class="fine">${after("who")}</p></div>
</div>`;
}
