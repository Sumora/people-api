import type { Ctx } from "../env";
import { html, type Html } from "../html";
import { DAYS } from "../kinds/signals";
import { NAMES, WORDS, numbers } from "../words";
import { pill } from "./layout";

/**
 * Pick a question, type a website, and the answer comes below. ask.js does the asking. `to` is where it asks: "/v1" with
 * the account of somebody signed in, "/try" without one.
 */
export function board(c: Ctx, o: { to: "/v1" | "/try"; help: Html }): Html {
  const n = numbers(c.env);
  const after = (price: string) => `${price[0]!.toUpperCase()}${price.slice(1)}, nothing if nothing is found.`;
  return html`<div class="board">
<form id="ask" data-to="${o.to}" novalidate>
<fieldset class="tabs"><legend class="sr">What do you want to know?</legend>${NAMES.map((k, i) => html`<label><input type="radio" name="kind" value="${k}" data-gives="${WORDS[k].gives}" data-after="${after(n.price[k])}"${i === 0 && html` checked`}><span>${WORDS[k].tab}</span></label>`)}</fieldset>
<label class="sr" for="website">The company's website</label>
${pill(html`<input id="website" name="website" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${o.to === "/try" ? "trysumora.com" : "acme.com"}" required aria-describedby="ask-say">`, "Find out")}
${o.to === "/v1" && html`<p class="fine" id="days-row" hidden><label for="days">How far to look back</label> <select id="days" name="days">${[1, 3, DAYS.usual, 14, DAYS.most].map((d) => html`<option value="${d}"${d === DAYS.usual && html` selected`}>${d === 1 ? "1 day" : `${d} days`}</option>`)}</select></p>`}
<p class="fine">${o.help}</p>
<p id="ask-say" class="say" role="alert"></p>
</form>
<div id="result" class="result" aria-live="polite"><p class="gives">${WORDS.who.gives}</p><p class="fine">${after(n.price.who)}</p></div>
</div>`;
}
