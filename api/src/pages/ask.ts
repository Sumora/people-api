import type { Ctx } from "../env";
import { html, type Html } from "../html";
import { DAYS } from "../kinds/signals";
import { NAMES, WORDS, numbers } from "../words";
import { ARROW, field } from "./layout";

/**
 * The board that answers: pick a question, type a website, and the answer falls into place. ask.js does the asking.
 * `to` is where it asks: "/v1" with the account of somebody signed in, "/try" without one.
 */
export function board(c: Ctx, o: { to: "/v1" | "/try"; grid: string; lines: Html; help: Html }): Html {
  const n = numbers(c.env);
  return html`<div class="case ask">
<form id="ask" data-to="${o.to}" novalidate>
<div class="rail">
<fieldset class="kinds"><legend class="sr">What do you want to know?</legend>${NAMES.map((k, i) => html`<label><input type="radio" name="kind" value="${k}" data-api="${WORDS[k].api}" data-asks="${WORDS[k].asks}" data-gives="${WORDS[k].gives}" data-price="${n.price[k]}"${i === 0 && html` checked`}><span>${WORDS[k].short}</span></label>`)}</fieldset>
${o.to === "/v1" && html`<p class="days" id="days-row" hidden><label for="days">How far to look back</label><select id="days" name="days">${[1, 3, DAYS.usual, 14, DAYS.most].map((d) => html`<option value="${d}"${d === DAYS.usual && html` selected`}>${d === 1 ? "1 day" : `${d} days`}</option>`)}</select></p>`}
<p class="help">${o.help}</p>
</div>
<label class="sr" for="website">The company's website</label>
<div class="line">${field("f-site", html`<input id="website" name="website" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="trysumora.com" required aria-describedby="ask-say">`)}<button class="go" type="submit">Find out ${ARROW}</button></div>
<p id="ask-say" class="say" role="alert"></p>
</form>
<div class="wall ${o.grid}" id="ask-wall"><div class="plain">${o.lines}</div></div>
<div id="result" class="result" aria-live="polite" hidden></div>
</div>`;
}
