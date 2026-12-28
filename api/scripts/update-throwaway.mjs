// Fetches the public list of throw-away mail domains (CC0) and writes src/data/throwaway.ts.
import { writeFileSync } from "node:fs";
const URL_ = "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
const res = await fetch(URL_);
if (!res.ok) throw new Error(`list answered ${res.status}`);
const list = (await res.text()).split("\n").map((l) => l.trim().toLowerCase()).filter((l) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(l));
if (list.length < 1000) throw new Error("list looks too short, nothing written");
writeFileSync(
  new URL("../src/data/throwaway.ts", import.meta.url),
  `// Made by scripts/update-throwaway.mjs from github.com/disposable-email-domains (CC0 1.0).\nexport const THROWAWAY: ReadonlySet<string> = new Set(\n  "${list.join(" ")}".split(" "),\n);\n`,
);
console.log(`${list.length} domains`);
