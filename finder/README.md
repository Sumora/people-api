# The finder

A company's website goes in, an answer with its proof comes out. Python 3.11 or newer, one dependency.

```sh
pip install "people-finder @ git+https://github.com/Sumora/people-api#subdirectory=finder"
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

On 79 companies, with Linkup as the search, it took 2.3 searches and 1.3 cents a company at list prices, 0.2 of it for the model. Half of the answers came within 11 seconds, one in ten took more than 31.

## How it finds who has a reason to buy from you

`buyer-finder your-company.com --days 14` is the other way round: you give it your own website.

1. It reads your website: what you sell, to whom, where, and which events make somebody need exactly that within weeks. For a cleaner that is a new office, for a recruiter a new stage of a company.
2. One web search for each of up to six such events, in these days only, and the free registers of the FDA where they fit your trade.
3. A model reads the stories. Each company is then examined alone: its page is opened and has to give a day of these days, its own website is looked for and has to name it, and one more search shows whether the same was told before.
4. The model looks twice more: could this company be your customer, and does the need follow from the event? Then all that are left are compared, and made-up or stretched reasons go.

A wrong company costs you more than a missing one, so it leaves out what it cannot prove. Nobody is a possible answer. It needs a web search that can look for new pages, and it asks it 15 to 40 times for one question: look at the price list of yours first. How often it is right has not been tested in public yet.

## Over HTTP

`people-finder --serve 8080` answers `POST /find`, `/company`, `/signals` and `/buyers`. There are no accounts and no limits, so put something in front before you open it to the internet. `Dockerfile` makes an image of it.

## Change it

```sh
python -m venv .venv && . .venv/bin/activate && pip install -e . pytest ruff
pytest -q && ruff check . && ruff format --check .
python compare.py        # says how to see whether a change made it better
```
