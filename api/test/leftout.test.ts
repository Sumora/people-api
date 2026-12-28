import { describe, expect, it, vi } from "vitest";
import { runCron } from "../src/cron";
import { nameParts } from "../src/leftout";
import { ACME, ANN, NOBODY, ask, askFor, call, count, elsewhere, env, fakes, join } from "./help";

const out = (name: string, website = "acme.com", headers: Record<string, string> = elsewhere()) =>
  call("POST", "/v1/remove", { body: { website, name, email: "ann@example.org", note: "please" }, headers });

describe("leave me out", () => {
  it("works at once: before the kept copy, after the finder, and for a repeated answer", async () => {
    const { key } = await join();
    await ask(key, "acme.com", { headers: { "idempotency-key": "1" } });
    expect((await out("Ann Lee", "https://www.acme.com/team")).body).toEqual({ left_out: true, website: "acme.com" });
    expect(await count("SELECT COUNT(*) AS n FROM answers")).toBe(0);
    const again = await ask(key, "acme.com", { headers: { "idempotency-key": "1" } });
    expect(again.body).toMatchObject({ found: false, name: null, source: null, sources: [], why: "left_out" });
    expect(again.text).not.toContain("Ann");
    const r = await ask(key);
    expect(r.body).toMatchObject({ found: false, why: "left_out", charged_usd: 0, credit_left_usd: 0.98 });
    expect(r.text).not.toMatch(/Ann|about/);
    // The next one does not spend the pool again.
    const before = fakes.asked.length;
    expect((await ask(key)).body).toMatchObject({ why: "left_out", cached: true });
    expect(fakes.asked).toHaveLength(before);
    // Another website is another matter.
    expect((await ask(key, "other.com")).body.found).toBe(true);
  });

  it("knows the same person in other spellings", async () => {
    const { key } = await join();
    await out("Dr. Jürgen Müller-Weiß");
    const named = async (name: string) => {
      fakes.finder = () => ({ ...ANN, name });
      return (await ask(key, "acme.com&fresh=1")).body.found as boolean;
    };
    for (const n of ["Juergen Mueller-Weiss", "JURGEN MÜLLER WEISS", "Müller, Jürgen", "Prof. Jürgen A. Müller", "Jürgen Weiß"]) expect(await named(n), n).toBe(false);
    for (const n of ["Jürgen Schmidt", "Petra Müller", "Jürgen"]) expect(await named(n), n).toBe(true);
    expect(nameParts("李 雷")).toEqual(["李", "雷"]);
    expect(nameParts("O’Brien, Pat")).toEqual(["obrien", "pat"]);
  });

  it("also keeps the person out of what is said about somebody else", async () => {
    const { key } = await join();
    await out("Ann Lee");
    fakes.finder = () => ({ ...ANN, name: "Bob Ray", doubt: "Ann B. Lee was the boss until 2020.", sources: [{ url: "https://acme.com/ann-lee", title: "News" }, { url: "https://acme.com/team", title: "Team" }] });
    const r = await ask(key);
    expect(r.body).toMatchObject({ found: true, name: "Bob Ray", note: null, sources: [{ url: "https://acme.com/team", title: "Team" }] });
    fakes.finder = () => ({ ...NOBODY, why: "Ann Lee has left." });
    expect((await ask(key, "acme.com&fresh=1")).text).not.toContain("Lee");
  });

  it("keeps only hashes, and sends us a mail with the number to undo it", async () => {
    await out("Ann Lee");
    const { results } = await env.DB.prepare("SELECT * FROM left_out").all<Record<string, string>>();
    expect(results).toHaveLength(3); // "ann lee", "annlee" and "leeann"
    expect(new Set(results.map((r) => r.removal_id)).size).toBe(1);
    expect(JSON.stringify(results)).not.toMatch(/ann|lee|acme/i);
    expect(fakes.mails[0]).toMatchObject({ to: [env.REMOVE_MAIL], reply_to: "ann@example.org" });
    expect(fakes.mails[0]!.text).toContain(results[0]!.removal_id);
  });

  it("needs two parts of a name, but not for Chinese, Japanese and Korean ones", async () => {
    for (const name of ["for", "acme", "Ann", "Mr. Lee", "J. Lee", "李"]) {
      const r = await out(name);
      expect(r, name).toMatchObject({ status: 400, body: { error: "bad_request" } });
      expect(r.body.message).toContain("by hand");
    }
    for (const name of ["李雷", "田中さくら", "김민준", "Ann Lee"]) expect((await out(name)).status, name).toBe(200);
  });

  it("does not take out a whole company with the words of its own name", async () => {
    const { key } = await join();
    for (const [name, site] of [["Acme Com", "acme.com"], ["Acme Inc.", "acme.com"], ["the Acme", "acme.com"], ["Acme Pumps", "acmepumps.com"], ["Pumps Acme", "acme-pumps.co.uk"], ["Smith Sons", "smithandsons.com"]]) {
      const r = await out(name!, site);
      expect(r, name).toMatchObject({ status: 400, body: { message: expect.stringContaining("by hand") } });
    }
    for (const [name, site] of [["Ann Smith", "smith.com"], ["Ed Ng", "engineered.com"], ["Max Acme", "acme.com"]]) expect((await out(name!, site)).status, name).toBe(200);
    // Nor by the website's name in the address of every source.
    await env.DB.prepare("DELETE FROM left_out").run();
    await out("Hello Acme");
    await out("About Com");
    fakes.reset();
    const [c, n] = [await askFor("company", key), await askFor("signals", key)];
    expect(Object.keys(c.body.facts)).toEqual(Object.keys(ACME.facts));
    expect(n.body.signals).toHaveLength(1);
  });

  it("finds the name written as one word too", async () => {
    const { key } = await join();
    await out("Ann Lee");
    const f = (value: string, source = "https://acme.com/a") => ({ value, source, sure: "sure" });
    fakes.finder = () => ({ ...ACME, facts: { name: f("Acme"), legal_name: f("AnnLee GmbH"), town: f("Austin", "https://acme.com/team/annlee"), industry: f("Software", "https://acme.com/leeann.html"), what: f("Acme sells tools to annlees.") }, links: { linkedin: "https://www.linkedin.com/in/annlee", x: "https://x.com/acme" } });
    const r = await askFor("company", key);
    expect(Object.keys(r.body.facts)).toEqual(["name", "what"]);
    expect(r.body.links).toEqual({ x: "https://x.com/acme" });
    await out("Jo Erg Mae Emil", "b.com");
    fakes.finder = () => ({ ...ANN, sources: [{ url: "https://b.com/joerg", title: "" }, { url: "https://b.com/ok", title: "" }] });
    expect((await ask(key, "b.com")).body.sources).toEqual([{ url: "https://b.com/ok", title: "" }]);
  });

  it("sends 30 mails a day at most, and the rest as one list, while every block works at once", async () => {
    const noon = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 43_200_000;
    vi.useFakeTimers({ now: noon, toFake: ["Date"] });
    const from = (i: number) => ({ "cf-connecting-ip": `2001:db8:${i.toString(16)}::1` });
    for (let i = 0; i < 90; i++) expect((await out(`Ann Person${i}`, "acme.com", from(i))).status).toBe(200);
    expect(fakes.mails).toHaveLength(30);
    expect(await count("SELECT COUNT(DISTINCT removal_id) AS n FROM left_out")).toBe(90);
    const waiting = () => count("SELECT COUNT(*) AS n FROM removal_mails");
    expect(await waiting()).toBe(60);
    await runCron(env, "10 * * * *");
    expect(fakes.mails).toHaveLength(30); // not before the day is over
    vi.setSystemTime(noon + 86_400_000);
    await runCron(env, "*/5 * * * *");
    expect(fakes.mails).toHaveLength(30);
    await runCron(env, "10 * * * *");
    await runCron(env, "10 * * * *");
    expect(fakes.mails).toHaveLength(31);
    expect(fakes.mails[30]).toMatchObject({ to: [env.REMOVE_MAIL], subject: "Leave me out: a list of 60" });
    for (const i of [30, 89]) expect(fakes.mails[30]!.text).toContain(`Ann Person${i}`);
    expect(await waiting()).toBe(0);
  });

  it("loses no message when the mail service is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const noon = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 43_200_000;
    vi.useFakeTimers({ now: noon, toFake: ["Date"] });
    const down = { RESEND_API_KEY: "" };
    await call("POST", "/v1/remove", { body: { website: "acme.com", name: "Ann Lee", email: "ann@example.org" }, headers: elsewhere(), env: down });
    vi.setSystemTime(noon + 86_400_000);
    await runCron({ ...env, ...down }, "10 * * * *");
    expect(await count("SELECT COUNT(*) AS n FROM removal_mails")).toBe(1);
    await runCron(env, "10 * * * *");
    expect(fakes.mails.at(-1)!.text).toContain("Ann Lee");
    expect(await count("SELECT COUNT(*) AS n FROM removal_mails")).toBe(0);
  });

  it("checks what it gets and stops floods", async () => {
    for (const body of [{}, { website: "acme.com" }, { website: "acme", name: "A B", email: "a@example.org" }, { website: "acme.com", name: "...", email: "a@example.org" }, { website: "acme.com", name: "A B", email: "x" }]) {
      expect((await call("POST", "/v1/remove", { body, headers: elsewhere() })).status).toBe(400);
    }
    const one = { "cf-connecting-ip": "203.0.113.77" };
    const all = [];
    for (let i = 0; i < 21; i++) all.push((await out("Ann Lee", `s${i}.com`, one)).status);
    expect(all.filter((s) => s === 200)).toHaveLength(20);
    expect(all.at(-1)).toBe(429);
  });

  it("works as a plain form, without scripts", async () => {
    const headers = { "content-type": "application/x-www-form-urlencoded", origin: "https://api.test", ...elsewhere() };
    const bad = await call("POST", "/remove", { body: "website=nope&name=%22%3E%3Cscript%3Ex&email=a@example.org", headers });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain('value="&quot;&gt;&lt;script&gt;x"');
    const good = await call("POST", "/remove", { body: "website=acme.com&name=Ann+Lee&email=a@example.org&note=", headers });
    expect(good.status).toBe(200);
    expect(good.text).toContain("you are left out");
  });
});
