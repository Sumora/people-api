# The finder

A company's website goes in, an answer with its proof comes out. Python 3.11 or newer, one dependency.

```sh
pip install sumora-finder
export GEMINI_API_KEY=...        # free at aistudio.google.com
export LINKUP_API_KEY=...        # a web search; others are in search.py
people-finder acme.com
```

```python
from people_finder import Finder

answer = Finder.from_env().find("acme.com")
if answer:
    print(answer.name, answer.job, answer.level, answer.source)
else:
    print(answer.why)
```

## Keys

It needs a model. A web search is optional: without one it reads only the company's own website and official registers, and finds about a third as many.

| | Variable |
| - | - |
| Model | `GEMINI_API_KEY`, or `GOOGLE_SERVICE_ACCOUNT` (install with `[vertex]`), or any server that speaks like OpenAI: `OPENAI_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Search | one of `EXA_API_KEY`, `KEENABLE_API_KEY`, `LINKUP_API_KEY`, `SEARXNG_URL`, `TAVILY_API_KEY` |

Read the terms of your search service before you build something public on it. Several do not allow that.

## How it finds who runs a company

1. One web search, and beside it the company's front page and up to three more of its own.
2. When that does not settle it: what the company is called and where it is, and one more search with that.
3. Then its website page by page, official registers, and the two best pages the searches point to.

A model reads the passages and names a person. Code then checks the model: the name has to stand on the page it points to. "Sure" needs more: a page that names this very company, a person who runs it today, and proof from the company's own website, an official register or two websites that agree.

A website that is parked, for sale, empty or broken proves nothing, and neither does a company of the same name. Then somebody is named only when another page ties their company to this very address; otherwise nobody is. A website that only shuts us out, is slow or needs JavaScript does not count as empty.

On 79 companies, with Linkup as the search, it took 2.3 searches and 1.3 cents a company at list prices, 0.2 of it for the model. Half of the answers came within 11 seconds, one in ten took more than 31.

## How it finds who has a reason to buy from you

`buyer-finder your-company.com --days 14` is the other way round: you give it your own website.

The fresh events of a week are the same for every seller. So they are collected and checked once, slowly, and a question only chooses among them:

```sh
export EVENTS_FILE=events.db
buyer-finder --collect 400          # fills the pool, with at most 400 web searches. Do it every day
buyer-finder your-company.com
```

**The pool.** `--collect` asks official registers, which need no search and no key, and then searches the news, one kind of event, trade and country at a time (`plan.py`: add yours). Each story is then checked by itself: is the company's own website found and does it name the company, on which day did it first become public, was the very same told before these days, do a second website or the company itself agree? A page that only collects deals proves nothing. What holds is one row: who, what, where, when, the proof, and what such an event makes a company buy. The texts name no person; the address of the page can. Rows leave after 30 days.

**A question.** It reads your website: what you sell, to whom, where, and after which events somebody needs exactly that. Code picks the events that could fit, a model chooses among them, and looks at each once more: could this company be your customer, and does the need follow from the event? For a rare trade of which the pool knows little it searches a few times itself.

A wrong company costs you more than a missing one, so whatever is in doubt is left out, and nobody is a possible answer. How often it is right has not been tested in public yet.

The registers: [openFDA](https://open.fda.gov), [ClinicalTrials.gov](https://clinicaltrials.gov), [NIH RePORTER](https://reporter.nih.gov) and [USAspending](https://www.usaspending.gov) of the United States; [TED](https://ted.europa.eu), © European Union; and [Find a Tender](https://www.find-tender.service.gov.uk), which contains public sector information licensed under the Open Government Licence v3.0. SEC EDGAR is asked only when `SEC_CONTACT` holds an address at which the SEC can reach you: it wants one in every question.

## Over HTTP

`people-finder --serve 8080` answers `POST /find`, `/company`, `/signals` and `/buyers`, and `/seller` and `/collect` for whoever keeps a pool of events, as [our API](https://github.com/Sumora/people-api/blob/main/api/src/events.ts) does. There are no accounts and no limits, so put something in front before you open it to the internet. `Dockerfile` makes an image of it.

## In Claude, Cursor and other MCP apps

`sumora-finder` is an MCP server that runs on your computer, with your own keys and no account:

```json
{
  "mcpServers": {
    "sumora-finder": {
      "command": "uvx",
      "args": ["sumora-finder"],
      "env": { "GEMINI_API_KEY": "...", "LINKUP_API_KEY": "..." }
    }
  }
}
```

It has the tools `find_person`, `find_company` and `find_signals`. With `EVENTS_FILE` set to the full path of a pool that `buyer-finder --collect` has filled there is `find_buyers` too. If you would rather not bring keys, [`sumora`](https://pypi.org/project/sumora/) asks our hosted API instead.

## Change it

```sh
python -m venv .venv && . .venv/bin/activate && pip install -e . pytest ruff
pytest -q && ruff check . && ruff format --check .
python compare.py        # says how to see whether a change made it better
```
