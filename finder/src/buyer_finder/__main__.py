"""buyer-finder your-company.com                    who has had a reason to buy from you in the last 14 days, for people
buyer-finder your-company.com --days 30 --json   for programs
buyer-finder --collect 200                       fills the pool of events first, with at most about so many web searches

The pool is one file, events.db here or the one that EVENTS_FILE names. Run --collect every day, by cron: the answers are chosen from what it has found."""

from __future__ import annotations

import argparse
import json
import os
import sys

from people_finder.search import SERVICES, Search

from .collector import Collector, fill
from .finder import MOST_DAYS, USUAL_DAYS, Finder, NotAWebsite


def main() -> None:
    asked = argparse.ArgumentParser(
        "buyer-finder", description="Who has a fresh reason to buy from you? Give it your own website."
    )
    asked.add_argument("website", nargs="*", help="your own, such as acme.com")
    asked.add_argument("--days", type=int, default=USUAL_DAYS, help=f"how far back, 1 to {MOST_DAYS}")
    asked.add_argument("--search", choices=list(SERVICES), help="which search, if you have keys for several")
    asked.add_argument("--json", action="store_true")
    asked.add_argument("--collect", type=int, metavar="SEARCHES", help="fill the pool; 0 asks only the free registers")
    said = asked.parse_args()
    os.environ.setdefault("EVENTS_FILE", "events.db")
    try:
        finder = Finder.from_env()
        if said.search:
            finder.search = Search(said.search, os.environ.get(SERVICES[said.search].variable, ""))
    except ValueError as error:
        sys.exit(str(error))
    if said.collect is not None:
        assert finder.events
        fill(Collector(finder.model, finder.search), finder.events, said.collect, lambda one: print(one, flush=True))
    elif not said.website:
        asked.error("which website?")
    code = 0
    for website in said.website:
        try:
            answer = finder.find(website, said.days)
        except (NotAWebsite, ValueError) as error:
            print(f"{website}: {error}", file=sys.stderr)
            code = 2
            continue
        if said.json:
            print(json.dumps(answer.as_dict(), ensure_ascii=False), flush=True)
            continue
        print(
            f"{answer.website}: {answer.seller.what}\nBuyers: {answer.seller.buyers}"
            + ("" if answer else f"\nNobody. {answer.why}")
            + (f" [{answer.trouble}]" if answer.trouble else ""),
            flush=True,
        )
        for one in answer.companies:
            print(
                f"\n  {one.company}  {one.website}\n  {one.date}  {one.kind}  ({one.sure})\n  {one.what}\n  {one.why}\n  {one.source}",
                flush=True,
            )
    sys.stdout.flush()
    os._exit(code)  # pages that nobody waits for any more must not hold up the end


if __name__ == "__main__":
    main()
