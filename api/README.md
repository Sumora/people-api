# Sumora Free API: the hosted part

The service around the [finder](../finder): accounts, keys, free credit, credit packs to buy, limits, an MCP server that people sign in to with a key or with OAuth, and a few web pages. It is one Cloudflare Worker with a D1 database. One key, four questions about a company: `/v1/who` (People API), `/v1/company` (Company API), `/v1/signals` (Signals API) and `/v1/buyers` (Buyers API). The finder itself is Python and runs beside it in a container.

You only want answers for yourself? Then you do not need this folder. Use [the finder](../finder) alone, on your own computer.

## Run it on your computer

You need Node 22 or newer. You need no Cloudflare account, no Docker and no keys.

```sh
npm install
cp .dev.vars.example .dev.vars
npm run migrate          # makes a local database
npm run finder           # in a second terminal: a stand-in for the finder, with a made-up company
npm run dodo             # in a third one, only to try buying: a stand-in for Dodo Payments
npm run dev              # http://localhost:8787
```

Sign up at <http://localhost:8787/start>. No mail is sent: the code stands in the terminal of `npm run dev`.

The stand-in has websites with a meaning: `nobody-x.com` has no answer, `trouble-x.com` breaks, `slow-x.com` takes 3 seconds, `search-x.com` needs a web search, `busy-x.com` is too much at once, `own-x.com` is answered without a search. The search key `bad` is refused. To use the real finder, start it on port 8080 with `INTERNAL_SECRET` set to the `FINDER_SECRET` from `.dev.vars`.

```sh
npm test                 # runs inside the real Workers runtime, with a real D1
npm run check            # types
```

To put it online, see [DEPLOY.md](DEPLOY.md).

## Where is what

| File | What it does |
| - | - |
| `src/index.ts` | Every address, and the headers of every answer |
| `src/ask.ts` | The one way of every question from start to end: price, kept copies, who pays for the search, finder, Idempotency-Key |
| `src/kinds/` | What makes the four questions different: fields, price, how long a copy is kept, what a good answer looks like |
| `src/tidy.ts` | Cuts what the finder says to size: text, links, dates |
| `src/contacts.ts` | Takes e-mail addresses and telephone numbers out of free text, and knows a general mailbox |
| `src/words.ts` | What all pages say about the four questions, with prices from the vars, and the examples |
| `src/money.ts` | Credit, the daily pool and the pot for the model. Every change is one transaction |
| `src/shop.ts` | Credit packs: the checkout, and the signed messages about payments and refunds |
| `src/accounts.ts` | Codes, keys, sessions, deleting an account |
| `src/leftout.ts` | "Leave me out": folding of names, blocking |
| `src/finder.ts` | The container, and what went wrong when it does not answer |
| `src/limits.ts`, `src/http.ts` | Counters, body size, network addresses, errors |
| `src/mcp.ts` | The MCP server, with and without a handshake |
| `src/oauth.ts` | Signing in to it without a key: the page that asks, codes, tokens, connected apps |
| `src/clients.ts` | Which app wants to sign in: registration, files about apps, addresses to go back to, what we may call it |
| `src/google.ts` | "Continue with Google", only when it is set up |
| `src/openapi.ts` | The description. A test holds real answers against it |
| `src/pages/`, `public/static/` | The web pages. No framework, no build step, nothing from other servers |

## Rules of this code

Please keep these when you send a pull request. There is a test for each.

- **Money never goes below zero.** Take the price first, ask then, settle last. The balance is always the sum of the ledger.
- **Nothing found and errors are free.** But whatever cost us something and is not charged is a miss, also for somebody who is left out. One account may have `FREE_MISSES_PER_DAY` of them a day at the cost of the pool that all share, and `OWN_KEY_MISSES_PER_DAY` with an own search key or an empty pool.
- **Somebody always pays.** Each question takes its worst case out of a purse with an end before it is asked, and is settled after: bought credit, the pool (one account at most `ACCOUNT_POOL_USD_PER_DAY` of it), or the pot for our model (`MODEL_USD_PER_DAY`).
- **A dear question empties nothing faster.** One that may cost us more than `usualWorstMicro` counts as several wherever questions are counted (free misses, tries without an account), and all of them together get only half of each daily pot (`dearShare`). The dollar limits of an account and of the pots are the same for it.
- **The low price for an own search key is for a key that was used.** An answer without a search costs the usual price.
- **A fact without a page that says so is no fact.** It is dropped, whatever the finder thinks of it.
- **No price is written by hand.** Pages, `openapi.json`, `llms.txt`, `SKILL.md` and the MCP server take it from the vars.
- **Only a signed message from Dodo adds bought credit**, once, for the checkout we opened. The page a buyer comes back to adds nothing.
- **A buyer never costs more than they paid.** Each purchase brings its own money for searches (`PAID_SEARCH_SHARE`, or the pack's `search_share`). When that is used up, the account shares the free pool again.
- **No secrets in the log**: no address, no key, no name. A caller's search key is never stored.
- **The question log has no answers**, only the website and which question it was.
- **Somebody who is left out stays out**, with accents, titles, middle names, in another order or as one word (`/team/annlee`), and also in side remarks. One word alone is not taken as a name, and neither are the words of the company's own name: that would take out everything.
- **No contacts of persons.** Addresses and numbers are taken out of free text, and a company's e-mail address has to be a general one.
- **An app can only ask.** Its token works at `/mcp` and nowhere else. Keys, buying and the account need our own page.
- **An app's name proves nothing.** We show the address that people go back to, and only quote what the app calls itself.
- **Nobody is sent to an address the app did not name before**, letter for letter, and not to a strange one without pressing something.
- **A code works once and an old refresh token ends the app**: then two have it.
- **All text from outside is escaped.** `html` in `src/html.ts` does that by itself.
- **The Worker never opens an address a caller sends**, with one exception: the file in which an app says who it is (`src/clients.ts`). It has to stand at a public domain name, is at most 5 KB, and we follow it nowhere else. For the same reason `searxng` is not on the list of search services: its "key" is an address, and the finder would open it.

## Add a question

Write a new file in `src/kinds/` like the four that are there, add it to `src/kinds/index.ts`, `src/words.ts`, `src/index.ts` and `src/openapi.ts`, and give it a price in `wrangler.jsonc`. Money, limits, copies and errors come by themselves. Has each thing in the answer a price of its own, as with buyers? Then say `most` and `count`: the price of the most is held, and only what is there is charged.

MIT licence. Work of others: [THIRD-PARTY.md](THIRD-PARTY.md).
