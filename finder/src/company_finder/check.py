"""What of the model's answer is believed: only what stands in a passage that we really have. Each check gives the fact with the page that proves it, or nothing.

    facts = checked(said, passages, "acme.com")

A size is never taken from the model: it only shows the words, and the number in them is read here."""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from datetime import date
from typing import Any, NamedTuple

from whorunsit.names import listed_first
from whorunsit.removed import registrable
from whorunsit.titles import slug
from whorunsit.words import find, fold

from . import countries, words
from .question import BELONGS, INDUSTRIES
from .site import Passage
from .words import flat, plain, several

SURE, LIKELY = "sure", "likely"
_BANDS = ((10, "1-10"), (50, "11-50"), (200, "51-200"), (500, "201-500"), (1_000, "501-1000"), (5_000, "1001-5000"))
_NUMBERS = several("no one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen")
_MORE = re.compile(
    r"\b(?:over|more than|above|exceeds|uber|mehr als|plus de|oltre|piu di|mas de|mais de|ponad|meer dan|over de|mer an|mer enn|mere end|yli|tobb mint|peste|preko|vise od|vice nez|viac ako|"
    r"daugiau nei|vairak neka|ule|более|над|понад|πανω απο) $"
)
_NO_NAME = several(
    "home homepage welcome startseite accueil inicio index website start page default untitled homepagina pocetna acasa"
)
#: Mailboxes that belong to a house and not to a person, the best first.
_BOXES = several(
    "info contact office hello mail email kontakt contacto contato contatti contatto kontakti kontaktai enquiries enquiry inquiries inquiry general post biuro firma company hi hola ola ciao bonjour "
    "hallo hej ufficio segreteria sekretariat secretariat secretaria secretary bureau buero buro zentrale empfang reception recepcja recepcion recepcao accueil admin administration administracion "
    "administracao amministrazione administracja verwaltung direction agence studio team sales vendas ventas vente ventes vendite commerciale comercial commercial verkoop vertrieb verkauf sprzedaz "
    "prodaja myynti salg forsaljning support help service servis serwis assistenza kundenservice klantenservice customerservice customercare care client clients clienti kunden shop store order orders "
    "ordini bestellung booking bookings reservations reservation reservas rezerwacja prenotazioni hotel marketing welcome centrala ask us"
)
_NOBODYS_BOX = re.compile(r"example|yourdomain|yourcompany|domain\.com|email\.com|sentry|wixpress|^test@|^user@|^name@")
_SAYS_NOTHING = re.compile(
    r"(?:(?:diverse|various|different|many|all|general|its|their|our|new|existing|potential|local|international|private|individual|satisfied|and|other) )*"
    r"(?:clients?|customers?|companies|company|people|business(?:es)?|buyers|consumers|everybody|everyone|individuals|persons|partners|industries|users|visitors|shoppers|public)(?: (?:and|of|in|all|many|kinds|sizes|worldwide|world|the|"
    r"companies|businesses|individuals|customers|clients|people|industries|consumers))*"
)
#: Small words of other languages: the model has copied instead of translated.
_NOT_ENGLISH = re.compile(
    r"\b(?:und|der|das|fur|vom|zum|zur|bis|et|les|pour|aux|avec|dei|delle|gli|para|het|voor|dla|oraz|pentru|za|og|til|som|och|till|ir|ile|cho|muon|untuk|osoby|firmy)\b|"
    r"[\u0370-\u1cff\u3040-\u9fff\uac00-\ud7af]"
)
_ENGLISH = re.compile(r"\b(?:the|and|with|our|your|for)\b")
_CITY_STATES = (
    "singapore",
    "monaco",
    "luxembourg",
    "luxemburg",
    "gibraltar",
    "hong kong",
    "panama",
    "guatemala",
    "kuwait",
    "macau",
    "dubai",
    "abu dhabi",
    "sharjah",
    "quebec",
)
#: Not everybody who works there.
_A_PART = re.compile(
    r"\b(?:disabled|niepelnosprawn\w*|apprentices?|trainees?|auszubildende\w*|azubis?|apprentis|volunteers?|freiwillige\w*|benevoles|volontari|voluntarios|freelanc\w*|students?|pupils?|members?|membri|mitglieder|"
    r"customers?|clients?|patients?|women|men)\b"
)
#: Numbers that look like that of a register, and are something else.
_OTHER_NUMBERS = re.compile(
    r"\b(?:fda|iso|licen[cs]e\w*|licen[cz]\w*|certifi\w*|zertifi\w*|creci|haccp|iata|atol|abta|bank|iban|konto|account|cage|naics|sort code|insurance|versicherung\w*)\b"
)
_ANY_NUMBER = re.compile(r"^(?:reg(?:istration|istered)?|registered) ?(?:no|nr|number)\b")
_OF_A_COMPANY = re.compile(
    r"\b(?:company|companies|registered (?:in|office)|england|wales|scotland|ireland|commerc\w*|trade|chamber|charity|business|court|vat|tax|limited|ltd|plc)\b"
)
#: Of a template that nobody has filled in.
_MADE_UP = re.compile(
    r"(?i)^(?:1234?5?|100|000) (?:main|any|your|fake|example|demo|sample|test|some|street|north ave)\b|\b(?:anytown|your (?:city|street|address)|lorem ipsum)\b"
)
_NOBODYS_NUMBER = re.compile(r"555\D{0,2}\d{4}$|^\D*(?:\+?1\D{0,3})?123\D{0,3}456|1234567|(\d)\1{6}|0{5}")


#: What a page for one country says of a branch, and not of the company.
_OF_ONE_PLACE = ("legal_name", "address", "town", "country", "phone", "register", "size", "founded")


class Fact(NamedTuple):
    """One fact, the page that says it, and how sure it is."""

    value: str | int
    source: str
    sure: str
    said: str = ""  # of a size: the words of the page

    def as_dict(self) -> dict[str, Any]:
        whole = {"value": self.value, "source": self.source, "sure": self.sure}
        return {**whole, "said": self.said} if self.said else whole


def checked(said: dict[str, Any], passages: Sequence[Passage], website: str) -> dict[str, Fact]:
    """The facts that hold."""
    found: dict[str, Fact] = {}
    for field, check in _CHECKS.items():
        one = said.get(field)
        one = {"value": one} if isinstance(one, str) else one
        seen = [
            there if there.kind != "branch" or field not in _OF_ONE_PLACE else there._replace(text="")
            for there in passages
        ]
        if (
            isinstance(one, dict)
            and (value := _tidy(one.get("value")))
            and (fact := check(value, one, seen, website, found))
        ):
            found[field] = fact
    return found


# Does it stand there?


def _tidy(value: Any) -> str:
    text = re.sub(r"\s*\|\s*(?:\.\.\.\s*)?", ", ", " ".join(str(value or "").split()))
    return re.sub(r"(?:,\s*)+(?=,)", "", text).strip(" ,;|")


def _words(one: dict[str, Any]) -> str:
    """The place of the page that says it; what is copied from there shows itself."""
    return " ".join(str(one.get("words") or one.get("value") or "").split())


def _held(one: dict[str, Any], passages: Sequence[Passage], holds: Callable[[str], bool]) -> Passage | None:
    """The passage that was named, when it holds what was said; else the first other one that does."""
    number = one.get("passage")
    first = [passages[number - 1]] if isinstance(number, int) and 0 < number <= len(passages) else []
    return next((there for there in [*first, *passages] if holds(there.text)), None)


def quoted(quote: str, text: str) -> bool:
    """Do these words stand there, whatever signs are between them? Of a quote in pieces ("... | ...") every piece has to."""
    there, pieces = flat(text), [flat(piece) for piece in re.split(r"\||\.\.\.|…", quote)]
    mine = "".join(pieces)
    return len(mine) >= 2 and (mine in there or all(piece in there for piece in pieces if piece))


def roughly(quote: str, text: str) -> bool:
    """Is most of a longer quote there? A model copies a sentence with a word changed or left out: four words at a time, or its long words close together."""
    if quoted(quote, text):
        return True
    mine, there = plain(quote).split(), plain(text).split()
    whole_text = f" {' '.join(there)} "
    held = {
        at + step
        for at in range(len(mine) - 3)
        if f" {' '.join(mine[at : at + 4])} " in whole_text
        for step in range(4)
    }
    if len(mine) >= 5 and len(held) >= 0.6 * len(mine):
        return True
    long = {word for word in mine if len(word) > 4}
    places = [at for at, word in enumerate(there) if any(one in word for one in long)] if len(long) > 2 else []
    return any(
        sum(any(one in word for word in there[at : at + 40]) for one in long) >= 0.8 * len(long) for at in places
    )


def whole(value: str, text: str) -> bool:
    """The same for a short value: whole words only, where words have spaces between them."""
    mine = plain(value)
    if re.search(r"[฀-໿぀-ヿ㐀-鿿]", mine):
        return quoted(value, text)
    return bool(mine) and f" {mine} " in f" {plain(text)} "


def together(value: str, text: str, room: int = 14, share: float = 0.8) -> bool:
    """Do the pieces of an address stand beside each other? Every number has to, and four of five words."""
    mine, there = plain(value).split(), plain(text).split()
    if len(mine) < 2:
        return False
    numbers = {word for word in mine if re.search(r"\d", word)}
    others = [word for word in mine if word not in numbers]
    for at, word in enumerate(there):
        if word not in mine:
            continue
        near = there[at : at + len(mine) + room]
        if all(
            number in near or (len(number) >= 4 and any(number in one for one in near)) for number in numbers
        ) and sum(one in near for one in others) >= share * len(others):
            return True
    return quoted(value, text)


def _how(one: dict[str, Any], there: Passage, plainly: bool = True) -> str:
    return SURE if plainly and one.get("sure") == SURE and there.theirs else LIKELY


# One check for each fact: value, the model's answer, the passages, the website, and what was found before.


def _name(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, _: dict[str, Fact]
) -> Fact | None:
    if len(value) > 80 or plain(value) in _NO_NAME:
        return None
    there = _held(one, passages, lambda text: whole(value, text)) or _held(
        one, passages, lambda text: quoted(value, text)
    )
    return Fact(value, there.url, _how(one, there)) if there else None


def _legal_name(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    if len(value) > 120 or not (
        find(fold(value), "legal forms") or re.search(r"(?i)\b(?:a/s|s/a|i/s|m/s|e\.k\.|e\.v\.)(?:\W|$)", value)
    ):
        return None
    there = _held(one, passages, lambda text: quoted(value, text))
    if not there:
        return None
    known = [slug(str(found["name"].value))] if "name" in found else []
    alike = any(
        len(it) > 2 and (it in slug(value) or slug(value) in it)
        for it in [*known, flat(registrable(website).partition(".")[0])]
    )
    return Fact(value, there.url, _how(one, there, alike or there.kind in ("law", "register")))


def _what(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    there = _held(one, _about_it(passages), lambda text: roughly(_words(one), text))
    if not there or len(value) > 200 or re.search(r"https?:|www\.|@", value):
        return None
    everything = " ".join(it.text for it in passages)
    if any(number not in everything for number in re.findall(r"\d+", value)):
        return None  # a number that no page gives
    strange = _strangers(value, everything)
    named = countries.named(everything) if strange else set()
    strange = [word for word in strange if countries.code_of(word) not in named]
    return Fact(_sentence(value), there.url, _how(one, there, not strange))


def _about_it(passages: Sequence[Passage]) -> list[Passage]:
    """Without its small print: terms speak of buyers in general."""
    return [one if one.kind not in ("terms", "law", "register") else one._replace(text="") for one in passages]


def _strangers(sentence: str, text: str) -> list[str]:
    """Names in a sentence that stand nowhere in the text."""
    there = f" {plain(text)} "
    return [
        word
        for word in re.findall(r"(?<=[a-z,;] )[A-ZÀ-Ž][\w'-]+(?: [A-ZÀ-Ž][\w'-]+)*", sentence)
        if plain(word) and f" {plain(word)} " not in there
    ]


def _sentence(text: str) -> str:
    """Without long dashes, with a capital and a full stop."""
    text = re.sub(r"\s*[—–]\s*", ", ", text)
    text = text[:1].upper() + text[1:]
    return text if text.endswith((".", "!", "?")) else f"{text}."


def _industry(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    """It follows from what the company does, and stands or falls with that."""
    value = trade(value)
    return Fact(value, found["what"].source, found["what"].sure) if value and "what" in found else None


def trade(value: str) -> str:
    """One of our own names for it, or ""."""
    same = next((name for name in INDUSTRIES if flat(name) == flat(value)), "")
    known = (
        same
        or BELONGS.get(value.lower().strip(" ."), "")
        or next((name for name in INDUSTRIES if flat(value).startswith(flat(name))), "")
    )
    return "" if known == "Other" else known


def _customers(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    there = _held(one, _about_it(passages), lambda text: roughly(_words(one), text))
    if not there or len(value) > 160 or re.search(r"https?:|www\.|@", value) or len(flat(_words(one))) < 5:
        return None
    if _SAYS_NOTHING.fullmatch(plain(value)) or _NOT_ENGLISH.search(fold(value)):
        return None
    if roughly(value, _words(one)) and len(_ENGLISH.findall(plain(there.text))) < 0.01 * len(there.text.split()):
        return None  # copied from a page in another language instead of translated
    return Fact(_sentence(value).rstrip("."), there.url, _how(one, there))


def _address(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    if not re.search(r"\d", value) or not 8 <= len(value) <= 200 or _MADE_UP.search(value):
        return None
    shorter = " ".join(re.sub(r"\b[\d-]{5,}\b,?", " ", value).split())  # its postal code may stand somewhere else
    for its in dict.fromkeys((value, shorter)):
        if re.search(r"\d", its) and (there := _held(one, passages, lambda text, its=its: together(its, text))):
            # legal pages grow old: where the contact page gives another place, this one is not sure
            moved = there.kind in ("law", "terms") and any(
                one.kind == "contact" and words.PLACE.search(one.text) and not together(its, one.text)
                for one in passages
            )
            return Fact(its, there.url, _how(one, there, its == value and not moved))
    return None


def _town(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    if len(value) > 60 or re.search(r"\d", value) or (countries.code_of(value) and plain(value) not in _CITY_STATES):
        return None
    shown = value.title() if value.isupper() and len(value) > 3 else value
    if "address" in found and whole(value, str(found["address"].value)):
        return Fact(shown, found["address"].source, found["address"].sure)
    there = _held(one, passages, lambda text: whole(value, text) and quoted(_words(one), text)) or _held(
        one, passages, lambda text: whole(value, text)
    )
    return Fact(shown, there.url, _how(one, there, "address" not in found)) if there else None


def _country(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    """Two signs that agree are sure, one is likely: its name, a calling code, a way to write addresses or companies, the ending of the website's own address."""
    code, quote = countries.code_of(value), _words(one)
    if not code:
        return None
    there = _held(one, passages, lambda text: quoted(quote, text)) if quote else None
    near = countries.signs(code, f"{quote} {found['address'].value if 'address' in found else ''}", website)
    if there and near & {"named", "phone", "written"}:
        return Fact(code, there.url, SURE if there.theirs and (len(near) > 1 or one.get("sure") == SURE) else LIKELY)
    for its in passages:
        signs = countries.signs(code, its.text, website)
        if signs & {"phone", "written"} or ("named" in signs and countries.named(its.text) == {code}):
            return Fact(code, its.url, SURE if its.theirs and len(signs) > 1 else LIKELY)
    if (
        "town" in found
    ):  # the ending of the website's own address, and a town; or the town alone, whose country the model knows
        return Fact(code, found["town"].source, found["town"].sure if "ending" in near else LIKELY)
    return Fact(code, there.url, LIKELY) if there and near else None


def _founded(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    year, quote = re.fullmatch(rf"({words.YEAR})(?:-\d\d.*)?", value), _words(one)
    if not year or int(year[1]) > date.today().year or re.search(r"©|\(c\)|copyright", quote, re.I):
        return None
    if year[1] not in quote and not words.FOUNDED.search(plain(quote)):
        return None  # "for 20 years" is no year

    def says(text: str) -> bool:
        reach = 130 if year[1] in quote else len(quote) + 12  # "1985 | year of foundation"
        return any(roughly(quote, near) and words.FOUNDED.search(plain(near)) for near in _near(year[1], text, reach))

    if not (there := _held(one, passages, says)):
        return None
    said = plain(quote if words.FOUNDED.search(plain(quote)) else " ".join(_near(year[1], there.text)))
    plainly = words.FOUNDATION.search(said) or words.SINCE.search(said)
    if not plainly and re.search(r"\b(?:launched|opened|created|released)\b", said):
        return None  # a product is launched, a branch is opened
    others = {
        hit[0]
        for its in passages
        for hit in re.finditer(rf"\b{words.YEAR}\b", its.text)
        if words.FOUNDATION.search(plain(its.text[max(0, hit.start() - 30) : hit.end() + 30]))
    }
    return Fact(int(year[1]), there.url, _how(one, there, bool(plainly) and others <= {year[1]}))


def _near(what: str, text: str, letters: int = 60) -> list[str]:
    return [text[max(0, hit.start() - letters) : hit.end() + letters] for hit in re.finditer(re.escape(what), text)]


def _size(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    there = _held(one, passages, lambda text: quoted(_words(one), text)) if _words(one) else None
    if not there:
        return None
    for phrase in (_tidy(_words(one)), *_phrases(_words(one), there.text)):
        if (its := people(phrase, value)) and not _A_PART.search(plain(phrase)):
            return Fact(its, there.url, _how(one, there), phrase[:120].strip(" ,"))
    return None


def _phrases(quote: str, text: str) -> list[str]:
    """The line of the page in which a quote stands, and the same with the lines beside it: "100 | employees"."""
    hit = re.search(r"\W{1,12}".join(map(re.escape, re.findall(r"\w+", quote))), text)
    if not hit:
        return []
    begin, end = text.rfind(" | ", 0, hit.start()) + 1, text.find(" | ", hit.end())
    end = len(text) if end < 0 else end
    line = text[max(begin, hit.start() - 60) : min(end, hit.end() + 60)]
    around = text[max(text.rfind(" | ", 0, max(0, begin - 1)) + 1, hit.start() - 50) : min(len(text), end + 50)]
    return [_tidy(line), _tidy(around)] if end - begin < 40 else [_tidy(line)]


def people(text: str, wanted: str = "") -> str:
    """`a team of 25` -> `11-50`; "" when no number of people stands there. `wanted`: only this number counts."""
    whole_numbers = re.sub(r"(?<=\d)[ .,'’  ](?=\d{3}(?!\d))", "", text)
    small = plain(whole_numbers.replace("+", " plusplus "))
    mine = re.findall(r"\d+", re.sub(r"(?<=\d)[ .,'’  ](?=\d{3}(?!\d))", "", wanted))
    best: tuple[int, int] | None = None
    for number in re.finditer(
        r"(?<![\da-z])(\d{1,7})(?: (?:(?:to|bis|a|do|tot|until|and|et|und) )?(\d{1,7}))?(?![\da-z])|\b("
        + "|".join(_NUMBERS[2:])
        + r")\b",
        small,
    ):
        near = [
            hit
            for hit in words.PEOPLE.finditer(small)
            if hit.end() > number.start() - 45 and hit.start() < number.end() + 50
        ]
        if not near or (mine and number[1] and number[1] not in mine):
            continue
        follows = words.PEOPLE.match(small, number.end() + 1) is not None
        if re.fullmatch(words.YEAR, number[1] or "") and number[1] in text and not follows:
            continue  # "since 2004 our team"
        low = int(number[1]) if number[1] else _NUMBERS.index(number[3])
        high = int(number[2]) if number[2] and int(number[2]) > low else low
        more = high == low and (
            _MORE.search(small[: number.start()]) is not None or small.startswith(" plusplus", number.end())
        )
        distance = min(max(0, hit.start() - number.end(), number.start() - hit.end()) for hit in near)
        if best is None or distance < best[0]:
            best = distance, (low + high) // 2 + more
    return band(best[1]) if best and best[1] > 0 else ""


def band(number: int) -> str:
    return next((name for most, name in _BANDS if number <= most), "5001+")


def _phone(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    value = re.split(r"\s*(?:,|;|/(?=\s)|\bor\b|\boder\b)\s*", re.sub(r"(?i)^[^\d+(]+", "", value))[0].strip(" .-")
    digits = re.sub(r"\D", "", value)
    if not 6 <= len(digits) <= 16 or re.search(r"[^\W\d_]{4,}", value) or _NOBODYS_NUMBER.search(value):
        return None

    def printed(text: str) -> bool:
        return any(
            digits in re.sub(r"\D", "", there[0])
            and not re.search(
                r"(?<!tel/)(?<!tel /)(?<!tel\./)(?<!tel\. /)(?<!telefon/)\s?(?:tele)?fax\W{0,5}$",
                fold(text[max(0, there.start() - 20) : there.start()]),
            )
            for there in re.finditer(r"[+(\d][\d ()/.\-–‑ ]{4,}\d", text)
        )

    there = _held(one, passages, printed)
    return Fact(value, there.url, _how(one, there)) if there else None


def _register(
    value: str, one: dict[str, Any], passages: Sequence[Passage], website: str, found: dict[str, Fact]
) -> Fact | None:
    longest = max(re.findall(r"\d[\d ./\-]*\d", value), key=len, default="")
    if len(re.sub(r"\D", "", longest)) < 4 or len(value) > 120:
        return None
    there = _held(
        one, passages, lambda text: longest in text and (quoted(value, text) or together(value, text, 30, 0.7))
    )
    if not there:
        return None
    at = there.text.find(longest)
    before, around = (
        plain(there.text[max(0, at - 60) : at]),
        plain(there.text[max(0, at - 110) : at + len(longest) + 90]),
    )
    if _OTHER_NUMBERS.search(before) or (_ANY_NUMBER.match(plain(value)) and not _OF_A_COMPANY.search(around)):
        return None
    if not words.REGISTER.search(plain(value)):  # a bare number: its name stands in front of it on the page
        at = there.text.find(value if value in there.text else longest)
        before = there.text[max(0, at - 45) : at].rpartition("|")[2]
        names = [before[hit.start() :] for hit in re.finditer(r"(?<![\w(])[^\W\d_]", before)]
        name = next((one for one in names if words.REGISTER.match(plain(one)) and not re.search(r"\d", one)), "")
        value = f"{' '.join(name.split())} {value}" if name else ""
    return Fact(value, there.url, _how(one, there)) if value else None


_CHECKS: dict[str, Callable[..., Fact | None]] = {
    "name": _name,
    "legal_name": _legal_name,
    "what": _what,
    "industry": _industry,
    "customers": _customers,
    "address": _address,
    "town": _town,
    "country": _country,
    "founded": _founded,
    "size": _size,
    "phone": _phone,
    "register": _register,
}


# What needs no model.


def mailbox(passages: Sequence[Passage], website: str, names: Sequence[str] = ()) -> Fact | None:
    """A general address on its own website: `info@acme.com` or `acme@acme.com`, never `ann.lee@acme.com`."""
    home, called = registrable(website), {flat(registrable(website)), flat(registrable(website).partition(".")[0])}
    called = {one for one in called.union(*({flat(name), slug(name)} for name in names)) if len(one) > 3}
    # Elsewhere only the whole name of a firm that does not sound like somebody: acmesheds@gmail.com, and not annlee@gmail.com.
    houses = {
        one for name in names if name.split() and not listed_first(name.split()[0]) for one in (flat(name), slug(name))
    }
    best: tuple[tuple[bool, int, int], str, Passage] | None = None
    for place, there in enumerate(passages):
        for found in re.finditer(r"(?<![\w.+-])([a-z0-9][\w.+-]{0,40})@([\w-]+(?:\.[\w-]+)+)", there.text, re.I):
            address = found[0].lower().rstrip(".")
            box, _, domain = address.partition("@")
            own = registrable(domain) == home or flat(registrable(domain).partition(".")[0]) in called
            parts, mine = [one for one in re.split(r"[.\-_+\d]+", box) if one], flat(box)
            is_company = len(mine) > 3 and not re.search(r"[._]", box) and mine in (called if own else houses)
            is_general = (
                bool(parts)
                and parts[0] in _BOXES
                and all(one in _BOXES or (len(one) < 4 and not listed_first(one)) for one in parts[1:])
            )
            if (
                _NOBODYS_BOX.search(address)
                or not (is_company or is_general)
                or not (own or is_company or any(one in mine for one in called))
            ):
                continue
            worth = not own, _BOXES.index(parts[0]) if is_general else 3, place
            if best is None or worth < best[0]:
                best = worth, address, there
    if not best:
        return None
    _, address, there = best
    return Fact(address, there.url, SURE if there.theirs and registrable(address.partition("@")[2]) == home else LIKELY)
