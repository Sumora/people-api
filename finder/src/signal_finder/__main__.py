"""python -m signal_finder acme.com --days 7            what happened there, for people
python -m signal_finder acme.com --days 7 --json     for programs"""

from __future__ import annotations

import argparse
import json
import os
import sys

from people_finder.search import SERVICES, Search

from .finder import MOST_DAYS, Finder, NotAWebsite


def main() -> None:
    asked = argparse.ArgumentParser(
        "signal_finder", description="What happened at this company in the last days? Give it a website."
    )
    asked.add_argument("website", nargs="+", help="one or more, such as acme.com")
    asked.add_argument("--days", type=int, default=7, help=f"how far back, 1 to {MOST_DAYS}")
    asked.add_argument("--search", choices=list(SERVICES), help="which search, if you have keys for several")
    asked.add_argument(
        "--no-search", action="store_true", help="no web search: its own website, its open jobs, Hacker News"
    )
    asked.add_argument("--json", action="store_true")
    said = asked.parse_args()
    try:
        finder = Finder.from_env()
        if said.search:
            finder.search = Search(said.search, os.environ.get(SERVICES[said.search].variable, ""))
    except ValueError as error:
        sys.exit(str(error))
    code = 0
    for website in said.website:
        try:
            answer = finder.find(website, said.days, use_search=not said.no_search)
        except (NotAWebsite, ValueError) as error:
            print(f"{website}: {error}", file=sys.stderr)
            code = 2
            continue
        if said.json:
            print(json.dumps(answer.as_dict(), ensure_ascii=False), flush=True)
            continue
        print(
            f"{answer.website} ({answer.company}), the last {answer.days} days"
            + ("" if answer else f": nothing. {answer.why}")
            + (f" [{answer.trouble}]" if answer.trouble else ""),
            flush=True,
        )
        for one in answer.signals:
            print(f"\n  {one.date}  {one.kind}  ({one.sure})\n  {one.what}\n  {one.why}\n  {one.source}", flush=True)
    sys.stdout.flush()
    os._exit(code)  # pages that nobody waits for any more must not hold up the end


if __name__ == "__main__":
    main()
