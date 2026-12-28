"""From a website to the facts about its company, each with the page that says so.

    finder = Finder.from_env()
    answer = finder.find("acme.com")
    print(answer.facts["what"].value, answer.facts["what"].source)

The way, each step only when it is needed:

    1  its own front page and up to five more: legal page, contact, about, small print; and what they say for programs
    2  one question to the model over the numbered passages, and beside it the official register of its country
    3  one search, when its website cannot be read, or when what it does, its name or its country is still missing;
       none when something else stands there now: a gambling page, an offer of the address, the website of somebody else

What no page proves is left out."""

from __future__ import annotations

import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from whorunsit.find import NotAWebsite, _speaks_of_one, _start
from whorunsit.names import clean, is_known
from whorunsit.removed import registrable
from whorunsit.words import fold

from people_finder.model import Model
from people_finder.post import WHOLE
from people_finder.question import host, names_website
from people_finder.search import KeyRefused, Result, Search
from people_finder.site import SHUT, Memory

from . import check, registers, site
from .check import Fact
from .question import FOUND, ask
from .site import Passage
from .stands import quoted

__all__ = ["Answer", "Finder", "NotAWebsite"]
_log = logging.getLogger("company_finder")

REGISTER_SECONDS = 6.0  # so long we wait for it after the model has answered
NEEDED = ("name", "what", "country")  # without these a search is worth its money
MOST_RESULTS, RESULT_LETTERS = 6, 900  # of a search, and of each page it found
#: They sell such data themselves, put together by programs: no proof of anything.
_SELLERS = re.compile(
    r"contactout|signalhire|lusha\.|leadiq|datanyze|cience\.|selling\.com|visualvisitor|arounddeal|pitchbook|owler|dnb\.com|cbinsights|tracxn|craft\.co|growjo|adapt\.io|seamless\.ai|"
    r"easyleadz|kaspr\.|aeroleads|getprospect|snov\.io|hunter\.io|globaldatabase|stackscan|oppalerts|theorg\.com|cleverly|lead411|salesintel|uplead|wiza\.|clearbit|sitelike|similarweb|semrush|scamadviser|websiteoutlook|whois|domaintools|pinterest|glassdoor|indeed\.",
    re.I,
)
_ONE_COUNTRY = re.compile(
    r"//[^/]+/(?:[a-z]{2}[-_](?!us\b)[a-zA-Z]{2}|(?!en|us)[a-z]{2}/[a-z]{2})(?:/|$)"
)  # /sv-se/, /de/de/: of a company that works in many
#: That a company is gone has to stand there: "Sunday: closed" does not say so.
_GONE = re.compile(
    r"\b(?:(?:permanently|now|has|have|since|definitely) closed|closed (?:down|permanently|for good|its doors)|closed ?(?:in )?(?:19|20)\d\d|shut down|out of business|ceased (?:trading|operations|to)|no longer (?:in business|exist\w*|operat\w*|trad\w*)|"
    r"defunct|dissolved|dissolution|liquidat\w*|liquidazione|likwidacj\w*|bankrupt\w*|insolven\w*|konkurs\w*|faillite|fallimento|upadlosc\w*|in administration|scam\w?|scammers|fraud\w*|betrug\w*|geloscht|radiee|cessata|"
    r"deregistered|struck off|wykreslon\w*)\b"
)
_NO_TEXT = re.compile(r"(?:<[^<>]{0,200}>|[#*\\]|\s)+")  # the marks of a page that a search leaves in
_ORDER = (
    "name",
    "legal_name",
    "what",
    "industry",
    "customers",
    "address",
    "town",
    "country",
    "founded",
    "size",
    "email",
    "phone",
    "register",
)


@dataclass(frozen=True)
class Answer:
    """The facts, or why there are none. `if answer:` asks whether anything was found."""

    website: str
    facts: dict[str, Fact] = field(default_factory=dict)  # a fact that nothing proves is not in here
    links: dict[str, str] = field(default_factory=dict)  # linkedin, x, github: as its own website links them
    why: str = ""  # why nothing was found
    searches: int = 0
    cost_usd: float = 0.0  # by the price lists of the search and of the model
    model_usd: float = 0.0  # so much of it for the model
    seconds: float = 0.0
    trouble: str = (
        ""  # nothing is found, and the model or the search was out of order: ask again, and do not keep this answer
    )

    def __bool__(self) -> bool:
        return bool(self.facts)

    def as_dict(self) -> dict[str, Any]:
        return {
            "website": self.website,
            "found": bool(self),
            "facts": {name: one.as_dict() for name, one in self.facts.items()},
            "links": dict(self.links),
            "why": self.why,
            "searches": self.searches,
            "cost_usd": self.cost_usd,
            "model_usd": self.model_usd,
            "seconds": self.seconds,
            "trouble": self.trouble,
        }


class Finder:
    """One model, and one search if you have a key for one. Can be used by many threads."""

    def __init__(self, model: Model, search: Search | None = None) -> None:
        self.model, self.search = model, search

    @classmethod
    def from_env(cls) -> Finder:
        if not (model := Model.from_env()):
            raise ValueError(
                "a model is needed: set GEMINI_API_KEY (free at aistudio.google.com), or see people_finder/model.py for others"
            )
        return cls(model, Search.from_env())

    def find(self, website: str, country: str = "", search: Search | None = None, use_search: bool = True) -> Answer:
        """What is known of the company with this website? `country` helps to find the right register; `search` is another one for this question only;
        `use_search=False` reads nothing but the company's own website and official registers. Raises `NotAWebsite` when `website` is none."""
        name = _start(website).host.removeprefix("www.")
        mine = search or (self.search and self.search.copy()) if use_search else None
        run = _Run(name, " ".join(country.split())[:60], self.model.copy(), mine)
        try:
            return run.answer()
        except KeyRefused as error:
            error.model_usd = run.model.usd
            raise
        except (
            Exception
        ) as error:  # a page may always be stranger than we thought: then there is no answer, and nobody keeps it
            _log.error("a question broke the finder: %s", type(error).__name__)
            return run.say({}, site.Own(name), "", "the finder broke on this one")
        finally:
            run.pool.shutdown(wait=False, cancel_futures=True)


class _Run:
    """One question."""

    def __init__(self, website: str, country: str, model: Model, search: Search | None) -> None:
        self.website, self.country, self.model, self.search = website, country, model, search
        self.began, self.reader, self.pool = time.monotonic(), Memory(), ThreadPoolExecutor(7)
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    def answer(self) -> Answer:
        own = site.read(self.website, self.reader, self.pool)
        facts: dict[str, Fact] = {}
        why = own.why
        if own.moved:
            why = f"the address leads on to {own.landed}, and nothing there names it"
        elif own.passages:
            facts, why = self._from_its_own(own)
        if self.search and not own.gone and any(one not in facts for one in NEEDED):
            more, closed = self._searched(facts, own, why)
            town = str(facts["town"].value) if "town" in facts else ""
            if "address" not in facts and "address" in more and town and not quoted(town, str(more["address"].value)):
                del more["address"]  # never the street of one place with the town of another
            facts, why = {**more, **facts}, closed or why
        return self.say(facts, own, why)

    def _from_its_own(self, own: site.Own) -> tuple[dict[str, Fact], str]:
        looking = self.pool.submit(registers.look, self.website, own.called, own.reads, self.country)
        said = ask(self.model, self._head(own), own.passages)
        if said and said["state"] == "empty":
            own.unclear = True
            return {}, "its website is empty, for sale or a template that nobody has filled in"
        if said and said["state"] == "other":
            own.gone = True
            return {}, "what stands on this address now does not belong to a company of this name"
        facts = check.checked(said or {}, own.passages, self.website)
        if box := check.mailbox(own.passages, self.website, _names(facts)):
            facts["email"] = box
        official = registers.theirs(
            site._wait(looking, REGISTER_SECONDS) or [], self.website, [own.called, *_names(facts)]
        )
        placed = bool({"address", "town"} & facts.keys())  # never the street of one place with the town of another
        for name, one in official.items():
            if name == "register" or (name not in facts and not (placed and name in ("address", "town"))):
                facts[name] = one
        return facts, "" if said else "the model gave no answer"

    def _head(self, own: site.Own | None = None) -> str:
        lines = [f"The website asked for: {self.website}"]
        if own and own.landed and not site.same_house(own.landed, self.website):
            lines.append(f"It leads on to {own.landed}")
        if self.country:
            lines.append(f"Whoever asks says that the company is in: {self.country}")
        return "\n".join(lines)

    def _searched(self, facts: dict[str, Fact], own: site.Own, why: str) -> tuple[dict[str, Fact], str]:
        """What other pages say, as far as they speak of this very company; or that it is gone."""
        assert self.search
        known = [str(facts[one].value) for one in ("name", "town") if one in facts]
        words = " ".join(
            one for one in known if not (clean(one) and is_known(one))
        )  # a firm may be called like its owner, and we never search for people
        shown = self._of_it(self.search.find(f"{words} {self.website} company: what it does, address, about"), own)
        if not shown:
            return {}, ""
        head = (
            self._head()
            + "\nThe passages are from a web search: use only what they say of the company with this website."
        )
        said = (
            ask(self.model, f"{head} That website itself could not be used: {why}." if why else head, shown, FOUND)
            or {}
        )
        if said.get("state") == "closed" and not facts and any(_GONE.search(fold(one.text)) for one in shown):
            return {}, "other pages say that this company has closed, or that it was a fraud"
        found = check.checked(said, shown, self.website)
        if box := check.mailbox([one for one in shown if one.theirs], self.website, _names(found)):
            found["email"] = box
        return found, ""

    def _of_it(self, results: list[Result], own: site.Own) -> list[Passage]:
        """The pages that print the address of the website, its own first: one that has only the name may mean a namesake."""
        label = site.label_of(self.website)
        spelled = {self.website, f"{label}.{self.website.partition('.')[2]}"}
        shown = []
        for one in results:
            text, theirs = _NO_TEXT.sub(" ", f"{one.title} | {one.text}"), site.same_house(one.url, self.website)
            if (
                SHUT.search(host(one.url))
                or _SELLERS.search(host(one.url))
                or not (theirs or any(names_website(one, text) for one in spelled))
            ):
                continue
            if (own.unclear and not theirs) or (theirs and (own.useless or site.only_a_script(text))):
                continue
            several_countries = theirs and _ONE_COUNTRY.search(one.url) and len(self.website.rpartition(".")[2]) > 2
            shown.append(
                Passage(
                    one.url,
                    "branch" if several_countries else "search",
                    _shown(text, self.website),
                    theirs and not own.moved,
                )
            )
        return sorted(shown, key=lambda one: not one.theirs)[:MOST_RESULTS]

    def say(self, facts: dict[str, Fact], own: site.Own, why: str, trouble: str = "") -> Answer:
        domains = {registrable(self.website), registrable(own.landed or self.website)}
        facts = {
            name: facts[name]
            for name in _ORDER
            if name in facts
            and not (isinstance(facts[name].value, str) and _speaks_of_one(str(facts[name].value), domains))
        }
        if not {"name", "legal_name", "what"} & facts.keys() or len(facts) < 2:
            facts = {}  # a town without a company, or a name that anybody can read off the address
        spent = self.model.usd + (self.search.usd if self.search else 0)
        return Answer(
            website=self.website,
            facts=facts,
            links=own.links if facts and not own.moved else {},
            why="" if facts else why or "no page that we could read says what the company does",
            searches=self.search.count if self.search else 0,
            cost_usd=round(spent, 6),
            model_usd=round(self.model.usd, 6),
            seconds=round(time.monotonic() - self.began, 2),
            trouble="" if facts else trouble or self.model.trouble or (self.search.trouble if self.search else ""),
        )


def _shown(text: str, website: str) -> str:
    """The beginning of a page, and the place that names the website."""
    if len(text) <= RESULT_LETTERS:
        return text
    at = text.lower().find(website)
    if at < RESULT_LETTERS:
        return text[:RESULT_LETTERS]
    return f"{text[: RESULT_LETTERS - 350]} ... {text[max(0, at - 200) : at + 150]}"


def _names(facts: dict[str, Fact]) -> list[str]:
    return [str(facts[one].value) for one in ("name", "legal_name") if one in facts]
