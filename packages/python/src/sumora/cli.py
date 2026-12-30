from __future__ import annotations

import argparse
import json
import re
import sys
from typing import Any

from . import HOME, Sumora, SumoraError, __version__, key_file

HELP = f"""  sumora login                 get a key by e-mail: 200 answers free, no card
  sumora who acme.com          who runs it
  sumora company acme.com      what it does, where it is, how big it is
  sumora signals acme.com      what happened there lately
  sumora buyers yourshop.com   who has a reason to buy from you now
  sumora credit                what is left
  sumora mcp                   the MCP server for Claude, Cursor and others
  sumora logout                forget the key on this computer

Docs: {HOME}/docs"""

_STEERING = re.compile("[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]+")


def _print(*lines: Any, file: Any = None) -> None:
    """Texts come from web pages: nothing in them may steer the terminal."""
    for line in lines:
        print(_STEERING.sub(" ", str(line)), file=file, flush=True)


def _show(kind: str, a: dict[str, Any]) -> None:
    if kind == "who":
        _print(f"{a['name']}, {a['job']} ({a['sure']})", a["source"], *([f"But: {a['note']}"] if a.get("note") else []))
    elif kind == "company":
        for name, f in a["facts"].items():
            _print(
                f"{name:11} {f['value']}{' (' + f['said'] + ')' if f.get('said') else ''}  [{f['sure']}]",
            )
            print(" " * 12, end="")
            _print(f["source"])
        for name, link in a["links"].items():
            _print(f"{name:11} {link}")
    elif kind == "signals":
        for i, s in enumerate(a["signals"]):
            if i:
                print()
            _print(
                f"{s['date']}  {s['kind']}  ({s['sure']})", s["what"], *([s["why"]] if s["why"] else []), s["source"]
            )
    else:
        _print(f"You sell: {a['seller']['what']}", f"To: {a['seller']['buyers']}")
        for c in a["companies"]:
            print()
            _print(
                f"{c['company']}  {c['website']}",
                f"{c['date']}  {c['kind']}  ({c['sure']})",
                c["what"],
                c["why"],
                c["source"],
            )
        print("\nThe reason is our conclusion, so read the page before you write.")


def _question(text: str) -> str:
    print(text, end="", file=sys.stderr, flush=True)
    said = sys.stdin.readline()
    if not said:
        raise SumoraError("usage", "Nothing was typed.")
    return said.strip()


def _login() -> None:
    api = Sumora("none")
    email = _question("Your e-mail address: ")
    _print(api.request("POST", "/v1/signup", {"email": email}, needs_key=False)["message"], file=sys.stderr)
    print(f"By going on you accept {HOME}/terms", file=sys.stderr)
    code = "".join(_question("The 6 digits: ").split())
    got = api.request("POST", "/v1/signup/verify", {"email": email, "code": code}, needs_key=False)
    file = key_file()
    file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    file.touch(mode=0o600)
    file.chmod(0o600)
    file.write_text(got["api_key"] + "\n", "utf-8")
    print(
        f"Done. You have ${got['credit_usd']} of credit. The key is in {file}\nTry: sumora who trysumora.com",
        file=sys.stderr,
    )


def _run() -> None:
    asked = argparse.ArgumentParser("sumora", description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter)
    kinds = ["who", "company", "signals", "buyers"]
    asked.add_argument("what", choices=["login", *kinds, "credit", "mcp", "logout"])
    asked.add_argument("website", nargs="*", help="one or more, such as acme.com")
    asked.add_argument("--json", action="store_true", help="for programs: one line of JSON for each website")
    asked.add_argument("--days", type=int, help="signals and buyers: how far back")
    asked.add_argument("--company", default="", help="who: its name, if you know it")
    asked.add_argument("--country", default="", help="who and company: two letters like DE, if you know it")
    asked.add_argument("--fresh", action="store_true", help="look again, take no answer from memory")
    asked.add_argument("--version", "-v", action="version", version=__version__)
    said = asked.parse_args()
    if said.what == "mcp":
        from .mcp import serve

        if sys.stdin.isatty():
            print(
                "This is an MCP server: an app starts it and talks to it. How to add it: https://github.com/Sumora/people-api/tree/main/packages/python#mcp",
                file=sys.stderr,
            )
        return serve()
    if said.what == "login":
        return _login()
    if said.what == "logout":
        return key_file().unlink(missing_ok=True)
    api = Sumora()
    if said.what == "credit":
        a = api.account()
        _print(
            json.dumps(a)
            if said.json
            else f"${a['credit_left_usd']} left, ${a['used_today_usd']} used today. More: {HOME}/app"
        )
        return None
    if not said.website:
        asked.error(f"which website? Like: sumora {said.what} acme.com")
    more: dict[str, Any] = {"fresh": said.fresh}
    if said.what in ("who", "company"):
        more["country"] = said.country
    else:
        more["days"] = said.days
    if said.what == "who":
        more["company"] = said.company
    for website in said.website:
        a = getattr(api, said.what)(website, **more)
        if said.json:
            print(json.dumps(a, ensure_ascii=False), flush=True)
            continue
        if len(said.website) > 1:
            _print(f"{website}:")
        if a["found"]:
            _show(said.what, a)
        else:
            _print(f"Nothing found, nothing charged. {a.get('why') or ''}")
    return None


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    try:
        _run()
    except SumoraError as error:
        _print(error, file=sys.stderr)
        sys.exit(1)
    except (KeyboardInterrupt, BrokenPipeError):
        sys.exit(130)
