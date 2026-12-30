# Put it online

You need a Cloudflare account with the Workers Paid plan (containers need it), a [Resend](https://resend.com) account with a verified mail domain, for selling credit a [Dodo Payments](https://dodopayments.com) account, and Docker on the computer you deploy from, because `wrangler deploy` builds the finder's image there. Without Docker you can use an image that is already in a registry, see below.

## 1. Your own config

```sh
npm ci
npx wrangler login
cp wrangler.jsonc wrangler.prod.jsonc      # git-ignored: your ids stay with you
npx wrangler d1 create sumora-free-api     # prints the database_id
```

In `wrangler.prod.jsonc` change:

| What | To |
| - | - |
| `database_id` | the id that was just printed |
| `API_ON` | `"off"` for now |
| `MAIL_FROM` | `"Sumora Free API <hello@your-domain>"`, a domain verified at Resend |
| `REMOVE_MAIL` | where "leave me out" requests go. Somebody has to read it |
| `POOL_USD_PER_DAY` | what all free questions together may cost in a day |
| `ACCOUNT_POOL_USD_PER_DAY` | what one account may take of that in a day: 0.30 is about 100 names |
| `MODEL_USD_PER_DAY` | what your language model may cost in a day for questions with an own search key, and while the pool is empty |
| `FREE_MISSES_PER_DAY` | how many questions of one account may find nothing in a day at the cost of that pool |
| `OWN_KEY_MISSES_PER_DAY` | the same with an own search key, and while the pool is empty |
| `TRIES_PER_DAY`, `TRY_USD_PER_DAY` | the box on the front page asks without an account: so many a day from one network, and what all of these may take out of the pool. `"0"` closes it |
| `TRY_ORIGINS`, `HOME_URL` | other websites that may show such a box, and where the front page sends people instead of showing itself. Both may stay empty |
| `NEW_ACCOUNTS_PER_DAY` | each one may cost you up to the free credit |
| `CODE_MAILS_PER_DAY` | all sign-up codes together, so that nobody uses up your mail quota. The last third is kept for people who have an account |
| `REPO_URL` | the link to the source code on the pages |

And add these lines, so that the API answers at your address only:

```jsonc
"routes": [{ "pattern": "freeapi.your-domain.com", "custom_domain": true }],
"workers_dev": false,
"preview_urls": false,
```

The Worker is called `sumora-free-api`. Change `name` if you like another one, before the first deploy: the secrets and the container belong to that name.

**The finder's image.** `image` is either a Dockerfile, which needs Docker on this computer, or the address of an image in Cloudflare's registry. To build it on another machine:

```sh
docker build --platform linux/amd64 -t sumora-free-api-finder:1 ../finder
npx wrangler containers push sumora-free-api-finder:1        # prints the address
```

```jsonc
"image": "registry.cloudflare.com/YOUR_ACCOUNT_ID/sumora-free-api-finder:1",
```

Take a new tag for each new image. With an address, `wrangler deploy` needs no Docker.

The other vars: `PRICE_WHO_MICRO`, `PRICE_COMPANY_MICRO`, `PRICE_SIGNALS_MICRO`, `PRICE_BUYERS_MICRO` (for each company that is named), `OWN_KEY_PRICE_MICRO` and `CREDIT_MICRO` are in millionths of a dollar. `SEARCH_PROVIDERS` lists whose keys callers may bring; do not add `searxng` on a public server. A number with a typing mistake, or one that is missing, stops the API; it does not make it free. Only `PRICE_BUYERS_MICRO` may be missing: it is 5000 then.

**The pool of events for buyers.** `/v1/buyers` chooses from events that were collected and checked before anybody asked. The cron that runs every five minutes does one small piece of that work: it asks an official register, makes one search, or checks eight stories. A question itself then takes no search at all, or a few for a rare trade.

| Var | What it is |
| - | - |
| `EVENT_SEARCHES_PER_DAY` | web searches for the pool in a day, for all together. `"200"` is a good start, more when people use it. `"0"`: only the registers fill it. One check may take 24, so `"1"` to `"23"` count as 24. Without this var nothing is collected, and `/v1/buyers` names nobody |
| `EVENT_MODEL_USD_PER_DAY` | what the model may cost for it in a day. `"1.00"` if you say nothing. One piece of work may take 3 cents, so with less than that nothing is collected |

Both are spread evenly over the day, and are not taken from the pool of free searches. The finder's container needs a search of its own for this (`FINDER_ENV_...`, below); without one only the registers work. They are free and need no key: the FDA, ClinicalTrials.gov, NIH RePORTER, USAspending, TED of the European Union and the British Find a Tender. The register of the American SEC wants an address in every question at which it can reach you: set `FINDER_ENV_SEC_CONTACT` to one, or leave it out and the SEC is not asked. After two weeks the pool is full.

What it does:

```sh
npx wrangler d1 execute DB --remote -c wrangler.prod.jsonc --command "SELECT state, COUNT(*) FROM events GROUP BY state"
npx wrangler d1 execute DB --remote -c wrangler.prod.jsonc --command "SELECT no, COUNT(*) FROM events WHERE state = 'out' GROUP BY no ORDER BY 2 DESC LIMIT 20"
```

**A company that does not want to be named to sellers** is taken out for good, from the pool and from the copies of answers, with one line:

```sh
npx wrangler d1 execute DB --remote -c wrangler.prod.jsonc --command "INSERT INTO never_named (website) VALUES ('their-website.com')"
```

## 2. Database and first deploy

```sh
npx wrangler d1 migrations apply DB --remote -c wrangler.prod.jsonc
npx wrangler deploy -c wrangler.prod.jsonc
```

## 3. Secrets

```sh
openssl rand -hex 32 | npx wrangler secret put HASH_SALT -c wrangler.prod.jsonc
openssl rand -hex 32 | npx wrangler secret put FINDER_SECRET -c wrangler.prod.jsonc
npx wrangler secret put RESEND_API_KEY -c wrangler.prod.jsonc
```

**`HASH_SALT` must never change, and you need a safe copy of it.** With another salt everybody who asked to be left out would be named again, and everybody could have the free credit a second time. So make it once, put it into your password store, and then set it from there.

Secrets for the finder begin with `FINDER_ENV_`. The Worker hands them to the container without that beginning. It needs a model and, for the free searches, one web search:

```sh
npx wrangler secret put FINDER_ENV_GEMINI_API_KEY -c wrangler.prod.jsonc
# With two search keys: FINDER_ENV_PEOPLE_FINDER_SEARCH names the first, FINDER_ENV_PEOPLE_FINDER_SPARE the one that takes over for bought credit.
npx wrangler secret put FINDER_ENV_LINKUP_API_KEY -c wrangler.prod.jsonc   # or another one, see ../finder
```

`HOST` and `INTERNAL_SECRET` are set by the Worker. Do not set `FINDER_URL` online: it is for local work and for a finder that runs somewhere else.

A container that is already running keeps its old secrets until it sleeps (10 minutes without a question) or until the next deploy.

Two vars make questions faster. `"FINDER_NEAR": "enam"` (or `wnam`, `weur`, ...) keeps the objects that look after the containers in the region where the containers run; without it they stay for ever where the first question came from. `"FINDER_AWAKE": "1"` keeps the first container awake, so that nobody waits for its start; it costs the memory and disk of one container around the clock, and new secrets then need a deploy.

## 4. Sell credit (optional)

Without this step nothing is for sale and the pages do not speak of buying.

1. At [Dodo Payments](https://dodopayments.com) make one product for each pack in `PACKS`: one-time, the same price in USD, tax **not** included. Put the ids (`pdt_...`) into `PACKS`. A pack whose product still says `REPLACE` is not shown.
2. Developer, Webhooks, Add endpoint: `https://freeapi.your-domain.com/hooks/dodo` with the events `payment.succeeded`, `refund.succeeded` and `dispute.opened`.
3. Set both secrets. The shop stays closed until both are there:

```sh
npx wrangler secret put DODO_API_KEY -c wrangler.prod.jsonc
npx wrangler secret put DODO_WEBHOOK_KEY -c wrangler.prod.jsonc     # the signing secret of the endpoint, whsec_...
```

Do all of it in Dodo's test mode first (`DODO_URL` is `https://test.dodopayments.com`, with a test key), buy a pack with a test card, and refund it. Then set `DODO_URL` to `https://live.dodopayments.com` with live products, a live key and the live endpoint's secret.

What to know about the numbers:

- `credit_usd` may be higher than `usd`: that is the bonus of the bigger packs.
- `PAID_SEARCH_SHARE` is your safety: with 0.85, a $10 purchase can never cost you more than $8.50 in searches and model. A pack with a bonus can have its own `search_share`, because its credit buys more searches. If buyers use that up before their credit, the log says so. Then a price is too low for what a search costs you.
- A refund in the Dodo dashboard takes the credit back by itself, a partial refund the same part of it. When the refund is told in other money than the payment, nothing is taken and the log has a line that begins with `BY HAND`. A dispute takes back what is left, and the account cannot buy again. If you win the dispute, give it again by hand and set the account free, see below.

## 5. Continue with Google (optional)

People can always sign in with a code by mail. With this step they also get a button for Google.

1. In the [Google Cloud console](https://console.cloud.google.com/auth/overview) set up the consent screen: audience "External", your domain, `https://freeapi.your-domain.com/privacy` and `/terms`. Scopes: only `openid` and `email`. Publish it, otherwise only test users get in.
2. Clients, Create client, "Web application". Authorized redirect URI, exactly: `https://freeapi.your-domain.com/signin/google/callback`. No JavaScript origins.
3. Set both. The button is not there until both are:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID -c wrangler.prod.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.prod.jsonc
```

Only addresses whose mailbox Google runs get in this way (Gmail and Google Workspace). All others are asked to use the code.

## 6. Switch on and look

Set `API_ON` to `"on"`, deploy again, then:

```sh
API=https://freeapi.your-domain.com
curl -s $API/openapi.json | head -c 100
curl -s $API/v1/signup -d '{"email": "you@your-domain.com"}'
curl -s $API/v1/signup/verify -d '{"email": "you@your-domain.com", "code": "THE CODE"}'
for q in who company signals buyers; do curl -s "$API/v1/$q?website=a-company-you-know.com" -H "Authorization: Bearer THE KEY"; echo; done
npx wrangler tail -c wrangler.prod.jsonc
```

Then sign in to the MCP server like your users do: `claude mcp add --transport http sumora $API/mcp`, then `claude mcp login sumora`. It is at home at the address people type: tokens belong to `https://freeapi.your-domain.com/mcp`, so after a move to another domain everybody signs in again. No firewall rule or bot check may stand before `/mcp`, `/token`, `/register` and `/.well-known/`, because programs call them.

The first question after a pause is slower, because the container has to wake up. Send one "leave me out" too, and see that the mail arrives.

## Later

```sh
RUN="npx wrangler d1 execute DB --remote -c wrangler.prod.jsonc --command"

# What did the free searches cost, day by day?
# And our model, for questions with an own search key or with an empty pool?
$RUN "SELECT day, used_micro / 1e6 AS usd, model_micro / 1e6 AS model_usd FROM pool ORDER BY day DESC LIMIT 14"

# Undo a "leave me out" that was a trick. The number stands in the mail.
$RUN "DELETE FROM left_out WHERE removal_id = 'NUMBER'"
$RUN "DELETE FROM answers WHERE website = 'acme.com'"

# Give an account credit by hand, here 5 dollars. Run both lines together.
$RUN "INSERT INTO ledger SELECT 'gift_' || hex(randomblob(8)), id, 'credit', 'settled', 5000000, unixepoch() * 1000 FROM accounts WHERE email_norm = 'ann@example.com'; UPDATE accounts SET balance_micro = balance_micro + 5000000 WHERE email_norm = 'ann@example.com'"

# A dispute is won or settled: this account may buy again.
$RUN "UPDATE purchases SET disputed = 0 WHERE payment_id = 'pay_...'"

# What was sold?
$RUN "SELECT state, COUNT(*) AS n, SUM(price_micro) / 1e6 AS usd FROM purchases GROUP BY state"

# Does the money add up? This has to be empty.
$RUN "SELECT id FROM accounts a WHERE balance_micro <> COALESCE((SELECT SUM(delta_micro) FROM ledger WHERE account_id = a.id), 0)"
```

- **Stop everything:** `API_ON` to `"off"` and deploy. "Leave me out", signing in to an account that exists, deleting it, and messages about payments keep working.
- **Go back:** `npx wrangler rollback -c wrangler.prod.jsonc`. The database does not go back with it: a version from before `0002_limits.sql` cannot send codes any more. A version from before `0003_apps.sql` does not know connected apps: if somebody deletes their account there, their app stays in the database and its tokens work again after the next deploy. So end all apps right after going back, everybody signs in again later: `$RUN "DELETE FROM apps; DELETE FROM app_tokens; DELETE FROM app_codes"`. A version from before `0004_events.sql` does not know buyers: the account page of everybody who asked for some breaks with a 500, and "Leave me out" does not reach the pool any more. So delete both right after going back: `$RUN "DELETE FROM questions WHERE kind = 'buyers'; DELETE FROM events; DELETE FROM sellers"`. The credit stays right, and the pool fills again after the next deploy.
- **New list of throw-away mail domains:** `npm run throwaway`, look at the change, deploy.
- **Cron:** every 5 minutes stuck reservations are given back; every hour old answers, logs, codes, sessions and apps that nobody used for 60 days are deleted. "Leave me out" sends 30 mails a day at most. What is above that comes as one list after midnight UTC.
- **A new version with a new file in `migrations/`:** apply the migrations first, then deploy at once.
