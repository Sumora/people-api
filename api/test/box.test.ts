import { beforeEach, describe, expect, it, vi } from "vitest";
import { READ_FIRST } from "../src/words";
import { BUYERS, buyer, call, joinWeb } from "./help";

/** The box on the pages. A document of our own that is just enough for it: what stands where, as text. */
class Part {
  children: (Part | string)[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  listeners: Record<string, ((e: object) => unknown)[]> = {};
  value = "";
  placeholder = "";
  hidden = false;
  constructor(readonly tag: string) {}
  set textContent(t: string) { this.children = [t]; }
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  append(...some: (Part | string)[]) { this.children.push(...some); }
  replaceChildren(...some: (Part | string)[]) { this.children = some; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  addEventListener(what: string, f: (e: object) => unknown) { (this.listeners[what] ??= []).push(f); }
  focus() {}
  all(tag: string): Part[] { return this.children.flatMap((c) => (typeof c === "string" ? [] : [...(c.tag === tag ? [c] : []), ...c.all(tag)])); }
  async tell(what: string, e: object = {}) { for (const f of this.listeners[what] ?? []) await f({ target: this, preventDefault() {}, ...e }); }
}

const LINK = "https://news.example.com/2026/12/ann-lee-is-the-new-boss";
let page: { form: Part; field: Part; label: Part; result: Part; say: Part; pick(kind: string): Promise<void> };
const asked: object[] = [];

/** Reads the choices out of the real page, and lets the real script run on them. */
async function open(path: "/" | "/app", said: object) {
  const cookie = path === "/app" ? (await joinWeb()).cookie : "";
  const { text } = await call("GET", path, { headers: { cookie } });
  const radios = [...text.matchAll(/<input type="radio"([^>]*)>/g)].map((m) => {
    const it = new Part("input");
    for (const [, k, v] of m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (k === "value") it.value = v!;
      if (k!.startsWith("data-")) it.dataset[k!.slice(5)] = v!;
    }
    return Object.assign(it, { name: "kind" });
  });
  let picked = radios[0]!;
  const [form, field, label, result, say, button, days] = ["form", "input", "label", "div", "p", "button", "p"].map((t) => new Part(t)) as [Part, Part, Part, Part, Part, Part, Part];
  form.dataset.to = path === "/" ? "/try" : "/v1";
  field.placeholder = text.match(/placeholder="([^"]*)"/)![1]!;
  const ids: Record<string, Part> = { ask: form, website: field, result, "ask-say": say, ...(path === "/app" && { "days-row": days, days: new Part("select") }) };
  Object.assign(form, { querySelector: (q: string) => (q.includes("submit") ? button : q.includes("for=") ? label : picked) });
  vi.stubGlobal("document", { getElementById: (id: string) => ids[id] ?? null, querySelectorAll: () => [], createElement: (tag: string) => new Part(tag) });
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => (asked.push(JSON.parse(String(init.body))), Response.json(said)));
  // @ts-expect-error a script of the pages, without types
  (await import("../public/static/ask.js")).board();
  page = {
    form, field, label, result, say,
    async pick(kind) {
      picked = radios.find((r) => r.value === kind)!;
      await form.tell("change", { target: picked });
    },
  };
  return radios.map((r) => r.value);
}

const answer = { ...BUYERS, companies: [buyer({ source: LINK })], website: "acme.com", seconds: 1, cached: false };

describe("the box", () => {
  beforeEach(() => void asked.splice(0));

  it("has three questions on the front page and four for somebody signed in; the list below names all four", async () => {
    expect(await open("/", answer)).toEqual(["who", "company", "buyers"]);
    const { text } = await call("GET", "/");
    for (const kind of ["who", "company", "signals", "buyers"]) expect(text).toContain(`href="/docs#${kind}"`);
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", (await import("./help")).fakes.fetch);
    expect(await open("/app", answer)).toEqual(["who", "company", "signals", "buyers"]);
  });

  it("asks for their own website when they want to know who could buy, and never fills in ours", async () => {
    await open("/", answer);
    await page.pick("buyers");
    expect(page.field.placeholder).toMatch(/your own/i);
    expect(page.label.textContent).toMatch(/your own/i);
    expect(page.result.textContent).toMatch(/your own website/i);
    await page.form.tell("submit");
    expect(asked).toEqual([]);
    expect(page.say.textContent).toMatch(/your own website/i);
    await page.pick("who");
    expect(page.field.placeholder).toBe("trysumora.com");
    await page.form.tell("submit");
    expect(asked).toEqual([{ ask: "who", website: "trysumora.com" }]);
    // What we filled in is gone again when the question is about them.
    await page.pick("buyers");
    expect(page.field.value).toBe("");
  });

  it("shows only the host of a proof, for the address can contain a name, and says that the reason is ours", async () => {
    await open("/", answer);
    await page.pick("buyers");
    page.field.value = "acme.com";
    await page.form.tell("submit");
    const proof = page.result.all("a").find((a) => a.attrs.href === LINK)!;
    expect(proof.textContent).toBe("news.example.com");
    expect(page.result.textContent).not.toMatch(/ann-lee/);
    expect(READ_FIRST).toBe("New. The reason is our conclusion, so read the page before you write.");
    expect(page.result.textContent.split(READ_FIRST)).toHaveLength(2);
  });
});
