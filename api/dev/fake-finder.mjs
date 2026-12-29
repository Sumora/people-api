// A stand-in for the real finder with the same shape. All companies and people here are made up.
//   node dev/fake-finder.mjs            listens on 127.0.0.1:8080
// Websites with a meaning: nobody-*.com finds nothing, trouble-*.com answers 502,
// slow-*.com takes 3 seconds, search-*.com needs a web search to find something, busy-*.com is too
// much at once. The search key "bad" is refused, and own-*.com is answered without a search.
import { createServer } from "node:http";
const SECRET = process.env.FINDER_SECRET ?? "local-only-secret";
const PORT = Number(process.env.PORT ?? 8080);

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

const KEPT = { selling: { name: "Acme", needs: ["office staff", "customer service"], lands: ["US"] }, read_on: day(0), judged: {} };

/** A piece of work for the pool of events: each search finds two stories, and each story is good. */
function collected(work) {
  const story = (n) => ({ id: `firm${n}:funding`, company: `Firm ${n}`, what: `Firm ${n} raised $4 million.`, kind: "funding", url: `https://news.example.com/${n}`, day: day(1), firm: "" });
  const event = ({ id, ...one }) => ({ id, lands: ["US"], needs: ["office staff"], event: { ...one, id, website: `${id.split(":")[0]}.example.com`, source: one.url, sure: "sure" } });
  const bill = { searches: work.do === "register" ? 0 : 1, cost_usd: 0.005, model_usd: 0.001, seconds: 0.1, trouble: "" };
  if (work.do === "check") return { ...bill, checked: work.stories.map(event) };
  return { ...bill, stories: work.do === "search" ? [2 * work.turn, 2 * work.turn + 1].map(story) : [] };
}

const ANSWERS = {
  "/find": (site, found, searched, ask) => ({
    company: ask.company ?? site.split(".")[0],
    name: found ? "Ann Lee" : null,
    job: found ? "Founder & CEO" : null,
    level: !found ? "nobody" : searched ? "sure" : "likely",
    source: found ? `https://${site}/about` : null,
    sources: found ? [{ url: `https://${site}/about`, title: "About us" }] : [],
    doubt: found && !searched ? "Only the company's own website says so." : null,
    why: found ? null : "No page names the person who runs it.",
    cost_usd: searched ? 0.005 : 0,
  }),
  "/company": (site, found, searched) => {
    const fact = (value, page = "", sure = "sure") => ({ value, source: `https://${site}/${page}`, sure });
    return {
      found,
      facts: found
        ? {
            name: fact("Acme"), legal_name: fact("Acme Software Inc.", "imprint"), what: fact("Acme makes booking software for dentists."), industry: fact("Software", "", "likely"),
            customers: fact("Dental practices", "customers"), address: fact("12 Example Street", "contact"), town: fact("Austin", "contact"), country: fact("US", "contact"), founded: fact(2016, "about"),
            size: { ...fact("11-50", "about", "likely"), said: "a team of 25" }, email: fact(`hello@${site}`, "contact"), phone: fact("+1 512 555 0100", "contact"),
          }
        : {},
      links: found ? { linkedin: "https://www.linkedin.com/company/acme-example", x: "https://x.com/acme-example" } : {},
      why: found ? "" : "No page of this website could be read.",
      cost_usd: searched ? 0.003 : 0.001,
      trouble: "",
    };
  },
  "/signals": (site, found, searched, ask) => ({
    company: "Acme",
    days: ask.days,
    found,
    signals: found
      ? [
          { kind: "hiring", what: "Acme looks for five engineers in Austin.", why: "A growing team buys tools and equipment.", date: day(1), source: `https://${site}/jobs`, title: "Jobs at Acme", sure: "sure" },
          { kind: "expansion", what: "Acme opened a second office, in Denver.", why: "A new office needs equipment, services and people.", date: day(2), source: `https://${site}/news/denver`, title: "Hello, Denver", sure: "sure" },
          { kind: "leadership", what: "Bob Ray joined Acme as head of sales.", why: "New leaders often choose new suppliers in their first months.", date: day(5), source: `https://${site}/news/bob-ray`, title: "Welcome, Bob", sure: "likely" },
        ]
      : [],
    looked_at: ["its news page", "its open jobs", ...(searched ? ["web search"] : [])],
    why: found ? "" : `Nothing with a date and a proof was found in the last ${ask.days} days.`,
    cost_usd: searched ? 0.008 : 0.002,
    trouble: "",
  }),
  "/buyers": (site, found, searched, ask) => ({
    seller: { website: site, what: "Acme makes booking software for dentists.", buyers: "Dental practices in the US" },
    days: ask.days,
    found,
    companies:
      found
        ? [
            { company: "Bright Smile", website: "brightsmile.example.com", what: "Bright Smile opened its third practice, in Denver.", kind: "expansion", date: day(4), source: "https://brightsmile.example.com/news/denver", title: "Hello, Denver", why: "It needs one booking system for all three practices.", sure: "sure" },
            { company: "Molar & Sons", website: "molar.example.org", what: "Molar & Sons raised $4 million to open ten practices.", kind: "funding", date: day(9), source: "https://molar.example.org/news/ten", title: "Ten new practices", why: "It needs booking software before the first of them opens.", sure: "likely" },
          ]
        : [],
    looked_at: ["your website", `${ask.events?.length ?? 0} checked events of the last ${ask.days} days`],
    why: found ? "" : `Nobody with a reason that could be proved was found in the last ${ask.days} days.`,
    cost_usd: 0.004,
    trouble: "",
    kept: KEPT,
    stories: [],
  }),
  // The first step of the same question: only the seller.
  "/seller": (site) => ({ seller: { website: site, what: "Acme makes booking software for dentists.", buyers: "Dental practices in the US" }, found: false, companies: [], why: "", cost_usd: 0.002, trouble: "", kept: KEPT }),
};

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/healthz") return json(res, 200, { ok: true });
  const answer = ANSWERS[req.url];
  if (req.method !== "POST" || (!answer && req.url !== "/collect")) return json(res, 404, { error: "not_found", cost_usd: 0 });
  if (req.headers["x-internal"] !== SECRET) return json(res, 403, { error: "forbidden", cost_usd: 0 });
  let text = "";
  for await (const chunk of req) text += chunk;
  const ask = JSON.parse(text);
  if (req.url === "/collect") return json(res, 200, collected(ask));
  const site = ask.website;
  if (!/\./.test(site)) return json(res, 400, { error: "not_a_website", message: "That is not a website." });
  if (site.startsWith("busy-")) return json(res, 503, { error: "busy", message: "too many questions at once", cost_usd: 0 });
  if (ask.search?.key === "bad") return json(res, 400, { error: "search_key_refused", message: "The search service refused the key.", cost_usd: 0, model_usd: 0, searches: 0 });
  if (site.startsWith("trouble-")) return json(res, 502, { website: site, found: false, why: "The model could not be reached.", trouble: "The model could not be reached.", cost_usd: 0.001, model_usd: 0.001 });
  await new Promise((r) => setTimeout(r, site.startsWith("slow-") ? 3000 : 250));
  const searched = !site.startsWith("own-") && (ask.pool || Boolean(ask.search));
  const found = !site.startsWith("nobody-") && (!site.startsWith("search-") || searched);
  json(res, 200, { website: site, ...answer(site, found, searched, ask), model_usd: 0.001, searches: searched && !ask.kept && req.url !== "/seller" ? 1 : 0, seconds: 0.3 });
}).listen(PORT, "127.0.0.1", () => console.log(`fake finder on http://127.0.0.1:${PORT}`));
