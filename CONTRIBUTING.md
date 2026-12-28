# Make it better

Pull requests are welcome, small ones most of all. Nothing to sign.

**Good first ones**
- `finder/src/people_finder/finder.py`, `BOSS`: how the top person is called in a country that is missing.
- `finder/src/people_finder/search.py`: another search service. Two small functions and one line in `SERVICES`. Read its terms first: several forbid use behind a public service.
- Another model: set `OPENAI_URL` and `OPENAI_MODEL`, run `finder/compare.py`, tell us what changed.
- A website where it is wrong, with the public page that proves it: open an issue.

**Run it**

    cd finder && python -m venv .venv && . .venv/bin/activate && pip install -e . pytest ruff
    pytest -q && ruff check . && ruff format --check .
    export GEMINI_API_KEY=...  TAVILY_API_KEY=...        # or another search, see search.py
    people-finder acme.com

    cd api && npm ci && npm test                          # api/README.md has the rest

**When you change how it finds**
Run `python compare.py` before and after on at least 50 websites that you did not look at while you worked, and put what differs into the pull request, the losses too. More names are worth nothing if more of them are wrong. Before a change goes live we run it on companies nobody has seen, judged blind.

**What we do not take**
- Ways round a robots.txt, a log-in, a captcha or a block.
- Reading LinkedIn, Facebook, Instagram or other networks behind a log-in.
- E-mail addresses, telephone numbers, home addresses, or anything about a person beyond the job.
- Data sets of people, also not as test data. Invent the people in tests.
