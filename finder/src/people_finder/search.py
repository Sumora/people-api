"""Web search: which one is yours to choose. Every service here is asked with a key of your own.

    search = Search("linkup", key)          # or: Search.from_env()
    search.find("who runs acme.com")        # [Result(url, title, text), ...]

To add a service, write one function that turns (key, words, site, most) into a request and one that turns its answer into results,
and put both into SERVICES. Before you use a service behind something of your own, read its terms: several forbid it."""

from __future__ import annotations

import math
import os
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from html import unescape
from typing import Any, NamedTuple
from urllib.parse import urlencode, urlsplit

from . import post

LETTERS = 1_800  # so much of each page is kept


class Result(NamedTuple):
    """One page a search has found."""

    url: str
    title: str
    text: str


Request = tuple[str, dict[str, str], dict[str, Any] | None]


class Service(NamedTuple):
    variable: str  # where from_env looks for the key
    usd: float  # one search, by its public price list
    seen: str  # the day somebody looked
    request: Callable[[str, str, str, int], Request]  # key, words, only on this website, how many
    rows: Callable[[dict[str, Any]], list[tuple[Any, Any, Any]]]


def _linkup(key: str, words: str, site: str, most: int) -> Request:
    """https://docs.linkup.so/pages/documentation/api-reference/endpoint/post-search"""
    body = {"q": words, "depth": "standard", "outputType": "searchResults", "includeImages": False, "maxResults": most}
    return (
        "https://api.linkup.so/v1/search",
        {"Authorization": f"Bearer {key}"},
        {**body, **({"includeDomains": [site]} if site else {})},
    )


def _exa(key: str, words: str, site: str, most: int) -> Request:
    """https://docs.exa.ai/reference/search"""
    body = {"query": words, "type": "auto", "numResults": most, "contents": {"text": {"maxCharacters": LETTERS}}}
    return "https://api.exa.ai/search", {"x-api-key": key}, {**body, **({"includeDomains": [site]} if site else {})}


def _keenable(key: str, words: str, site: str, most: int) -> Request:
    """https://docs.keenable.ai"""
    body = {"query": words, "max_results": most, "mode": "pro", "snippet_max_length": 600, "disable_cards": True}
    return "https://api.keenable.ai/v1/search", {"X-API-Key": key}, {**body, **({"site": site} if site else {})}


def _tavily(key: str, words: str, site: str, most: int) -> Request:
    """https://docs.tavily.com/documentation/api-reference/endpoint/search"""
    body = {"query": words, "max_results": most, "search_depth": "basic"}
    return (
        "https://api.tavily.com/search",
        {"Authorization": f"Bearer {key}"},
        {**body, **({"include_domains": [site]} if site else {})},
    )


def _searxng(key: str, words: str, site: str, most: int) -> Request:
    """https://docs.searxng.org/dev/search_api.html ; `key` is the address of your own SearXNG, with JSON switched on."""
    if urlsplit(key).scheme not in ("http", "https"):
        raise ValueError("the key of searxng is the address of your own one, such as http://localhost:8080")
    return (
        f"{key.rstrip('/')}/search?{urlencode({'q': f'{words} site:{site}' if site else words, 'format': 'json'})}",
        {},
        None,
    )


def _rows(where: str, url: str, title: str, text: str) -> Callable[[dict[str, Any]], list[tuple[Any, Any, Any]]]:
    return lambda said: [
        (row.get(url), row.get(title), row.get(text)) for row in said.get(where) or [] if isinstance(row, dict)
    ]


#: In the order of the alphabet. The prices are what each service's own page said on that day.
SERVICES = {
    "exa": Service("EXA_API_KEY", 0.007, "2026-12-28", _exa, _rows("results", "url", "title", "text")),
    "keenable": Service(
        "KEENABLE_API_KEY", 0.004, "2026-12-28", _keenable, _rows("results", "url", "title", "snippet")
    ),
    "linkup": Service("LINKUP_API_KEY", 0.005, "2026-12-29", _linkup, _rows("results", "url", "name", "content")),
    "searxng": Service("SEARXNG_URL", 0.0, "2026-12-28", _searxng, _rows("results", "url", "title", "content")),
    "tavily": Service("TAVILY_API_KEY", 0.008, "2026-12-28", _tavily, _rows("results", "url", "title", "content")),
}


def _names(said: str) -> list[str]:
    return [one.strip() for one in said.split(",") if one.strip()]


class KeyRefused(Exception):
    """The search does not take this key: it is wrong, not allowed to search, or has no credit left. `model_usd` is what the model had cost by then."""

    model_usd = 0.0


@dataclass
class Search:
    """One service and one key. `count` and `usd` say what was asked so far. A `strict` one raises `KeyRefused` when its key is refused;
    any other goes on without that search. The one `after` it takes over for the rest of the question when it has no credit left or is out of breath; one that is `paid_only` just for whoever has paid."""

    name: str
    key: str = field(repr=False)
    count: int = 0
    usd: float = 0.0
    trouble: str = ""
    strict: bool = False
    after: Search | None = None
    paid_only: bool = False
    price: float | None = None  # of one search, where you pay something else than the price list says
    until: float = math.inf  # after this moment (time.monotonic) nothing is asked any more
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def __post_init__(self) -> None:
        if self.name not in SERVICES:
            raise ValueError(f"the search must be one of {', '.join(SERVICES)}")
        if not self.key.strip():
            raise ValueError(f"{self.name} needs a key")
        self.key = self.key.strip()

    @classmethod
    def from_env(cls, environment: Mapping[str, str] | None = None) -> Search | None:
        """The first service whose key is set; None without any. PEOPLE_FINDER_SEARCH names certain ones, "linkup,exa": the second takes over when the first
        has no credit left. PEOPLE_FINDER_SPARE names one more, only for questions that were paid for. PEOPLE_FINDER_PRICES says what you pay for a search
        if it is not the price list: "linkup=0.004"."""
        found = os.environ if environment is None else environment
        some = {name: _names(found.get(f"PEOPLE_FINDER_{name}", "")) for name in ("SEARCH", "SPARE")}
        if odd := [name for names in some.values() for name in names if name not in SERVICES]:
            raise ValueError(f"PEOPLE_FINDER_SEARCH must be of {', '.join(SERVICES)}, not {odd[0]}")
        prices = {
            one.partition("=")[0]: float(one.partition("=")[2]) for one in _names(found.get("PEOPLE_FINDER_PRICES", ""))
        }
        keys = {name: found.get(its.variable, "").strip() for name, its in SERVICES.items()}
        open_to_all = [name for name in some["SEARCH"] or SERVICES if keys[name]][: len(some["SEARCH"]) or 1]
        chain = [(name, False) for name in open_to_all] + [
            (name, True) for name in some["SPARE"] if keys[name] and name not in open_to_all
        ]
        search = None
        for name, paid_only in reversed(chain):
            search = cls(name, keys[name], after=search, paid_only=paid_only, price=prices.get(name))
        return search

    def copy(self, paid: bool = False) -> Search:
        """The same search with a bill of its own; what is only for those who have paid stays out for all others."""
        after = self.after
        while after and after.paid_only and not paid:
            after = after.after
        return Search(self.name, self.key, strict=self.strict, after=after and after.copy(paid), price=self.price)

    def find(self, words: str, site: str = "", most: int = 10) -> list[Result]:
        """The pages for these words, the best first. Nothing raises: an empty list, and `trouble` says why."""
        said = self.ask(words, site, most)
        if not said:
            return []
        rows = [
            (url, title, text)
            for url, title, text in SERVICES[self.name].rows(said)
            if isinstance(url, str) and url.startswith("http")
        ]
        return [
            Result(url, unescape(str(title or "")), " ".join(str(text or "").split())[:LETTERS])
            for url, title, text in rows[:most]
        ]

    def ask(
        self,
        words: str,
        site: str = "",
        most: int = 10,
        change: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
        seconds: float = 20.0,
        turns: int = 3,
    ) -> dict[str, Any] | None:
        """What the service itself says. It is on the bill from the moment it is sent, and off again when the service refused it."""
        its = SERVICES[self.name]
        self._bill(1)
        try:
            url, headers, body = its.request(self.key, " ".join(words.split())[:380], site, most)
            if change and body is not None:
                body = change(body)
            return post.ask(self.name, url, headers, body, seconds, turns, self.until)
        except (post.Trouble, ValueError) as error:
            self.trouble = str(error)
            status = getattr(error, "status", -1)
            if status:
                self._bill(-1)
            if self.strict and status in (401, 402, 403):
                raise KeyRefused(self.trouble) from None
            if self.after and status in (401, 402, 403, 429):
                its = self.after
                self.name, self.key, self.price, self.after, self.trouble = its.name, its.key, its.price, its.after, ""
                return self.ask(words, site, most, change, seconds, turns)
            return None

    def _bill(self, number: int) -> None:
        with self._lock:
            self.count += number
            self.usd += number * (SERVICES[self.name].usd if self.price is None else self.price)
