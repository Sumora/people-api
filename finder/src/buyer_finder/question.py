"""What the model is asked for one seller.

    understand(...)   its own website: what it sells, to whom, where, and what has to happen at somebody so that they need it now
    choose(...)       of the events in the pool that could fit: which would an old hand at this seller call about?
    judge(...)        each of these by itself: a possible customer? does the need follow from the event? and the reason in one sentence

The events have been checked before anybody asked, so here it is only about the seller. Whatever the model says is checked in code."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import asdict, dataclass, fields
from typing import Any

from people_finder.model import Model
from signal_finder.days import said
from signal_finder.question import numbers_in, sentence, tidy

from .events import KINDS, Event
from .facts import DATA, TEXT, many, one_of, shape, some
from .trades import INDUSTRIES, NEEDS, SIZES, listed

MOST_OCCASIONS = 4
MOST_CHOSEN = 14

UNDERSTAND = f"""You read a company's website and say who buys from it, and what has to happen at somebody so that they need it now. Plain, concrete words, in English. Only what the text supports. {DATA}

name: the company's everyday name.
what: one plain sentence of at most 20 words: what it sells and for whom. No slogans.
sells_to: "companies" when companies or other organisations are among its customers, "people" when only private people buy it, "unclear" when the text does not say what is sold.
buyers: what kind of organisation buys it: industries, size and place, at most 25 words. As narrow as the website itself is: who only works for biotech has biotech buyers.
never: who looks close and never buys it: whoever sells the same, whoever has it done by its own people, at most 25 words.
reach: how far away its customers can be. "town" when its people have to come by, as for cleaning, moving, repairs or meals, and it names no more than one town or region. "countries" when it is bound to one or a few countries, by language, law, licence or because its people come by: most recruiters, builders, accountants, lawyers, agencies for local work. "world" when software, machines, goods or work over the internet can be bought from anywhere, or when it has offices or customers in many countries. Software for pay, tax or staff files is bound to the countries whose law it knows, those of its customers and offices. Its own address alone binds it to nothing.
lands: two-letter codes of the countries of its customers when reach is "countries" or "town", at least that of its own; "EU" for all of the European Union. Empty for "world".
homes: two-letter codes of the countries where it has offices, branches, warehouses or a phone number, its own address first. Empty when the text names none.
place: the town or region when reach is "town"; else empty.
least: the smallest buyer that is worth its while, by its prices, its named customers and its words, in at most 10 words: "a start-up with its first money", "a company of 50 people", "a group with thousands of staff".
sizes: the usual sizes of its customers: "small" (under 50 people), "middle" (to 1000), "large" (to 10,000), "giant" only when it names world-known companies as customers.
needs: which of these words say what it sells, the main one first, one to three, copied as they stand: {listed(NEEDS)}.
industries: which of these its buyers belong to, when the website itself is made for certain trades: {", ".join(INDUSTRIES)}. Empty when any trade buys it.
kinds: which kinds of events make a buyer need it, the strongest first, two to five. "funding" only for what new money is usually spent on first (leaders and staff, accounts, insurance, law, press, brand and growth work, proof of security, tools for makers of software, trials) and never for others. "launch" only when it lives from launches, as press agencies do. "leadership" only when the new holder of a certain post buys it.
posts: when "leadership" is among them, the posts, at most three, such as "chief marketing officer"; else empty.
narrow: "yes" when its buyers are of one small trade or one town, of which general news seldom tells: makers of tablets, dentists of one county; else "no".
occasions: {MOST_OCCASIONS} DIFFERENT events that become public when they happen to ONE buyer, and after which this buyer has to get exactly this within weeks. Good or neutral events only, such as newspapers tell of one company by name. Ask of each: what must the company do next, and is that the very thing this seller sells? For each:
  event: 3 to 6 words.
  need: what the buyer has to get next, in the words of what this seller sells, at most 14 words.
  query: 5 to 12 words that such news would have in its headline, whoever the buyer is: the kind of buyer, what happened, and the country or town if the seller is bound to one. It never says what the company needs afterwards or what the seller sells."""

CHOOSE = f"""You have sold for this seller for twenty years. {DATA} You go through fresh events at companies and mark those that deserve a closer look: a strict colleague checks each of them afterwards, so mark whoever could well be somebody to call this week, and leave out only what is surely wrong:
- a company of a trade, size or place that does not buy from this seller;
- one that itself sells what the seller sells, or does that work for others;
- an event after which nobody needs this very thing within weeks: what new money is usually spent on first counts as a need, growth alone does not;
- something that is done already.
Prefer the events that bring the need by themselves, and the companies that look most like the seller's customers.
good: the numbers, the best first, at most {MOST_CHOSEN}. An empty list is right only when all are surely wrong."""

JUDGE = f"""You check, for a seller, whether companies in the news are really somebody to call this week. {DATA} Be strict: a wrong name costs the seller's trust, a missing one costs nothing. The news has been checked and is true. For each number answer in this order:
next: what this company itself has to do, hire or buy in the next weeks because of this event, by its trade and by what the news names, at most 16 words. Name the very people, things or services: a new plant needs workers, machines and cleaning; money for a trial needs doctors and centres.
buyer: "yes" when a company of this trade, size, age and place buys what the seller sells, from outside; "rival" when it sells the same or does the same work for others as a service; "own" when companies of this trade have their own people for exactly this, because it is their trade; "giant" when it is far bigger and more settled than the seller's customers, a maker of aircraft or a world bank for a seller of middle size; "small" when it is smaller or poorer than the smallest buyer that is worth the seller's while; "trade" when it is of another industry than the seller works for, also when the words sound alike (software for hospitals is no maker of medicines), or when its product is not of the kind that the seller's goods are made for (heavy steel pipes on light conveyors, a maker of animal vaccines for security papers that software firms need, shop assistants from a finder of warehouse workers); "place" when it needs this where the seller does not work: for whatever is done on the spot or bound to a country, the place of the event counts, not the head office; and a small firm that stays in one country buys seldom from a seller without any office on that continent.
need: compare "next" with what the seller sells, word by word.
"direct": this event itself makes the company get this very thing: a signed lease brings fitting out, cleaning and a move; a first product approved brings its sales team; a new country brings its language, staff and law.
"likely": the news itself names a use of the money, a plan or a gap that this seller fills; or it is the usual first step of a company of this age after exactly this event, such as proof of security, a board's insurance or outside accounts after the first large round.
"stretched": the only link is growth, support, scale or a new boss as such; it could be said of any company at any time; something else has to happen first; or an addition to something the company has had for long is taken for a first one.
"other": the event makes it need something else: other jobs than those the seller fills, another product; software for staff files finds nobody to hire.
"has": it must already have it for this to have happened, or the news shows it as done or given to somebody. A post that has just been filled needs no search any more, an approval that is granted or asked for needs no adviser for it any more, an office that is open needs no fitting out and a plant that is inaugurated has its machines, but both need cleaning, staff, meals, cover and software from now on; a new name or look that is shown was made by somebody already, website and all: whoever makes brands and websites comes too late.
why: for the seller, one plain sentence of 10 to 26 words that begins with "It" and says what the company needs now and why this event brings it: "It needs its second office in Leeds fitted out before the move in spring." The need has to be a thing that the seller sells, in plain words, and it has to come from THIS event. The reader has just read the news, so do not tell it again. Only facts from the news, numbers in digits as they stand there. No name of a person, no praise, no sales words, nothing as vague as "to support its growth"."""

_SELLER = shape(
    name=TEXT,
    what=TEXT,
    sells_to=one_of("companies", "people", "unclear"),
    buyers=TEXT,
    never=TEXT,
    reach=one_of("town", "countries", "world"),
    lands=many(TEXT, 12),
    homes=many(TEXT, 12),
    place=TEXT,
    least=TEXT,
    sizes=many(one_of(*SIZES), 4),
    needs=many(TEXT, 4),
    industries=many(TEXT, 8),
    kinds=many(one_of(*KINDS), 6),
    posts=many(TEXT, 3),
    narrow=one_of("yes", "no"),
    occasions=many(shape(event=TEXT, need=TEXT, query=TEXT), MOST_OCCASIONS + 1),
)
_GOOD = shape(good=many({"type": "INTEGER"}, MOST_CHOSEN))
_JUDGED = shape(
    companies=many(
        shape(
            number={"type": "INTEGER"},
            next=TEXT,
            buyer=one_of("yes", "rival", "own", "giant", "small", "trade", "place"),
            need=one_of("direct", "likely", "stretched", "other", "has"),
            why=TEXT,
        ),
        MOST_CHOSEN,
    )
)
#: The countries of the European Union.
_UNION = tuple(re.findall("..", "ATBEBGHRCYCZDKEEFIFRDEGRHUIEITLVLTLUMTNLPLPTROSKSIESSE"))
STRENGTH = {"direct": 3, "likely": 2}


@dataclass(frozen=True)
class Occasion:
    """An event after which somebody needs what the seller sells."""

    event: str
    need: str
    query: str


@dataclass(frozen=True)
class Selling:
    """What the seller's own website says."""

    name: str
    what: str
    sells_to: str
    buyers: str
    never: str
    least: str
    place: str
    lands: tuple[str, ...]  # empty for the whole world
    homes: tuple[str, ...]  # where it has offices, as far as its website says
    sizes: tuple[str, ...]
    needs: tuple[str, ...]  # the main one first
    industries: tuple[str, ...]  # empty for all
    kinds: tuple[str, ...]
    posts: tuple[str, ...]
    narrow: bool
    occasions: tuple[Occasion, ...]

    @property
    def head(self) -> str:
        where = self.place or ", ".join(self.lands) or "the whole world"
        offices = "" if self.place or not self.homes else ". It has offices in: " + ", ".join(self.homes)
        return (
            f"SELLER: {self.name}. It sells: {self.what}\nWho buys it: {self.buyers}\nThe smallest buyer that is worth its while: {self.least}\nWho never buys it: {self.never}\nIt works in: {where}{offices}\n"
            "What makes somebody need it: " + "; ".join(f"{one.event} ({one.need})" for one in self.occasions)
        )

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def of(cls, one: Any) -> Selling | None:
        """What was kept of an earlier question, back again. None when it is from another time or shape."""
        if not isinstance(one, dict) or {it.name for it in fields(cls)} != set(one):
            return None
        try:
            its = {name: tuple(value) if isinstance(value, list) else value for name, value in one.items()}
            its["occasions"] = tuple(Occasion(**it) for it in one["occasions"])
            return cls(**its)
        except (TypeError, KeyError):
            return None


def understand(model: Model, website: str, text: str) -> Selling | None:
    """None when the model gave no answer."""
    found = model.ask(UNDERSTAND, f"Website: {website}\n\n{text}", _SELLER, most=1_500)
    if not found:
        return None
    its = {word: tidy(found[word]) for word in ("name", "what", "sells_to", "buyers", "never", "least")}
    lands = () if found["reach"] == "world" else _codes(found["lands"])
    occasions = [
        Occasion(*(tidy(one.get(word)) for word in ("event", "need", "query")))
        for one in some(found["occasions"])
        if isinstance(one, dict) and one.get("query")
    ]
    kinds = [one for one in some(found["kinds"]) if one in KINDS]
    posts = tuple(tidy(one) for one in some(found["posts"]) if tidy(one))
    if not posts:
        kinds = [one for one in kinds if one != "leadership"]
    return Selling(
        **its,
        place=tidy(found["place"]) if found["reach"] == "town" else "",
        lands=lands,
        homes=_codes(found["homes"]),
        sizes=tuple(dict.fromkeys(one for one in some(found["sizes"]) if one in SIZES)) or SIZES[:3],
        needs=tuple(dict.fromkeys(one for one in map(tidy, some(found["needs"])) if one in NEEDS))[:3],
        industries=tuple(dict.fromkeys(one for one in map(tidy, some(found["industries"])) if one in INDUSTRIES)),
        kinds=tuple(dict.fromkeys(kinds)),
        posts=posts if "leadership" in kinds else (),
        narrow=found["narrow"] == "yes",
        occasions=tuple(occasions[:MOST_OCCASIONS]),
    )


def _codes(words: Any) -> tuple[str, ...]:
    """Two-letter codes of countries, each once."""
    some_of = [str(one).strip().upper() for one in some(words)]
    codes = [it for one in some_of for it in (_UNION if one in ("EU", "EUROPE") else ({"UK": "GB"}.get(one, one),))]
    return tuple(dict.fromkeys(one for one in codes if re.fullmatch("[A-Z]{2}", one)))


def _line(one: Event, long: bool = False) -> str:
    where = ", ".join(it for it in (one.town if long and one.where == one.land else "", one.land) if it)
    told = f"{one.company}: {one.does}, for {one.for_whom or 'anybody'}; {one.industry}; {one.size}, {one.stage}; {where or 'place unknown'}. {said(one.date)}: {one.what}"
    if one.where != one.land and one.where:
        told += f" The place of the event: {', '.join(it for it in (one.town, one.where) if it)}."
    if one.plans:
        told += f" It plans: {one.plans}"
    if long and one.done:
        told += f" Done already: {one.done}."
    return told


def choose(model: Model, selling: Selling, events: Sequence[Event]) -> list[Event] | None:
    """Those worth a closer look, the best first. None without an answer."""
    if not events:
        return []
    shown = "\n".join(f"[{number}] {_line(one)}" for number, one in enumerate(events, 1))
    found = model.ask(CHOOSE, f"{selling.head}\n\nEVENTS:\n{shown}", _GOOD, most=200)
    if found is None:
        return None
    numbers = [one for one in some(found["good"]) if isinstance(one, int) and 0 < one <= len(events)]
    return [events[number - 1] for number in dict.fromkeys(numbers)][:MOST_CHOSEN]


@dataclass(frozen=True)
class Verdict:
    """What the closer look says of one company for this seller. `strength` 0: it is not named, and `why` says why not."""

    strength: int
    why: str


def judge(model: Model, selling: Selling, events: Sequence[Event]) -> dict[str, Verdict]:
    """A verdict for each of these events by its id; whoever is missing got none."""
    if not events:
        return {}
    shown = "\n\n".join(f"[{number}] {_line(one, True)}" for number, one in enumerate(events, 1))
    found = model.ask(JUDGE, f"{selling.head}\n\n{shown}", _JUDGED, most=2_400, think="LOW")
    verdicts: dict[str, Verdict] = {}
    for one in some((found or {}).get("companies")):
        number = one.get("number") if isinstance(one, dict) else 0
        if isinstance(number, int) and 0 < number <= len(events):
            verdicts.setdefault(events[number - 1].id, _verdict(one, events[number - 1], selling))
    return verdicts


def _verdict(one: dict[str, Any], event: Event, selling: Selling) -> Verdict:
    why = sentence(tidy(one.get("why")))
    if one.get("buyer") != "yes":
        return Verdict(0, f"no buyer: {one.get('buyer')}")
    if one.get("need") not in STRENGTH:
        return Verdict(0, f"the need is {one.get('need')}: {tidy(one.get('next'))[:120]}")
    known = numbers_in(
        f"{_line(event, True)} {event.title} {event.website} {selling.what} {' '.join(it.need for it in selling.occasions)}"
    )
    if len(why) < 20 or any(number not in known for number in numbers_in(why)):
        return Verdict(0, "its reason has a number that stands nowhere")
    return Verdict(STRENGTH[one["need"]], why)
