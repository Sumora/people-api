import { RULES, type Env } from "./env";
import { FACT_NAMES, SIZES, type FactName } from "./kinds/company";
import { BUYER_DAYS, MOST_BUYERS, REASON_KINDS } from "./kinds/buyers";
import { DAYS, MOST_SIGNALS, SIGNAL_KINDS } from "./kinds/signals";
import type { KindName } from "./kinds";
import { NAMES, PRODUCT, READ_FIRST, WORDS, example, numbers } from "./words";

/** The description of every address under /v1. A test calls the API and holds its answers against this. */
const text = (description: string, example?: string) => ({ type: "string", description, ...(example && { example }) });
const maybe = (description: string) => ({ type: ["string", "null"], description });
const money = (description: string) => ({ type: "number", minimum: 0, description });
const object = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
});
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const body = (schema: unknown) => ({ required: true, content: { "application/json": { schema } } });
const answer = (description: string, schema: unknown) => ({ description, content: { "application/json": { schema } } });

const WHAT: Record<string, string> = {
  400: "The question does not make sense: bad_request, not_a_website or search_key_refused",
  401: "No key, or a wrong one: no_key or bad_key",
  402: "credit_used_up: no money is left for this question",
  403: "origin: sent from the page of another website. disputed: this account cannot buy now",
  404: "not_found",
  409: "still_running (Idempotency-Key) or too_many_keys",
  413: "too_big: more than 10 KB",
  422: "other_question: this Idempotency-Key was used for another question",
  429: "slow_down, free_misses_used_up or free_share_used_up: see Retry-After",
  500: "our_mistake",
  503: "try_again, free_pool_empty, shop_closed or closed",
};
const errors = (...codes: number[]) => Object.fromEntries([...codes, 500, 503].map((n) => [n, answer(WHAT[n]!, ref("Error"))]));

const searchHeaders = [
  { name: "X-Search-Provider", in: "header", schema: { type: "string" }, description: "Bring your own web search: the name of the service (see /docs). An answer costs less when it was used." },
  { name: "X-Search-Key", in: "header", schema: { type: "string" }, description: "Your key there. Used for this one question, never stored, never logged." },
];
const askHeaders = [
  ...searchHeaders,
  { name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 200 }, description: "The same key gives the same answer for 24 hours and is charged once." },
];
const fresh = { name: "fresh", in: "query", schema: { type: "string", enum: ["0", "1"] }, description: "1 = look again, do not take a kept answer." };
const askErrors = errors(400, 401, 402, 403, 409, 413, 422, 429);
const session = [{ key: [] }, { otherKey: [] }];

// What each question takes besides the website. `query` where a GET says it in other words than a body.
const country = { type: "string", pattern: "^[A-Za-z]{2}$", description: "Two letters, if you know it." };
const TAKES: Record<KindName, Record<string, object>> = {
  who: { company: { type: "string", maxLength: 200, description: "The company's name, if you know it." }, country },
  company: { country },
  signals: { days: { type: "integer", minimum: DAYS.least, maximum: DAYS.most, default: DAYS.usual, description: "How many days to look back." } },
  buyers: { days: { type: "integer", minimum: BUYER_DAYS.least, maximum: BUYER_DAYS.most, default: BUYER_DAYS.usual, description: "How many days to look back." } },
};
const TITLE: Record<KindName, string> = { who: "Person", company: "Company", signals: "Signals", buyers: "Buyers" };

function question(env: Env, kind: KindName) {
  const w = WORDS[kind];
  const description = `${w.gives} Costs ${numbers(env).price[kind]} ${w.paid}. Nothing found is an answer too, and free.`;
  const said = { description: "The answer.", content: { "application/json": { schema: ref(`${TITLE[kind]}Answer`), example: example(env, kind) } } };
  const more = Object.entries(TAKES[kind]);
  return {
    get: {
      operationId: `find${TITLE[kind]}`,
      summary: w.asks,
      description,
      tags: [w.api],
      parameters: [
        { name: "website", in: "query", required: true, schema: { type: "string" }, example: "acme.com" },
        ...more.map(([name, schema]) => ({ name, in: "query", schema })),
        fresh,
        ...askHeaders,
      ],
      responses: { 200: said, ...askErrors },
    },
    post: {
      operationId: `find${TITLE[kind]}Post`,
      summary: `${w.asks} With a JSON body.`,
      description,
      tags: [w.api],
      parameters: [fresh, ...askHeaders],
      requestBody: body(
        object(
          { website: text(`${w.whose[0]!.toUpperCase()}${w.whose.slice(1)}.`, "acme.com"), ...TAKES[kind], fresh: { type: "boolean", description: "true = look again, do not take a kept answer." } },
          [...more.map(([name]) => name), "fresh"],
        ),
      ),
      responses: { 200: said, ...askErrors },
    },
  };
}

/** The same for every question. `own` comes in between, as in the real answers. */
const answerOf = (paid: string, kept: string, own: Record<string, unknown>) =>
  object({
    found: { type: "boolean", description: `True when ${paid}. Only then you pay.` },
    ...own,
    why: maybe('Why nothing was found. "left_out" = a person asked to be left out.'),
    website: text("The website that was looked at."),
    charged_usd: money("What this question cost."),
    credit_left_usd: money("What is left."),
    cached: { type: "boolean", description: `True = a kept answer of at most ${kept}.` },
    request_id: text("Name this when you write to us."),
    seconds: { type: "number", minimum: 0 },
  });

const uri = (description: string) => ({ type: "string", format: "uri", description });
const how = { enum: ["sure", "likely"], description: "sure = nothing spoke against it. likely = look at the source yourself." };
const fact = (description: string, value: object, more: Record<string, unknown> = {}, optional: string[] = []) => ({
  ...object({ value, source: uri("The page that says so."), sure: how, ...more }, optional),
  description,
});
const words = { type: "string" };
const FACTS: Record<FactName, object> = {
  name: fact("What it is called.", words),
  legal_name: fact("Its full name by law.", words),
  what: fact("What it does, in one sentence.", { type: "string", maxLength: 200 }),
  industry: fact("Its line of business.", words),
  customers: fact("Whom it sells to.", words),
  address: fact("Street and number, as on its website.", words),
  town: fact("Where it is.", words),
  country: fact("Two letters.", { type: "string", pattern: "^[A-Z]{2}$" }),
  founded: fact("The year.", { type: "integer" }),
  size: fact("How many people work there.", { enum: SIZES }, { said: text("The words on the page.", "a team of 25") }, ["said"]),
  email: fact("A general address from its own website, never a person's.", { type: "string" }),
  phone: fact("A general number.", words),
  register: fact("Its number in the company register.", words),
};

export const openapi = (env: Env, origin: string) => ({
  openapi: "3.1.0",
  info: {
    title: PRODUCT,
    version: "0.1.0",
    summary: "One key, four APIs about companies: people, facts, signals and buyers, each with proof.",
    description:
      "Give a company's website. Every answer comes with the page that says so and with how sure it is. What nobody can prove is left out. You pay only when something was found. No private e-mail addresses, no private phone numbers, no lists of people.",
    license: { name: "MIT", identifier: "MIT" },
    contact: { name: "Sumora, India", email: "support@trysumora.com" },
    termsOfService: `${origin}/terms`,
  },
  servers: [{ url: origin }],
  security: session,
  tags: NAMES.map((k) => ({ name: WORDS[k].api, description: WORDS[k].asks })),
  paths: {
    ...(Object.fromEntries(NAMES.map((k) => [`/v1/${k}`, question(env, k)])) as Record<`/v1/${KindName}`, ReturnType<typeof question>>),
    "/v1/signup": {
      post: {
        operationId: "signup",
        summary: "Send a 6-digit code to an e-mail address",
        description: "The answer is the same whether the address has an account or not. It also works for a new key to an old account.",
        security: [],
        requestBody: body(object({ email: { type: "string", format: "email" } })),
        responses: { 202: answer("A code is on its way.", object({ message: text("What happens next.") })), ...errors(400, 403, 413, 429) },
      },
    },
    "/v1/signup/verify": {
      post: {
        operationId: "verify",
        summary: "Turn the code into a key",
        security: [],
        requestBody: body(object({ email: { type: "string", format: "email" }, code: text("The six digits.", "123456"), key: { type: "boolean", description: "Only on our own page: false = sign in and make no key." } }, ["key"])),
        responses: {
          200: answer(
            "Your key, shown this one time.",
            object({
              api_key: maybe("Your new key. Null only on our own page, for somebody who has a key already or wants none."),
              credit_usd: money("Credit left."),
              new_account: { type: "boolean" },
            }),
          ),
          ...errors(400, 403, 409, 413, 429),
        },
      },
    },
    "/v1/signout": {
      post: {
        operationId: "signOut",
        summary: "End the session on this website",
        security: [],
        responses: { 200: answer("Signed out.", object({ signed_out: { const: true } })), ...errors(403) },
      },
    },
    "/v1/account": {
      get: { operationId: "getAccount", summary: "Credit left and used today", responses: { 200: answer("Your account.", ref("Account")), ...errors(401) } },
      delete: {
        operationId: "deleteAccount",
        summary: "Delete the account and everything in it, at once",
        description: "Only for somebody signed in at /app. An API key is not enough.",
        security: [{ session: [] }],
        responses: { 200: answer("Gone.", object({ deleted: { const: true } })), ...errors(401, 403) },
      },
    },
    "/v1/usage": {
      get: {
        operationId: "getUsage",
        summary: "Your last 50 questions",
        responses: { 200: answer("Newest first.", object({ questions: { type: "array", maxItems: 50, items: ref("Asked") } })), ...errors(401) },
      },
    },
    "/v1/keys": {
      get: { operationId: "listKeys", summary: "Your keys", responses: { 200: answer("Without the keys themselves.", object({ keys: { type: "array", items: ref("Key") } })), ...errors(401) } },
      post: {
        operationId: "makeKey",
        summary: "Make a key",
        description: "Only for somebody signed in at /app. An API key is not enough.",
        security: [{ session: [] }],
        requestBody: body(object({ name: { type: "string", maxLength: 60 } }, ["name"])),
        responses: { 201: answer("The key, shown this one time.", ref("NewKey")), ...errors(400, 401, 403, 409, 413, 429) },
      },
    },
    "/v1/keys/{id}": {
      delete: {
        operationId: "deleteKey",
        summary: "Delete a key. It stops working at once.",
        description: "Somebody signed in at /app can delete any of their keys. A key can delete only itself.",
        security: [...session, { session: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: answer("Gone.", object({ deleted: { const: true } })), ...errors(401, 403, 404) },
      },
    },
    "/v1/apps/{id}": {
      delete: {
        operationId: "disconnectApp",
        summary: "Disconnect an app that somebody signed in to. It is out at once.",
        description: "Only for somebody signed in at /app. An API key is not enough.",
        security: [{ session: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: answer("Gone.", object({ deleted: { const: true } })), ...errors(401, 403, 404) },
      },
    },
    "/v1/buy": {
      post: {
        operationId: "buyCredit",
        summary: "Get a payment link for more credit",
        description: "A person has to open the link and pay. The credit is there as soon as the payment is through.",
        requestBody: body(object({ pack: text("Which pack: see the prices in /docs.", "10") })),
        responses: { 201: answer("Open checkout_url in a browser.", object({ purchase_id: text("Look for it in /v1/purchases."), checkout_url: { type: "string", format: "uri" } })), ...errors(400, 401, 403, 413, 429) },
      },
    },
    "/v1/purchases": {
      get: { operationId: "listPurchases", summary: "What you bought", responses: { 200: answer("Newest first, at most 50.", object({ purchases: { type: "array", maxItems: 50, items: ref("Purchase") } })), ...errors(401) } },
    },
    "/v1/remove": {
      post: {
        operationId: "leaveMeOut",
        summary: "Leave a person out of all answers about a website",
        description: "Works at once, without an account and without proof. Needs a first and a last name.",
        security: [],
        requestBody: body(
          object(
            {
              website: text("The website the answers are about.", "acme.com"),
              name: { type: "string", maxLength: 200, description: "The person's full name." },
              email: { type: "string", format: "email", description: "Where we can write back." },
              note: { type: "string", maxLength: 1000 },
            },
            ["note"],
          ),
        ),
        responses: { 200: answer("Done.", object({ left_out: { const: true }, website: text("The website.") })), ...errors(400, 403, 413, 429) },
      },
    },
  },
  components: {
    securitySchemes: {
      key: { type: "http", scheme: "bearer", description: "Authorization: Bearer ppl_live_..." },
      otherKey: { type: "apiKey", in: "header", name: "X-Api-Key" },
      session: { type: "apiKey", in: "cookie", name: "__Host-s", description: "Set when you sign in at /start." },
    },
    schemas: {
      PersonAnswer: answerOf("somebody is named", "30 days (3 days when nobody was found)", {
        name: maybe("The person."),
        job: maybe("What they are there."),
        sure: { enum: ["sure", "likely", null], description: "sure = nothing spoke against it. likely = look at the source yourself. Null when nobody is named." },
        source: maybe("The page that says so."),
        sources: { type: "array", maxItems: 10, items: object({ url: { type: "string", format: "uri" }, title: { type: "string" } }) },
        note: maybe("What speaks against it, if something does."),
      }),
      CompanyAnswer: answerOf("at least one fact is proved, beside the name and the links", "30 days (3 days when nothing was found)", {
        facts: { ...object(FACTS, [...FACT_NAMES]), description: "A fact that nobody could prove is not there." },
        links: { type: "object", additionalProperties: uri("As linked from its own website."), description: "Its profiles, such as linkedin, x or github." },
      }),
      SignalsAnswer: answerOf("at least one event is proved", "12 hours", {
        signals: {
          type: "array",
          maxItems: MOST_SIGNALS,
          description: "The newest first.",
          items: object({
            kind: { enum: SIGNAL_KINDS },
            what: text("What happened, in one sentence."),
            why: maybe("Why somebody who sells to them would care."),
            date: { type: "string", format: "date", description: "The day of the event, or of the page that tells of it." },
            source: uri("The page that says so."),
            title: text("The title of that page."),
            sure: how,
          }),
        },
        days: { type: "integer", minimum: DAYS.least, maximum: DAYS.most },
        looked_at: { type: "array", items: { type: "string" }, description: "Where we looked." },
      }),
      BuyersAnswer: answerOf("at least one company is named", "12 hours", {
        seller: {
          ...object({ website: text("The website that was asked about."), what: maybe("What it sells, as we read it."), buyers: maybe("Whom it sells to, as we read it.") }),
          description: "Look here first: if this is wrong, so are the companies.",
        },
        companies: {
          type: "array",
          maxItems: MOST_BUYERS,
          description: "The strongest reason first. Each one has its price.",
          items: object({
            company: text("What it is called."),
            website: text("Its own website."),
            what: text("What happened there, in one sentence."),
            kind: { enum: REASON_KINDS },
            date: { type: "string", format: "date", description: "The day on which it became public." },
            source: uri("The page that says so. Its address can contain the name of a person."),
            title: text("The title of that page."),
            why: text(`Why it may need now what the seller sells. ${READ_FIRST}`),
            sure: how,
          }),
        },
        days: { type: "integer", minimum: BUYER_DAYS.least, maximum: BUYER_DAYS.most },
        looked_at: { type: "array", items: { type: "string" }, description: "Where we looked." },
      }),
      Account: object({
        credit_left_usd: money("What is left."),
        used_today_usd: money("Since 00:00 UTC."),
        questions_today: { type: "integer", minimum: 0 },
        prices_usd: object(Object.fromEntries(NAMES.map((k) => [k, money(`Price of ${WORDS[k].unit}.`)]))),
        own_search_key_price_usd: money("Price of an answer when your own search key was used for it, and of each company from the Buyers API."),
        created_at: { type: "string", format: "date-time" },
      }),
      Asked: object({ asked_at: { type: "string", format: "date-time" }, kind: { enum: NAMES }, website: { type: "string" }, found: { type: "boolean" }, charged_usd: money("What it cost.") }),
      Purchase: object({
        id: { type: "string" },
        pack: { type: "string" },
        price_usd: money("Without tax."),
        credit_usd: money("The credit it brings."),
        state: { enum: ["open", "paid", "refunded"], description: "open = not paid (yet)." },
        created_at: { type: "string", format: "date-time" },
      }),
      Key: object({ id: { type: "string" }, name: { type: "string" }, last4: { type: "string", minLength: 4, maxLength: 4 }, created_at: { type: "string", format: "date-time" } }),
      NewKey: object({
        id: { type: "string" },
        name: { type: "string" },
        last4: { type: "string" },
        created_at: { type: "string", format: "date-time" },
        api_key: { type: "string", pattern: "^ppl_live_[A-Za-z0-9]{40}$" },
      }),
      Error: {
        type: "object",
        properties: {
          error: text("A short code that does not change.", "credit_used_up"),
          message: text("The same in a sentence."),
          docs: { type: "string", format: "uri" },
          refills_at: { type: "string", format: "date-time", description: "Only with free_pool_empty, free_misses_used_up and free_share_used_up." },
          credit_left_usd: money("Only with credit_used_up."),
          request_id: text("Only with our_mistake."),
        },
        required: ["error", "message", "docs"],
        additionalProperties: false,
      },
    },
  },
  "x-limits": { questions_per_minute_and_key: RULES.asksPerMinute, questions_at_once_and_account: RULES.asksAtOnce },
});
