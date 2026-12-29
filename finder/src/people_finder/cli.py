"""people-finder acme.com            who runs it, for people
people-finder --json acme.com     for programs
people-finder --serve 8080        this and the other three questions over HTTP (server.py)"""

from __future__ import annotations

import argparse
import json
import os
import sys

from . import __version__
from .finder import Finder, NotAWebsite
from .search import SERVICES, Search


def main() -> None:
    asked = argparse.ArgumentParser("people-finder", description="Who runs this company? Give it a website.")
    asked.add_argument("website", nargs="*", help="one or more, such as acme.com")
    asked.add_argument("--company", default="", help="its name, if you know it")
    asked.add_argument("--country", default="")
    asked.add_argument("--search", choices=list(SERVICES), help="which search, if you have keys for several")
    asked.add_argument("--no-search", action="store_true", help="only the company's own website and official registers")
    asked.add_argument("--json", action="store_true")
    asked.add_argument("--serve", type=int, metavar="PORT")
    asked.add_argument("--version", action="version", version=__version__)
    said = asked.parse_args()
    try:
        finder = Finder.from_env()
        if said.search:
            finder.search = Search(said.search, os.environ.get(SERVICES[said.search].variable, ""))
    except ValueError as error:
        sys.exit(str(error))
    if said.serve:
        from buyer_finder import Collector, Know
        from buyer_finder import Finder as Buyers
        from company_finder import Finder as Companies
        from signal_finder import Finder as Signals

        from .server import serve

        one = (finder.model, finder.search)
        buyers = Buyers.from_env()
        serve(
            {
                "/find": finder,
                "/company": Companies(*one),
                "/signals": Signals(*one),
                "/buyers": buyers,
                "/seller": Know(buyers),
                "/collect": Collector(*one),
            },
            said.serve,
        )
        return
    if not said.website:
        asked.error("which website?")
    if not finder.search and not said.no_search and not said.json:
        names = ", ".join(its.variable for its in SERVICES.values())
        print(
            f"No search key ({names}): reading only the company's own website. With one it finds about three times as many.",
            file=sys.stderr,
        )
    code = 0
    for website in said.website:
        try:
            answer = finder.find(website, said.company, said.country, use_search=not said.no_search)
        except NotAWebsite as error:
            print(f"{website}: {error}", file=sys.stderr)
            code = 2
            continue
        if said.json:
            print(json.dumps(answer.as_dict(), ensure_ascii=False), flush=True)
        elif answer:
            print(
                f"{answer.website}: {answer.name}, {answer.job} ({answer.level})\n  {answer.source}"
                + (f"\n  but: {answer.doubt}" if answer.doubt else ""),
                flush=True,
            )
        else:
            print(f"{answer.website}: nobody found ({answer.why})", flush=True)
    sys.stdout.flush()
    os._exit(code)  # pages that nobody waits for any more must not hold up the end


if __name__ == "__main__":
    main()
