"""From a website to whoever runs the company.

    finder = Finder.from_env()
    answer = finder.find("acme.com")
    print(answer.name or answer.why)

The way, each step only when the one before has not settled it:

    1  one search, and beside it the company's front page and up to three more of its own
    2  what the company is called and where it is, and one search with that
    3  its own website page by page, official registers, and the two best pages the searches point to

Without a search there is only the company's own website and the registers."""

from __future__ import annotations

import logging
import time
from collections.abc import Iterable
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as TooSlow
from dataclasses import asdict, dataclass
from typing import Any, TypeVar

from whorunsit.find import NotAWebsite, _start
from whorunsit.removed import is_removed

from . import site
from .model import Model
from .parked import BROKEN
from .post import WHOLE
from .question import LIKELY, NOBODY, WEAK, Company, Pick, bare, half, is_own, level, pick, stands, tells, who
from .search import KeyRefused, Result, Search

__all__ = ["Answer", "Finder", "NotAWebsite"]
T = TypeVar("T")
_log = logging.getLogger("people_finder")

# How long we wait: for the first pages of its website, for the whole website, for other pages.
QUICK_SECONDS, SITE_SECONDS, OPEN_SECONDS = 4.0, 25.0, 8.0

#: How the top person of a company is called there, by the ending of the address. Yours is missing, or wrong? Send a pull request.
BOSS = {
    "de": "Geschäftsführer Inhaber",
    "at": "Geschäftsführer Inhaber",
    "ch": "Geschäftsführer Inhaber",
    "fr": "gérant dirigeant président",
    "it": "titolare amministratore delegato",
    "es": "gerente propietario director general",
    "pl": "prezes właściciel",
    "cz": "jednatel majitel",
    "sk": "konateľ majiteľ",
    "hu": "ügyvezető tulajdonos",
    "nl": "eigenaar directeur",
    "be": "zaakvoerder gérant",
    "se": "vd ägare",
    "dk": "direktør ejer",
    "no": "daglig leder eier",
    "fi": "toimitusjohtaja",
    "pt": "gerente sócio",
    "br": "sócio administrador diretor",
    "ro": "administrator director general",
    "hr": "direktor vlasnik",
    "si": "direktor lastnik",
    "rs": "direktor vlasnik",
    "tr": "genel müdür kurucu",
    "ru": "генеральный директор",
    "ua": "директор засновник",
    "gr": "διευθύνων σύμβουλος",
    "jp": "代表取締役 社長",
    "kr": "대표이사",
    "cn": "总经理",
    "il": 'מנכ"ל',
    "mx": "director general dueño",
    "ar": "gerente dueño",
    "cl": "gerente general",
    "co": "gerente general",
    "pe": "gerente general",
}


@dataclass(frozen=True)
class Answer:
    """Who it is, or why there is nobody. `if answer:` asks whether somebody was found."""

    website: str
    company: str = ""
    name: str = ""
    job: str = ""
    level: str = NOBODY  # sure, likely, nobody
    source: str = ""  # the page that says so
    sources: tuple[dict[str, str], ...] = ()  # and others that name the same person
    doubt: str = ""
    why: str = ""  # why nobody is named
    searches: int = 0
    cost_usd: float = 0.0  # by the price lists of the search and of the model
    model_usd: float = 0.0  # so much of it for the model
    seconds: float = 0.0
    step: str = ""  # where it was settled: 1, 2, 3
    trouble: str = (
        ""  # nobody is named, and the model or the search was out of order: ask again, and do not keep this answer
    )

    def __bool__(self) -> bool:
        return bool(self.name)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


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

    def find(
        self, website: str, company: str = "", country: str = "", search: Search | None = None, use_search: bool = True
    ) -> Answer:
        """Who runs the company with this website? `search` is another one for this question only; `use_search=False` reads nothing but the company's
        own website and official registers. Raises `NotAWebsite` when `website` is none, and `KeyRefused` when a `strict` search does not take its key."""
        name = _start(website).host.removeprefix("www.")
        mine = search or (self.search and self.search.copy()) if use_search else None
        run = _Run(name, " ".join(company.split())[:120], " ".join(country.split())[:60], self.model.copy(), mine)
        try:
            return run.answer()
        except KeyRefused as error:
            error.model_usd = run.model.usd
            raise
        finally:
            run.pool.shutdown(wait=False, cancel_futures=True)


class _Run:
    """One question."""

    def __init__(self, website: str, company: str, country: str, model: Model, search: Search | None) -> None:
        self.website, self.given, self.country, self.model, self.search = website, company, country, model, search
        self.began, self.reader, self.pool = time.monotonic(), site.Memory(), ThreadPoolExecutor(6)
        self.results: list[Result] = []
        self.empty = ""  # why its website does not say whose it is: then the name of the company proves nothing
        self.model.until = self.began + WHOLE
        if self.search:
            self.search.until = self.began + WHOLE

    def answer(self) -> Answer:
        if not self.search:
            its = site.front(self.website, self.reader)
            self.empty = its.empty
            return self._say(self._own_website(its), "3")
        boss = BOSS.get(self.website.rpartition(".")[2], "")
        named = f"{self.given} ({self.website}) {self.country}".strip() if self.given else self.website
        fronts: list[site.Front] = []
        reading = self.pool.submit(site.quick, self.website, self.reader, QUICK_SECONDS, fronts.append)
        wide = self.pool.submit(
            self.search.find, f"who runs {named} {boss} CEO owner founder managing director"
        ).result()[:8]
        own = _wait(reading, QUICK_SECONDS + 2 - (time.monotonic() - self.began), [])
        its = fronts[-1] if fronts else site.Front()
        if not its.about and its.empty in ("", BROKEN):  # it cannot be read: perhaps the search knows its pages
            own = self.search.find(f"{boss} CEO founder owner managing director team about", self.website)[:5]
        self.results = _once(own, wide)
        if its.empty == BROKEN:
            still = [one.url for one in self.results if is_own(one, self.website)][:2]
            if still and _wait(self.pool.submit(site.answers, still, self.reader), QUICK_SECONDS, True):
                its = site.Front()
        self.empty = its.empty
        shown = [one for one in self.results if tells(one, self.website)] if its.empty else self.results
        naming = self.pool.submit(who, self.model, self.website, self.given or its.called, its.about[:900], shown)
        first = self._pick(self._head(its), self.results, 700)
        if first and first.settled:
            return self._say(first, "1")
        company = naming.result()
        if self.given or self.country:
            company = Company(self.given or company.name, company.town, self.country or company.country, company.words)

        words = " ".join(company.words)
        more = [self.search.find(f"{company.name} {company.town} {company.country} {words} {self.website}", most=14)]
        self.results = _once(own[:4], *more, wide)
        head = self._head(its, company)
        third = self._pick(head, self.results, company=company)
        if third and third.name and third.sure != WEAK:
            return self._say(third, "2", company)
        return self._deep(head, its, company, next((one for one in (third, first) if one and one.name), third))

    def _deep(self, head: str, its: site.Front, company: Company, best: Pick | None) -> Answer:
        """Its own website page by page, and beside it the pages the searches point to."""
        opening = self.pool.submit(
            site.opened, self.results, company.name, self.website, self.reader, tell=bool(self.empty)
        )
        own = _wait(self.pool.submit(self._own_website, its), SITE_SECONDS, Pick())
        if own.settled:
            return self._say(own, "3", company)
        if own.name:
            head += f"\nThe company's own website names {own.name}, {own.job} (not certain). Keep this person unless a source shows a newer or higher one."
        if more := _wait(opening, OPEN_SECONDS, []):
            there = {one.url for one in more}
            last = self._pick(head, [*more, *[one for one in self.results if one.url not in there][:8]], 1_500, company)
            if last and last.name:
                return self._say(last, "3", company)
        if own.name:
            own.sure = LIKELY
            return self._say(own, "3", company)
        return self._say(best, "3", company)

    def _own_website(self, its: site.Front) -> Pick:
        if its.empty:
            return Pick(doubt=its.empty)
        found, about = site.own_pages(self.website, self.reader)
        if not found:
            return Pick(doubt="the website cannot be read" if not its.about else "its pages name nobody")
        self.results = self.results or found
        head = (
            f"Website: {self.website}\nIts front page says: {about}\nThe results below are pages of the company's own website, and an official register where it "
            "says so. If no top job is named: in a small company the founder, the owner or the one person the site is about counts, with sure = likely. "
            "A register's managing director counts."
        )
        return self._pick(head, found, 1_500) or Pick(doubt="the model gave no answer")

    def _head(self, its: site.Front, company: Company | None = None) -> str:
        lines = [f"Website: {self.website}"]
        if company or self.given:
            lines.append(
                f"Company: {company.name}, {company.town} {company.country}"
                if company
                else f"Company: {self.given}, {self.country}"
            )
        if its.about:
            lines.append(f"Its front page says: {its.about[:900]}")
        if its.landed and self.website.partition(".")[0] not in its.landed:
            lines.append(f"The address leads on to {its.landed}")
        if its.empty:
            lines.append(
                f"Nothing can be learned from the website itself: {its.empty}. A company of the same name may be somebody else: "
                f"a result is about this company only if it, or another result about the same company in the same place, shows {self.website}."
            )
        return "\n".join(lines)

    def _pick(
        self, head: str, results: list[Result], letters: int = 450, company: Company | None = None
    ) -> Pick | None:
        return pick(self.model, self.website, head, results, letters, company, self.empty) if results else None

    def _say(self, found: Pick | None, step: str, company: Company | None = None) -> Answer:
        found = found or Pick(
            doubt=self.model.trouble or (self.search.trouble if self.search else "") or "no page names anybody"
        )
        how, name = level(found), found.name
        why = ""
        if how == NOBODY or half(name):
            how, why = (
                NOBODY,
                "somebody was named, but not surely enough" if name else found.doubt or "no page names anybody",
            )
            if self.empty:
                why = f"{self.empty}, and no page that names it says who runs it"
        elif is_removed(name, self.website):
            how, why = NOBODY, "whoever runs it asked not to be named here"
        shown = how != NOBODY
        others = [
            one for one in self.results if shown and one.url != found.url and stands(name, f"{one.title} {one.text}")
        ]
        return Answer(
            website=self.website,
            company=self.given or (company.name if company else ""),
            name=name if shown else "",
            job=found.job if shown else "",
            level=how,
            source=found.url if shown else "",
            sources=tuple({"url": one.url, "title": one.title} for one in others[:4]),
            doubt=found.doubt if shown else "",
            why=why,
            searches=self.search.count if self.search else 0,
            cost_usd=round(self.model.usd + (self.search.usd if self.search else 0), 6),
            model_usd=round(self.model.usd, 6),
            seconds=round(time.monotonic() - self.began, 2),
            step=step,
            trouble="" if shown else self.model.trouble or (self.search.trouble if self.search else ""),
        )


def _once(*lists: Iterable[Result]) -> list[Result]:
    found: dict[str, Result] = {}
    for some in lists:
        for one in some:
            found.setdefault(bare(one.url), one)
    return list(found.values())


def _wait(future: Future[T], seconds: float, instead: T) -> T:
    """What came in time. A page that breaks the reader costs an answer, never the question."""
    try:
        return future.result(timeout=max(0.05, seconds))
    except TooSlow:
        return instead
    except Exception as error:
        _log.error("a page broke the reader: %s", type(error).__name__)
        return instead
