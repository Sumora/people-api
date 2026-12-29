import { DAY, RULES, type Ctx } from "../env";
import { hasGoogle } from "../google";
import { html } from "../html";
import { KINDS } from "../kinds";
import { NAMES, NETWORKS, WORDS, numbers } from "../words";
import { page } from "./layout";

const WHO = html`<p>Sumora Free API is made by Sumora, India. Write to <a href="mailto:support@trysumora.com">support@trysumora.com</a>, about anything on this page as well.</p>`;

export function terms(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Terms | Sumora Free API",
    description: "The rules for using Sumora Free API, in plain words.",
    here: "/terms",
    body: html`<section class="top"><div class="w"><h1>Terms</h1>
<p class="sub">Short and in plain words. By using Sumora Free API you agree to them. Last changed on 29 December 2026.</p></div></section>
<div class="w"><article class="prose read">
<h2>Who we are</h2>${WHO}
<h2>What you may use it for</h2>
<p>To find out who runs a company, what kind of company it is and what happened there, for business. You are responsible for what you do with an answer, and for keeping the law of your country and of theirs, also when you write to them.</p>
<h2>What you may not use it for</h2>
<ul>
<li>Harassing, threatening, stalking or exposing somebody.</li>
<li>Spam.</li>
<li>Anything about somebody's private life. This is for business only.</li>
<li>Decisions about credit, jobs, housing or insurance.</li>
<li>Building a data set of people out of the answers of this service.</li>
<li>Selling its answers on as a data service, or giving them away as one.</li>
<li>Getting around the limits, for example with several accounts.</li>
</ul>
<h2>Answers can be wrong</h2>
<p>A program reads public pages and draws a conclusion. Pages get old, people change jobs, names get mixed up. “Sure” means that nothing spoke against it, not that it is certain. Look at the source before you rely on an answer. We give no guarantee that an answer is right or that the service is always there, as far as the law allows that.</p>
<h2>Money</h2>
<p>Each person gets ${n.credit} of credit once, for one account. ${NAMES.map((k) => `${WORDS[k].api}: ${n.price[k]} ${WORDS[k].paid}`).join(". ")}. When your own search key paid for the search, an answer costs ${n.ownPrice}, from the Buyers API each company. Nothing found is free, on free credit up to ${n.misses} times a day and with your own search key up to ${n.ownMisses} times. With free credit you can ask for about ${n.freeNames} names a day at most. The free credit is a gift: it cannot be paid out, and we may change or end it.</p>
${n.packs.length > 0 && html`<p>You can buy more credit in packs. Each is paid once, there is no subscription. The seller is Dodo Payments, who takes the payment, adds the tax and sends the invoice. Credit is there as soon as Dodo tells us that you paid. It does not run out with time and it belongs to your account.</p>
<p>Changed your mind? Within 14 days of buying you get back the money for the credit you have not used. Write to us. If money goes back to you, the credit for it goes too. If you delete your account, the credit in it is lost, so ask for your money first.</p>`}
<h2>Your key and your account</h2>
<p>Keep your key to yourself. What is asked with it, or by an app that you connected, counts as asked by you. We can stop a key or an account that breaks these rules. You can delete your account at any time <a href="/app">on its page</a>.</p>
<h2>The code</h2>
<p>The source code has its own licence, MIT, and may be used for whatever that allows. These terms are about the answers that our server gives. If you run it yourself, they are not about you, but the law still is.</p>
<h2>Changes</h2>
<p>If we change these terms, the new ones stand here with their date, and <a href="${c.env.REPO_URL}">everybody can see on GitHub</a> what was changed.</p>
</article></div>`,
  });
}

export function privacy(c: Ctx): Response {
  const n = numbers(c.env);
  return page(c, {
    title: "Privacy | Sumora Free API",
    description: "What Sumora Free API reads, what it keeps and for how long, and how to be left out.",
    here: "/privacy",
    body: html`<section class="top"><div class="w"><h1>Privacy</h1>
<p class="sub">What we read, what we keep and for how long. Last changed on 29 December 2026.</p></div></section>
<div class="w"><article class="prose read">
<h2>Who we are</h2>${WHO}

<h2>If you are named in an answer</h2>
<p>Somebody asks who runs a company, or what happened there lately. A program then reads the company's own public pages, official company registers and the results of a web search. It hands out a name, a job and the page that says so, or a piece of company news that can name a person in a leading job. It does not look for private e-mail addresses, private phone numbers or anything else that is private, and we take such addresses and numbers out of the texts. ${NETWORKS}</p>
<p>We keep an answer for ${KINDS.who.keepFound / DAY} days, and one about news or buyers for ${(KINDS.signals.keepFound / DAY) * 24} hours, so that we do not have to look again. Then it is deleted. The text of the pages is given to a language model of another company to be read, and the website's name to a web search service.</p>
<p>For the question about buyers we also collect news of companies from official registers and from the web: which company, what happened, on which day, and the page that says so. We leave the names of people out of the texts, but the address of a page can contain one, for example that of an article about a new boss. “Leave me out” looks there too. We delete each row after ${RULES.keepEventDays} days. What we read on the website of the company that asks, we keep for ${RULES.keepSellerDays} days.</p>
<p>We do this because it is a normal interest of business to know whom to talk to at a company, and because it is about your public role there, not about your private life. In the law of the EU and the UK that is called a legitimate interest.</p>
<p class="told"><strong>You can say no.</strong></p>
<p><a href="/remove">Leave me out</a> takes three fields and works at once, wherever you live. People in the EU and the UK have a right to object, and this is it. You can also ask us what we have about you, have it corrected or deleted, or complain to your data protection authority.</p>

<h2>If you use the API</h2>
<table class="kept" role="table" aria-label="What we keep about you">
<thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">What we keep</th><th role="columnheader" scope="col">Why</th><th role="columnheader" scope="col">How long</th></tr></thead>
<tbody role="rowgroup">
<tr role="row"><td role="cell">Your e-mail address</td><td role="cell">To send you codes</td><td role="cell">Until you delete your account</td></tr>
<tr role="row"><td role="cell">A scrambled fingerprint of your address</td><td role="cell">So that the free credit is given once</td><td role="cell">Also after that, as long as there is free credit</td></tr>
<tr role="row"><td role="cell">Your keys, scrambled, with the last 4 letters</td><td role="cell">To know that it is you</td><td role="cell">Until you delete them</td></tr>
<tr role="row"><td role="cell">The apps you connected: name, website and time. Their access only scrambled.</td><td role="cell">To know that it is you, and to show them to you</td><td role="cell">Until you disconnect them, or ${RULES.appDays} days after the last use</td></tr>
<tr role="row"><td role="cell">Your questions: time, website, which question, found or not, price. Never the answer.</td><td role="cell">To show them to you</td><td role="cell">${RULES.keepLogDays} days</td></tr>
<tr role="row"><td role="cell">What your credit was spent on: time and amount only</td><td role="cell">To get your credit right</td><td role="cell">Until you delete your account</td></tr>
${n.packs.length > 0 && html`<tr role="row"><td role="cell">What you bought: pack, price, time and the number of the payment. Never your card.</td><td role="cell">To add the credit, and for refunds</td><td role="cell">Until you delete your account</td></tr>`}
<tr role="row"><td role="cell">An answer you asked for with an Idempotency-Key</td><td role="cell">To give it to you again</td><td role="cell">24 hours</td></tr>
<tr role="row"><td role="cell">A sign-in cookie${hasGoogle(c.env) ? "" : ", only this one"}</td><td role="cell">To keep you signed in</td><td role="cell">${RULES.sessionDays} days</td></tr>
${hasGoogle(c.env) && html`<tr role="row"><td role="cell">A second cookie while you sign in with Google</td><td role="cell">So that nobody else can finish it for you</td><td role="cell">${RULES.allowMinutes} minutes at most</td></tr>`}
<tr role="row"><td role="cell">Your network address, scrambled anew each day</td><td role="cell">To stop people who make many accounts, and to count the questions asked without one</td><td role="cell">About a day</td></tr>
</tbody></table>
<p>What is too old is deleted every hour. Our database has a backup, so that an accident does not lose everything: what was deleted is still in there for up to 30 days, and then gone from there too.</p>
<p>If you bring your own search key, we pass it on for that one question. We neither store it nor write it into a log. There are no advertising and no counting scripts on these pages.</p>

<h2>If you asked to be left out</h2>
<p>We keep a scrambled fingerprint of website and name, for as long as the service runs, because without it we could not leave you out. Your message itself comes to us as a mail. On a day with very many of them it waits in our database until the next day, goes to us together with the others, and is deleted there.</p>

<h2>Who else sees something</h2>
<p>Cloudflare runs our servers. Resend sends our mails.${hasGoogle(c.env) && " If you press “Continue with Google”, Google learns that you sign in here and tells us your e-mail address. We use nothing else of what it says."} An app that you connect gets the answers to what it asks, never your e-mail address.${n.packs.length > 0 && html` Dodo Payments sells the credit packs: it gets your e-mail address from us and your payment details from you, and it keeps invoices as long as the law wants, also after you delete your account here.`} A web search service and a language model get the question about the company, but never who asked it. These companies also work outside your country. We sell nothing to anybody.</p>
</article></div>`,
  });
}
