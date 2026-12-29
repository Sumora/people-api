import type { Env } from "../env";
import type { KindName } from "../kinds";
import { numbers } from "../words";

// Real answers of 29 December 2026 for the docs, a little shortened. Only what it cost and what is left comes from the vars.

const fact = (value: string | number, page = "", sure = "sure", said?: string) => ({ value, source: `https://plausible.io/${page}`, sure, ...(said && { said }) });

const SAID: Record<KindName, Record<string, unknown>> = {
  who: {
    found: true,
    name: "Devansh Ranjan",
    job: "Co-Founder and CEO",
    sure: "sure",
    source: "https://trysumora.com/",
    sources: [
      { url: "https://trysumora.com/about", title: "About Sumora: Who We Are and How to Reach Us" },
      { url: "https://trysumora.com/contact", title: "Contact Sumora" },
      { url: "https://trysumora.com/press", title: "Press kit" },
    ],
    note: null,
    why: null,
    website: "trysumora.com",
  },
  company: {
    found: true,
    facts: {
      name: fact("Plausible"),
      what: fact("Sells a lightweight and privacy-friendly alternative to Google Analytics."),
      industry: fact("Software"),
      customers: fact("Ecommerce, SaaS, agencies, creators, publishers and the public sector"),
      town: fact("Tartu"),
      country: fact("EE", "imprint", "likely"),
      founded: fact(2018),
      size: fact("11-50", "", "sure", "team of 11"),
      email: fact("hello@plausible.io", "contact"),
    },
    why: null,
    website: "plausible.io",
  },
  signals: {
    found: true,
    signals: [
      {
        kind: "launch",
        what: "Linear launched Linear Documents, a knowledge sharing tool integrated directly into company plans and projects.",
        why: "They rolled out a new documentation tool and have to drive adoption among users.",
        date: "2026-12-03",
        source: "https://linear.app/changelog/2026-12-03-linear-documents",
        sure: "sure",
      },
    ],
    days: 30,
    why: null,
    website: "linear.app",
  },
  buyers: {
    found: true,
    seller: {
      website: "bettsrecruiting.com",
      what: "Betts Recruiting places sales, marketing, and customer success staff for growing technology companies.",
      buyers: "Fast-growing technology and tech-enabled companies, startups, unicorns, and Fortune 500 firms across the United States.",
    },
    companies: [
      {
        company: "Aurascape",
        website: "aurascape.ai",
        what: "Aurascape has raised USD $55 million in Series B funding to support international expansion and team growth.",
        kind: "funding",
        date: "2026-12-15",
        source: "https://securitybrief.com.au/story/aurascape-raises-usd-55-million-for-ai-security-platform",
        title: "Aurascape raises USD $55 million for AI security platform",
        why: "It may need to hire sales and customer success staff to grow its teams after raising USD $55 million in Series B funding.",
        sure: "sure",
      },
    ],
    days: 14,
    looked_at: ["your website", "813 checked events of the last 14 days"],
    why: null,
    website: "bettsrecruiting.com",
  },
};
const SECONDS: Record<KindName, number> = { who: 9.7, company: 9.6, signals: 13.8, buyers: 9.6 };

export function real(env: Env, name: KindName): Record<string, unknown> {
  const n = numbers(env);
  const left = Math.round((n.creditUsd - n.priceUsd[name]) * 1e6) / 1e6;
  return { ...SAID[name], charged_usd: n.priceUsd[name], credit_left_usd: left, cached: false, request_id: "req_example", seconds: SECONDS[name] };
}
