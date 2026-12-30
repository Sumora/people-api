# sumora

Give it a company's website. It says who runs the company, what kind of company it is and what happened there lately. Give it your own website, and it names companies that may need what you sell now. Each answer has the page that says so.

Node.js 20 or newer, no dependencies. It asks the hosted [Sumora Free API](https://trysumora.com/people-api), which is [open source](https://github.com/Sumora/people-api) too.

```sh
npm install sumora      # or run it without installing, with npx
npx sumora login        # a key by e-mail: 200 answers free, no card
npx sumora who acme.com
```

After that an answer costs half a cent (`buyers`: each company). When nothing is found, you pay nothing.

## In your code

```js
import { Sumora } from "sumora";

const sumora = new Sumora(); // takes SUMORA_API_KEY, or the key that "sumora login" saved

const who = await sumora.who("acme.com");
if (who.found) console.log(who.name, who.job, who.sure, who.source);

const buyers = await sumora.buyers("your-company.com", { days: 14 });
for (const c of buyers.companies) console.log(c.company, c.why, c.source);
```

`who`, `company`, `signals`, `buyers` and `account` give back [the JSON of the API](https://freeapi.trysumora.com/docs#answer), with types for TypeScript. When something goes wrong they throw a `SumoraError` with a `code`, a `status` and, if you have to wait, `retryAfter` in seconds. Use it on a server: your key does not belong into a web page.

## MCP

For Claude Desktop, Cursor, Windsurf and every other app that starts MCP servers itself:

```json
{
  "mcpServers": {
    "sumora": {
      "command": "npx",
      "args": ["-y", "sumora", "mcp"],
      "env": { "SUMORA_API_KEY": "YOUR_KEY" }
    }
  }
}
```

Leave out `env` if you ran `npx sumora login` on this computer. In Claude Code:

```sh
claude mcp add sumora -- npx -y sumora mcp
```

It has four tools: `find_person`, `find_company`, `find_signals` and `find_buyers`. If your app can connect to an address, you need no package and no key: add `https://freeapi.trysumora.com/mcp` and sign in.

## In a terminal

```sh
sumora company acme.com
sumora signals acme.com --days 7
sumora buyers your-company.com --days 14
sumora who acme.com other.com --json
sumora credit
```

## Good to know

- Answers can be wrong. "sure" means that nothing spoke against it, "likely" means: look at the source before you use it.
- What you ask goes to freeapi.trysumora.com ([what we keep](https://freeapi.trysumora.com/privacy)). `sumora login` keeps the key in `~/.config/sumora/key`.
- Rather run it all yourself, with your own keys and no account? `pip install sumora-finder`, see [the finder](https://github.com/Sumora/people-api/tree/main/finder).

MIT licence.
