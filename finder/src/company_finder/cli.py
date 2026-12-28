"""python -m company_finder acme.com            the facts, for people
python -m company_finder --json acme.com     for programs"""

from __future__ import annotations

import argparse
import json
import os
import sys

from .finder import Finder, NotAWebsite


def main() -> None:
    asked = argparse.ArgumentParser("company-finder", description="What is known of this company? Give it a website.")
    asked.add_argument("website", nargs="+", help="one or more, such as acme.com")
    asked.add_argument("--country", default="", help="where it is, if you know it")
    asked.add_argument("--no-search", action="store_true", help="only the company's own website and official registers")
    asked.add_argument("--json", action="store_true")
    said = asked.parse_args()
    try:
        finder = Finder.from_env()
    except ValueError as error:
        sys.exit(str(error))
    code = 0
    for website in said.website:
        try:
            answer = finder.find(website, said.country, use_search=not said.no_search)
        except NotAWebsite as error:
            print(f"{website}: {error}", file=sys.stderr)
            code = 2
            continue
        if said.json:
            print(json.dumps(answer.as_dict(), ensure_ascii=False), flush=True)
            continue
        print(
            f"{answer.website}: {len(answer.facts)} facts, {answer.seconds:.1f} s, ${answer.cost_usd:.4f}"
            if answer
            else f"{answer.website}: nothing found ({answer.why})"
        )
        for name, one in answer.facts.items():
            print(f"  {name:11} {one.value}{f' ({one.said})' if one.said else ''}  [{one.sure}]\n{'':14}{one.source}")
        for name, link in answer.links.items():
            print(f"  {name:11} {link}")
        sys.stdout.flush()
    os._exit(code)  # pages that nobody waits for any more must not hold up the end


if __name__ == "__main__":
    main()
