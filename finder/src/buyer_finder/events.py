"""One event at one company, on its way from a headline to the pool.

Story   what a headline or a register tells, not yet checked
Event   what stands in the pool: checked once for everybody. Its texts name no person; the address of its page can"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, fields
from datetime import date
from typing import Any

from signal_finder.days import given
from signal_finder.web import Found

from . import names, trades

KINDS = ("funding", "launch", "expansion", "leadership", "partnership", "customer", "acquisition", "approval", "hiring", "rebrand", "other")  # fmt: skip


@dataclass
class Story:
    """What somebody says has happened. Its texts hold no person's name, for it is kept until it is checked."""

    company: str
    what: str
    kind: str
    url: str
    title: str = ""
    text: str = ""  # what the search or the register shows of it, forgotten after the check
    day: str = ""
    land: str = ""
    site: str = ""  # its website, as somebody has it: one to try, no proof
    firm: str = ""  # the official register that says so

    @property
    def id(self) -> str:
        """Of one company and one kind of event only one is kept, however many pages tell it."""
        return f"{names.key(self.company)}:{self.kind}"

    @property
    def page(self) -> Found:
        return Found(self.url, self.title, self.text, given(self.day))

    def as_dict(self) -> dict[str, str]:
        return {"id": self.id, **asdict(self)}

    @classmethod
    def of(cls, one: Any) -> Story | None:
        """What was kept, back again. None when it is no story."""
        if not isinstance(one, dict) or not all(isinstance(one.get(name), str) for name in ("company", "what", "url")):
            return None
        its = {it.name: str(one.get(it.name) or "") for it in fields(cls)}
        return cls(**its) if its["kind"] in KINDS and names.key(its["company"]) else None


@dataclass
class Event:
    """One row of the pool."""

    id: str
    company: str
    website: str
    does: str  # what the company does, in a few words
    for_whom: str
    industry: str
    size: str
    stage: str
    land: str  # where the company is
    where: str  # the country in which it happens
    town: str
    kind: str
    post: str  # the leading post that has a new holder
    what: str  # what happened, one sentence that begins with the company's name
    plans: str  # what the page itself says it is for
    needs: list[str] = field(default_factory=list)  # what the event itself brings, the first first
    done: str = ""  # what is there already, or given to somebody
    day: str = ""  # on which it first became public
    source: str = ""
    title: str = ""
    sure: str = "likely"  # sure, likely
    pages: int = 1  # so many websites tell it

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def of(cls, one: Any) -> Event | None:
        """A row of the pool, back again. None when something is missing."""
        if not isinstance(one, dict):
            return None
        its = {it.name: one[it.name] for it in fields(cls) if one.get(it.name) is not None}
        if isinstance(its.get("needs"), str):
            its["needs"] = [word for word in its["needs"].split(",") if word]
        try:
            event = cls(**its)
        except TypeError:
            return None
        good = event.id and event.company and event.website and event.what and event.source and given(event.day)
        return event if good and event.kind in KINDS else None

    @property
    def usual(self) -> set[str]:
        return trades.usual(self.kind, self.stage, self.industry, self.post)

    @property
    def date(self) -> date:
        its = given(self.day)
        assert its
        return its
