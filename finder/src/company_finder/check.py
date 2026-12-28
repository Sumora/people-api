"""What of the model's answer is believed: only what stands in a passage that we really have. Each check gives the fact with the page that proves it, or nothing.

    facts = checked(said, passages, "acme.com")

"Sure" needs all of it: the model is sure, we have opened the page ourselves, it is the company's own or that of an official register, and the check finds no second meaning."""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from datetime import date
from itertools import pairwise
from typing import Any, NamedTuple

from whorunsit.names import is_known, listed_first, names_in
from whorunsit.proof import without_contacts
from whorunsit.titles import slug
from whorunsit.words import find, fold

from . import countries, words
from .question import BELONGS, INDUSTRIES
from .site import Passage, label_of, same_house
from .size import people
from .stands import ANY_SENTENCE, EASTERN, beside, covered, is_english, quoted, roughly
from .words import flat, plain, several

SURE, LIKELY = "sure", "likely"
_NO_NAME = several(
    "home homepage welcome startseite accueil inicio index website start page default untitled homepagina pocetna acasa mysite"
)
#: Mailboxes that belong to a house and not to a person, the best first.
_BOXES = several(
    "info contact office hello mail email kontakt contacto contato contatti contatto kontakti kontaktai enquiries enquiry inquiries inquiry general post biuro firma company hi hola ciao bonjour "
    "hallo hej ufficio segreteria sekretariat secretariat secretaria secretary bureau buero buro zentrale empfang reception recepcja recepcion recepcao accueil admin administration administracion "
    "administracao amministrazione administracja verwaltung direction agence studio team sales vendas ventas vente ventes vendite commerciale comercial commercial verkoop vertrieb verkauf sprzedaz "
    "prodaja myynti salg forsaljning support help service servis serwis assistenza kundenservice klantenservice customerservice customerservices customercare care client clients clienti kunden shop store "
    "order orders ordini bestellung booking bookings reservations reservation reservas rezerwacja prenotazioni hotel marketing welcome centrala ask us"
)
_NOBODYS_BOX = re.compile(r"example|yourdomain|yourcompany|domain\.com|email\.com|sentry|wixpress|^test@|^user@|^name@")
_SAYS_NOTHING = re.compile(
    r"(?:(?:diverse|various|different|many|all|any|general|its|their|our|the|new|existing|potential|local|international|private|individual|satisfied|and|other) )*"
    r"(?:clients?|customers?|companies|company|people|business(?:es)?|buyers|consumers|everybody|everyone|individuals|persons|partners|industries|users|visitors|shoppers|markets?|public|organi[sz]ations)"
    r"(?: (?:and|of|in|from|all|any|around|across|over|many|diverse|different|various|kinds?|types?|sizes?|sectors|worldwide|world|globe|the|companies|businesses|individuals|customers|clients|people|industries|"
    r"consumers|organi[sz]ations))*"
)
#: "People looking for sheds", of somebody who sells sheds.
_WHOEVER_WANTS_IT = re.compile(
    r"^(?:(?:private|local|other|all|any|hungry|potential) )*(?:people|persons?|individuals|companies|businesses|organi[sz]ations|clients|customers|consumers|buyers|users|those|anyone|diners|residents)"
    r"(?: (?:and|or|of) \w+)? (?:looking|searching|seeking|needing|requiring|in need|interested|buying|who (?:need|want|look|buy|are looking))\b"
)
#: Small words of other languages: the model has copied instead of translated.
_NOT_ENGLISH = re.compile(
    r"\b(?:und|der|das|fur|vom|zum|zur|bis|et|les|pour|aux|avec|dei|delle|gli|para|en|het|voor|dla|oraz|pentru|za|og|til|som|och|till|ir|ile|cho|muon|untuk|osoby|firmy)\b|"
    r"[Ͱ-᳿぀-鿿가-힯]"
)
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
#: Legal forms beside those that whorunsit knows. Yours is missing? Send a pull request.
_MORE_FORMS = re.compile(
    r"(?<!\w)(?:[Aa]/[Ss]|[Ss]/[Aa]|I/S|M/S|e\.\s?K\.|e\.\s?V\.|S\.?A\.?C|E\.?I\.?R\.?L|S\.?A\.? de C\.?V|S\.? de R\.?L|S\.?A\.?S|W\.?L\.?L|FZ-?(?:E|CO|LLC)|DMCC|P?JSC|OJSC|Tbk|A\.?Ş|Ltd\.? ?Şti|K\.K|"
    r"j\.?\s?d\.?\s?o\.?\s?o|d\.n\.o|ЕООД|ООД|ЕАД|EOOD|OOD|EAD|OÜ|CC|Stichting|Coöperatie|Cooperativa|Società Cooperativa|Genossenschaft|vzw|VZW|asbl|ASBL|CommV|SCRL|SCA|SCOP|SELARL|EARL|GIE|obrt|PT|CV)(?!\w)"
)
#: Words of advertising, with the comma or the "and" behind them: "delicious, refreshing and well-balanced wines".
_PRAISE = re.compile(
    r"(?i)\b(?:high[- ]quality|top[- ]quality|high[- ]end|high[- ]performance|premium(?:[- ]grade)?|leading|world[- ]class|first[- ]class|best(?:[- ]in[- ]class)?|innovative|cutting[- ]edge|state[- ]of[- ]the[- ]art|award[- ]winning|"
    r"delicious|refreshing|well[- ]balanced|smooth|great[- ]tasting|compassionate|passionate|exceptional|outstanding|excellent|superior|unique|stunning|beautiful|amazing|trusted|reliable|renowned|prestigious|successful|exclusive|"
    r"luxurious|exquisite|perfect|finest|fine[- ]quality|quality(?= \w+s\b))(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+)(?=\w)"
)
#: What a company does, as the first word of a sentence. Any other one has to stand on its pages: a brewery "breaks" no beers.
_DOES = several(
    "makes sells runs offers provides builds designs supplies serves helps manages plans develops publishes creates produces constructs installs operates maintains repairs restores renovates "
    "organizes organises arranges imports exports distributes delivers teaches trains educates connects represents advises consults supports manufactures fabricates processes assembles prints "
    "brews distils distills bakes cooks roasts grows breeds raises farms harvests mines extracts treats cares performs conducts researches tests inspects measures certifies audits insures "
    "finances lends invests trades buys rents leases lets recruits places transports ships moves stores packs packages recycles collects cleans protects secures guards monitors hosts engineers "
    "integrates programs translates writes edits films photographs records broadcasts stages shows exhibits promotes markets advertises brokers prepares converts tailors sews weaves cuts welds "
    "coats paints decorates furnishes equips generates governs administers funds carries stocks handles focuses specializes specialises accommodates caters covers curates crafts resells retails "
    "licenses services sources undertakes analyzes analyses automates enables empowers preserves conserves rescues sponsors streams gives works finds matches unites advocates campaigns explores drills"
)
#: To say that a company makes something its pages have to say so: many only sell and service what others make.
_MAKES = several("makes manufactures produces fabricates")
_MADE = re.compile(
    r"\b(?:ma(?:ke|kes|king|ker|kers|de)|\w*made|manufactur\w*|fabricat\w*|produc(?:e|es|ed|er|ers|ing|tions?)|craft\w*|develop\w*|buil[dt]\w*|assembl\w*|brew\w*|distil\w*|bak(?:e|es|ed|ing|ery)|"
    r"win(?:e|es|ery|eries|emaker\w*)|weld\w*|sew\w*|roast\w*|grow\w*|factory|factories|foundry|workshop)\b"
)
#: "Technologies from leading manufacturers" are made by others.
_MADE_BY_OTHERS = re.compile(
    r"\b(?:from|other|leading|renowned|major|top|with|by|for|our) (?:\w+ ){0,2}(?:manufacturers|makers|producers)\b|\bmanufactur\w+ (?:partners?|represent\w*)\b"
)
#: They work with a company, and do not buy from it: in a list, and in the sentence that is said to prove it.
_PARTNERS = re.compile(
    r"(?:(?:our|its|other|local|trusted|valued|business|trade|cooperation|strategic) )*(?:partners|employees|staff|colleagues)"
)
_WITH_PARTNERS = re.compile(
    r"\b(?:in partnership with|partners with|our (?:\w+ ){0,4}(?:suppliers|sub ?contractors))\b"
)
#: What stands in front of a town.
_WHERE = re.compile(
    r"\b(?:in|near|at|from|based|around|serving|across|of|to|town|city|office|headquarters|hq|sitz|standort|im|aus|bei|nach|raum|stadt|a|au|en|de|ville|sede|di|da|del|della|nel|em|cidade|ciudad|te|w|we|z|miasto|"
    r"v|ve|u|i|iz|din|orasul|la|hq|op|pa|fra|til|by|merkez|г|м|в|у|город|місто)$"
)
#: So many digits have the numbers of these names, the first with and without a zero in front. One with more or fewer is mistyped on the page: nobody finds the company by it.
_DIGITS = dict(
    one.split(":")
    for one in several(
        "siren:9/14 siret:9/14 cifletter:7/8 nif:7/8/9 nipc:9 nip:10 regon:8/9/14 cvr:8 kvk:7/8 abn:11 acn:8/9 cnpj:13/14 oib:10/11 ico:6/7/8 dic:8/9/10 icdph:10 piva:10/11 "
        "partitaiva:10/11 ustid:9 ytunnus:7/8 org:9/10/12 organisasjons:9 organisations:10/12 ondernemings:9/10 инн:10/12 огрн:13"
    )
)
_ITS_LETTERS = "de|pl|es|pt|it|fr|nl|be|dk|no|se|fi|hr|sk|cz|br|au|[a-w]"
#: A number, and not the house number behind it: "No. 01234567. 12 Mill Lane".
_NUMBER = re.compile(r"\d{5,}(?:[./\-–]\d+)*|\d{1,4}(?:[ ./\-–]\d+)+")
#: What may stand between the name of a register and the number.
_SMALL_WORDS = several("nummer number numer num code england wales scotland ireland and under with company onder unter")
#: In Germany a partnership stands in part A of the register, and the company that is its partner in part B, often on the same page.
_PART_A = re.compile(r"(?:\bKG|\bOHG|\be\.\s?K\.?|\be\.\s?Kfm\.?|\be\.\s?Kfr\.?)\s*$")
_PART_B = re.compile(r"\b(?:GmbH|mbH|AG|UG(?: \(haftungsbeschränkt\))?|SE|KGaA)\s*$")
#: Numbers that look like that of a register, and are something else.
_OTHER_NUMBERS = re.compile(
    r"\b(?:fda|iso|licen[cs]e\w*|licen[cz]\w*|certifi\w*|zertifi\w*|creci|haccp|iata|atol|abta|bank|iban|konto|account|cage|naics|sort code|insurance|versicherung\w*)\b"
)
#: The number under which the terms of a trade association lie at the register.
_DEPOSITED = re.compile(r"\b(?:gedeponeerd|gedeponeerde|deposited|hinterlegt|deposees?|depositate)\b")
_ANY_NUMBER = re.compile(r"^(?:reg(?:istration|istered)?|registered) ?(?:no|nr|number)\b")
_OF_A_COMPANY = re.compile(
    r"\b(?:company|companies|registered (?:in|office)|england|wales|scotland|ireland|commerc\w*|trade|chamber|charity|business|court|vat|tax|limited|ltd|plc)\b"
)
#: Of a template that nobody has filled in.
_MADE_UP = re.compile(
    r"(?i)^1234?5? (?:main|any|your|fake|example|demo|sample|test|some|street)\b|\b(?:anytown|your (?:city|street|address)|lorem ipsum)\b"
)
_NOBODYS_NUMBER = re.compile(r"555\D{0,2}\d{4}$|^\D*(?:\+?1\D{0,3})?123\D{0,3}456|1234567|(\d)\1{6}|0{5}")
_NO_PHONE = re.compile(
    r"\d{1,2}[.:h]\d{2}\s*[-–]\s*\d{1,2}[.:h]\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}\s*[-–]\s*\d{4}"
)
_FAX = re.compile(r"(?:\b(?:tele)?fax|\bf)\W{0,4}(?:no|nr|number|numer)?\W{0,4}$")
_TEL_AND_FAX = re.compile(r"\btel\w*\W{0,3}(?:/|&|\+|and|und|e|et|i|y)?\W{0,3}(?:tele)?fax\W{0,4}$")
#: How a page introduces the firm that made it, or that keeps it.
_MADE_OR_KEPT = re.compile(
    r"\b(?:heberg\w+|provozovatel hostingu|(?:web)?host(?:ed|ing)?(?: provider)?\W{0,3}(?:by|par|von|bei|da|por|:))|"
    r"\b(?:web ?site|site|web|page|design|designed|developed|created|made|built|powered|creation|theme|template)\b[^|\n.:]{0,24}?\b(?:by|par|von|durch|da|por|af|av|door)\b|"
    r"\b(?:web ?design|realisation|realisierung|umsetzung|programmierung|conception|creazione|realizzazione|sviluppo|desarrollo|wykonanie|realizacja|tvorba|izrada|realizare|kivitelezes)\b[^|\n.]{0,24}?:"
)
#: The small print of somebody else's page. An address in it is that of whoever made the page: a directory has a seat too.
_END_OF_PAGE = r"©|\bcopyright\b|\ball rights reserved|\balle rechte vorbehalten|\btous droits reserves"
_BEFORE_ITS_SEAT = re.compile(
    rf"{_END_OF_PAGE}|\b(?:privacy|cookies?) (?:policy|notice|statement)|\bgdpr\b|\bterms (?:of (?:use|service)|(?:and|&) conditions)"
)
_BEHIND_ITS_SEAT = re.compile(_END_OF_PAGE)
#: What a page for one country says of a branch, and not of the company.
_OF_ONE_PLACE = ("legal_name", "address", "town", "country", "phone", "register", "size", "founded")

#: What a job ad says of the job: where it is, and whom to call.
_OF_A_JOB = ("address", "town", "phone")
_JOB_AD = re.compile(
    r"(?i)//(?:jobs?|careers?|karriere|werkenbij|kariera|praca)\.|vacanc(?:y|ies)|vacature|stellenang|job-?(?:opening|offer|detail)|/(?:jobs?|careers?|karriere|kariera|praca|emplois?|empleos?|vagas?|lavora-con-noi)/"
)


class Fact(NamedTuple):
    """One fact, the page that says it, and how sure it is."""

    value: str | int
    source: str
    sure: str
    said: str = ""  # of a size: the words of the page

    def as_dict(self) -> dict[str, Any]:
        whole = {"value": self.value, "source": self.source, "sure": self.sure}
        return {**whole, "said": self.said} if self.said else whole


class _Case(NamedTuple):
    """One thing the model has said, and all there is to check it with."""

    value: str
    said: dict[str, Any]
    passages: Sequence[Passage]
    website: str
    found: dict[str, Fact]  # what was checked before

    @property
    def words(self) -> str:
        """The place of the page that says it; what is copied from there shows itself."""
        return " ".join(str(self.said.get("words") or self.said.get("value") or "").split())[:800]

    def held(self, holds: Callable[[str], bool], but: tuple[str, ...] = ()) -> Passage | None:
        """The passage that was named, when it holds what was said; else the first other one that does. Not one of the kinds in `but`."""
        number = self.said.get("passage")
        named = [self.passages[number - 1]] if type(number) is int and 0 < number <= len(self.passages) else []
        return next((there for there in [*named, *self.passages] if there.kind not in but and holds(there.text)), None)

    def fact(self, there: Passage, plainly: bool = True, value: str | int | None = None, said: str = "") -> Fact:
        sure = SURE if plainly and self.said.get("sure") == SURE and there.first_hand else LIKELY
        return Fact(self.value if value is None else value, there.url, sure, said)

    @property
    def everything(self) -> str:
        return "\n".join(there.text for there in self.passages)

    def share(self, there: Passage) -> float:
        """How much of an English sentence stands on the pages; 1.0 when the page that proves it is in another language."""
        return covered(self.value, self.everything) if is_english(there.text) else 1.0

    def is_ours(self, name: str) -> bool:
        """Does this sound like the company: like its website, or like the name that was found?"""
        mine = {flat(label_of(self.website)), slug(str(self.found["name"].value)) if "name" in self.found else ""}
        return any(len(one) > 2 and (one in slug(name) or slug(name) in one) for one in mine if slug(name))

    def is_anothers(self, start: str, text: str) -> bool:
        """Does the page show this as that of its host, of its web agency or, on somebody else's page, of whoever made it, wherever it stands?"""
        first = r"\W{0,6}".join(map(re.escape, re.findall(r"\w+", start)[:4]))
        places = [hit.start() for hit in re.finditer(first, text)] if first else []
        called = {flat(label_of(self.website)), flat(str(self.found["name"].value)) if "name" in self.found else ""}
        foreign = any(there.text == text and there.kind == "search" and not there.theirs for there in self.passages)
        for at in places:
            before, behind = fold(text[max(0, at - 150) : at]), fold(text[at + len(start) : at + len(start) + 40])
            marks = [hit.end() for hit in _MADE_OR_KEPT.finditer(before)]
            if foreign:
                marks += [hit.end() for hit in _BEFORE_ITS_SEAT.finditer(before) if hit.end() > len(before) - 90]
                marks += [max(0, len(before) - 60)] if not marks and _BEHIND_ITS_SEAT.search(behind) else []
            between = flat(before[max(marks) :]) if marks else ""
            if not marks or any(len(one) > 2 and one in between for one in called):
                return False
        return bool(places)


def checked(said: dict[str, Any], passages: Sequence[Passage], website: str) -> dict[str, Fact]:
    """The facts that hold."""
    found: dict[str, Fact] = {}
    for field, check in _CHECKS.items():
        one = said.get(field)
        one = {"value": one} if isinstance(one, str) else one
        if (
            not isinstance(one, dict)
            or not isinstance(one.get("value"), str | int)
            or not (value := _tidy(one["value"]))
        ):
            continue
        seen = [there for there in passages if there.kind != "branch"] if field in _OF_ONE_PLACE else passages
        if field in _OF_A_JOB:
            seen = [there for there in seen if not _JOB_AD.search(there.url.replace(website, ""))]
        if len(seen) < len(passages):
            one = {**one, "passage": 0}  # the numbers have moved
        if "@" not in value and (fact := check(_Case(value, one, seen, website, found))):
            found[field] = fact
    if "register" not in found and (number := _only_number(_Case("", {}, passages, website, found))):
        overlooked = _register(_Case(number, {"value": number}, passages, website, found))
        found |= {"register": overlooked} if overlooked else {}  # the model overlooks one now and then
    if "country" not in found and not said.get("country") and passages and (code := countries.by_ending(website)):
        found["country"] = Fact(code, passages[0].url, LIKELY)  # acme.pl: its own address says so much
    return found


def _tidy(value: Any) -> str:
    text = re.sub(r"\s*[|]\s*(?:\.\.\.\s*)?", ", ", " ".join(str(value).split())[:2_000])
    return re.sub(r"(?:,\s*)+(?=,)", "", text).strip(" ,;|")


# One check for each fact.


def _name(case: _Case) -> Fact | None:
    if len(case.value) > 80 or plain(case.value) in _NO_NAME:
        return None
    there = case.held(lambda text: quoted(case.value, text))
    return case.fact(there) if there else None


def _legal_name(case: _Case) -> Fact | None:
    value = case.value
    if len(value) > 120 or not (find(fold(value), "legal forms") or _MORE_FORMS.search(value)):
        return None
    ours = case.is_ours(value)
    there = case.held(lambda text: quoted(value, text) and (ours or not case.is_anothers(value, text)))
    return case.fact(there, ours or there.kind in ("law", "register")) if there else None


def _what(case: _Case) -> Fact | None:
    there = case.held(lambda text: roughly(case.words, text), but=("terms", "law", "register"))
    if (
        not there
        or len(case.value) > 200
        or re.search(r"(?i)https?:|www\.|\bwebsite (?:is )?(?:in development|under )", case.value)
    ):
        return None
    sentence, plainly = _with_its_verb(case.value, case.everything)
    if not _says_more_than_its_name(case):
        if not _stands_beside_the_name(case):
            return None
        plainly = False
    strange = _strangers(case.value, case.everything)
    if strange is None or not sentence or (share := case.share(there)) < 0.4:
        return None
    return case.fact(there, plainly and not strange and share >= 0.6, _sentence(sentence))


def _says_more_than_its_name(case: _Case) -> bool:
    """That "Iceberg International Trading d.o.o." sells things all over the world is a guess, and no page says it."""
    names, label = _its_names(case), flat(label_of(case.website))
    rest = [one for one in plain(case.words).split() if one not in names and len(one) > 2 and one not in label]
    if any(not find(one, "legal forms") for one in rest):
        return True
    quote = "".join(re.findall(rf"[{EASTERN}]", case.words))
    return bool(quote) and not any(
        quote in flat(str(case.found[one].value)) for one in ("name", "legal_name") if one in case.found
    )


def _stands_beside_the_name(case: _Case) -> bool:
    """The proof is nothing but the name. Do the pages have a word of the sentence in another place, or, in another language, more than a name and an address?"""
    names = _its_names(case)
    text = [one for one in plain(case.everything).split() if one not in names and not re.search(r"\d", one)]
    if not is_english(case.everything):
        return len({one for one in text if len(one) > 3}) >= 20
    mine = {one[:5] for one in plain(case.value).split()[1:] if len(one) > 3 and one not in names} - {
        one[:5] for one in ANY_SENTENCE
    }
    return any(one[:5] in mine for one in text if len(one) > 3)


def _its_names(case: _Case) -> set[str]:
    return {
        word
        for one in ("name", "legal_name")
        if one in case.found
        for word in plain(str(case.found[one].value)).split()
    }


def _with_its_verb(sentence: str, text: str) -> tuple[str, bool]:
    """The sentence, and whether a company does what its first word says. Of "Breaks and sells beers" the second verb is left; of "Breaks beers" nothing, where the pages are English."""
    first, _, rest = sentence.partition(" ")
    verb, small, english = plain(first), plain(text), is_english(text)
    made_elsewhere = verb in _MAKES and english and not _MADE.search(_MADE_BY_OTHERS.sub(" ", small))
    if not made_elsewhere and (
        verb in _DOES
        or not re.fullmatch(r"[a-z]{4,}s", verb)
        or any(word.startswith(verb[: max(4, len(verb) - 3)]) for word in small.split())  # carries, carry
    ):
        return sentence, True
    rest = re.sub(r"^(?:and|or) ", "", rest)
    if plain(rest.partition(" ")[0]) in _DOES:
        return rest, True
    return sentence if made_elsewhere or not english else "", False


def _strangers(sentence: str, text: str) -> list[str] | None:
    """Names in a sentence that stand nowhere in the text, but for countries that it names in another language. None when a number stands nowhere."""
    if any(number not in text for number in re.findall(r"\d+", sentence)):
        return None
    names = [
        name
        for name in re.findall(r"(?<=[\w,;] )[A-ZÀ-Ž][\w'-]+(?: [A-ZÀ-Ž][\w'-]+)*", sentence)
        if plain(name) and not quoted(name, text)
    ]
    named = countries.named(text) if names else set()
    return [name for name in names if countries.code_of(name) not in named]


def _sentence(text: str) -> str:
    """Without long dashes and advertising, with a capital and a full stop."""
    text = re.sub(r"\s*[—–]\s*", ", ", text)
    plainer = _PRAISE.sub("", text)
    if len(plainer.split()) > 1:
        text = (
            re.sub(r"\b([Aa])n? (?=(\w))", lambda hit: f"{hit[1]}{'n' if hit[2].lower() in 'aeio' else ''} ", plainer)
            if plainer != text
            else text
        )
    text = text[:1].upper() + text[1:]
    return text if text.endswith((".", "!", "?")) else f"{text}."


def _industry(case: _Case) -> Fact | None:
    """It follows from what the company does, and stands or falls with that."""
    what, its = case.found.get("what"), trade(case.value)
    return Fact(its, what.source, what.sure) if its and what else None


def trade(value: str) -> str:
    """One of our own names for it, or ""."""
    same = next((name for name in INDUSTRIES if flat(name) == flat(value)), "") or BELONGS.get(
        value.lower().strip(" ."), ""
    )
    known = same or next((name for name in INDUSTRIES if flat(value).startswith(flat(name))), "")
    return "" if known == "Other" else known


def _customers(case: _Case) -> Fact | None:
    there = case.held(lambda text: roughly(case.words, text), but=("terms", "law", "register"))
    if not there or any(_WITH_PARTNERS.search(plain(line)) for line in _phrases(case.words, there.text)[:1]):
        return None
    kinds = [one for one in re.split(r"\s*(?:,|/|;|&|\band\b)\s*", case.value) if one]
    buyers = [one for one in kinds if not _PARTNERS.fullmatch(plain(one))]
    value = case.value if buyers == kinds else " and ".join(filter(None, [", ".join(buyers[:-1]), *buyers[-1:]]))
    small = plain(value)
    if len(value) > 160 or re.search(r"https?:|www\.", value) or len(flat(case.words)) < 5 or not small:
        return None
    if _SAYS_NOTHING.fullmatch(small) or _WHOEVER_WANTS_IT.match(small) or _NOT_ENGLISH.search(fold(value)):
        return None
    if not is_english(there.text) and _copied(value, there.text):
        return None  # instead of translated
    names = [one for one in buyers if all(word[0].isupper() or word[0].isdigit() for word in one.split())]
    if len(names) > 1 and not all(one.endswith("s") for one in names):
        return None  # single clients by their names
    if _strangers(value, case.everything) or _strangers(value, case.everything) is None or case.share(there) < 0.4:
        return None
    return case.fact(there, value=_sentence(re.sub(r"^(?:[Ff]or|[Tt]o) ", "", value)).rstrip("."))


def _copied(value: str, text: str) -> bool:
    there, mine = set(plain(text).split()), [word for word in plain(value).split() if len(word) > 3]
    return bool(mine) and sum(word in there for word in mine) >= 0.6 * len(mine)


def _address(case: _Case) -> Fact | None:
    value = ", ".join(part.strip() for part in case.value.split(",") if part.strip())
    if not re.search(r"\d", value) or not 8 <= len(value) <= 200 or _MADE_UP.search(value) or not _has_a_street(value):
        return None
    parts = value.split(", ")
    without = (
        ", ".join(parts[:-1]) if len(parts) > 1 and countries.code_of(parts[-1]) else ""
    )  # the model likes to add the country
    elsewhere = re.sub(r"(?<=.),?\s*\b\d{5,8}\b(?=,|\s|$)", "", value)  # its postal code may stand in another place
    for its in dict.fromkeys(filter(None, (value, without, elsewhere))):
        if there := case.held(
            lambda text, its=its: (
                (place := beside(its, text)) is not None
                and not place.missing
                and not case.is_anothers(place.text, text)
            )
        ):
            # legal pages grow old: where the contact page gives another place, this one is not sure
            moved = there.kind in ("law", "terms") and any(
                one.kind == "contact" and words.PLACE.search(one.text) and not beside(its, one.text)
                for one in case.passages
            )
            return case.fact(there, not moved and its in (value, without), its) if _has_a_street(its) else None
    # a word is another one there: then the page's own words count
    few = max(1, len(plain(value).split()) // 5)
    there = case.held(
        lambda text: (
            (place := beside(value, text)) is not None
            and len(place.missing) <= few
            and not case.is_anothers(place.text, text)
        )
    )
    place = beside(value, there.text) if there else None
    own = _tidy(place.text.replace("\n", " | ")) if place else ""
    return case.fact(there, False, own) if there and len(own) <= 200 and "@" not in own and _has_a_street(own) else None


def _has_a_street(address: str) -> bool:
    """`00-203 Warszawa` is a town."""
    parts = [part for part in words.POSTAL_CODE.sub(" ", address).split(",") if not countries.code_of(part)]
    rest = ",".join(parts)
    return (
        re.search(r"\d", rest) is not None
        or words.STREET.search(rest) is not None
        or len(re.findall(r"[^\W\d_]{3,}", rest)) > 3
    )


def _town(case: _Case) -> Fact | None:
    value = re.sub(r"\s+\d{1,2}\.?$", "", case.value)  # Praha 5, Dublin 2
    if len(value) > 60 or re.search(r"\d", value) or (countries.code_of(value) and plain(value) not in _CITY_STATES):
        return None
    address, name = case.found.get("address"), case.found.get("name")
    if flat(value) in (
        flat(label_of(case.website)),
        flat(case.website),
        flat(str(name.value)) if name else "",
    ) and not (address and quoted(value, str(address.value))):
        return None
    first = re.split(r"\s*(?:[,;/&]|\band\b|\bund\b|\bet\b)\s*", value)[0]  # "Dublin, Cork and Galway"
    several_towns = bool(first) and first != value and not address
    value = first if several_towns else value
    if address and (street := _is_its_street(value, str(address.value))) is not None:
        value = street
        if not value:
            return None
    shown = value.title() if value.isupper() and len(value) > 3 else value
    if address and quoted(value, str(address.value)):
        return Fact(shown, address.source, address.sure)
    there = case.held(
        lambda text: quoted(value, text) and _is_a_place(value, text) and not case.is_anothers(value, text)
    )
    return case.fact(there, not address and not several_towns, shown) if there else None


def _is_its_street(town: str, address: str) -> str | None:
    """None when it is none. Of `342 Ladbroke Grove, London W10 5BU` the part behind the street is the town, when that is no more than a name."""
    parts = address.split(", ")
    for street, behind in pairwise(parts):
        if re.search(rf"(?<!\d)\d{{1,3}}[A-Za-z]? {re.escape(town)}$", street) and words.POSTAL_CODE.search(behind):
            rest = words.POSTAL_CODE.sub(" ", behind).strip()
            if countries.is_state(rest):  # 1111 Route 73 Mount Laurel, NJ 08054
                return None
            return rest if re.fullmatch(r"[^\W\d_][^\d,]{2,40}", rest) and not countries.code_of(rest) else ""
    return None


def _is_a_place(town: str, text: str) -> bool:
    """Does the page use this word as a town: "in Leeds", "LS1 4AB Leeds", "Leeds, UK"?"""
    for hit in re.finditer(r"\W{1,3}".join(map(re.escape, re.findall(r"\w+", town))), text, re.I):
        before, after = text[max(0, hit.start() - 28) : hit.start()], text[hit.end() : hit.end() + 45]
        if (
            _WHERE.search(plain(before))
            or words.POSTAL_CODE.search(before[-14:])
            or words.POSTAL_CODE.match(after.lstrip(" ,|-"))
        ):
            return True
        behind = [part.strip(" .)/–-") for part in re.split(r"[,(|/\n]", after)[1:4]]
        if any(countries.code_of(part) or countries.is_state(part) for part in behind if part):
            return True
    return False


def _country(case: _Case) -> Fact | None:
    """Two signs that agree are sure, one is likely: its name, a calling code, a way to write addresses or companies, the ending of the website's own address."""
    code, address, town = countries.code_of(case.value), case.found.get("address"), case.found.get("town")
    if not code:
        return None
    spot = f"{case.words} {address.value if address else ''}"
    near = countries.signs(code, spot, case.website)
    if code != "US" and not near and "written" in countries.signs("US", spot, case.website):
        code = "US"  # Georgia is a state as well, and Lebanon a town in Ohio
        near = countries.signs(code, spot, case.website)
    there = case.held(lambda text: quoted(case.words, text))
    if there and near & {"named", "phone", "written"}:
        in_the_address = bool(address) and bool(countries.signs(code, str(address.value), "") & {"named", "written"})
        return case.fact(there, True, code) if len(near) > 1 or in_the_address else case.fact(there, False, code)
    for its in case.passages:
        signs = countries.signs(code, its.text, case.website)
        if signs & {"phone", "written"} or ("named" in signs and countries.named(its.text) == {code}):
            return Fact(code, its.url, SURE if its.first_hand and len(signs) > 1 else LIKELY)
    if town:  # the ending of the website's own address, and a town; or the town alone, whose country the model knows
        return Fact(code, town.source, town.sure if "ending" in near else LIKELY)
    return case.fact(there, False, code) if there and near else None


def _founded(case: _Case) -> Fact | None:
    match, quote = re.fullmatch(rf"({words.YEAR})(?:-\d\d.*)?", case.value), case.words
    if not match or int(match[1]) > date.today().year:
        return None
    year = match[1]
    if year not in quote and not words.FOUNDED.search(plain(quote)):
        return None  # "for 20 years" is no year

    def says(text: str) -> bool:
        reach = 130 if year in quote else len(quote) + 12  # "1985 | year of foundation"
        return any(
            roughly(quote, near) and words.FOUNDED.search(plain(near))
            for near in _near(year, text, reach)
            if not _is_copyright(year, near) and not re.search(rf"{year}\s?\((?:est\.?|estimated?)\)", near, re.I)
        )

    if not (there := case.held(says)):
        return None
    said = plain(quote if words.FOUNDED.search(plain(quote)) else " ".join(_near(year, there.text)))
    plainly = words.FOUNDATION.search(said) or words.SINCE.search(said)
    if not plainly and re.search(r"\b(?:launched|opened|created|released)\b", said):
        return None  # a product is launched, a branch is opened
    if not words.FOUNDATION.search(said) and any(
        is_known(name) and not case.is_ours(name) for line in _before(year, there.text) for name in names_in(line)
    ):
        return None  # "Ann Lee, baker since 1985"
    others = {
        hit[0]
        for hit in re.finditer(rf"\b{words.YEAR}\b", case.everything)
        if words.FOUNDATION.search(plain(case.everything[max(0, hit.start() - 30) : hit.end() + 30]))
    }
    return case.fact(there, bool(plainly) and others <= {year}, int(year))


def _near(what: str, text: str, letters: int = 60) -> list[str]:
    return [text[max(0, hit.start() - letters) : hit.end() + letters] for hit in re.finditer(re.escape(what), text)]


def _before(what: str, text: str) -> list[str]:
    """The words of the same line in front of it."""
    return [
        re.split(r"[|\n]|\.\s", text[max(0, hit.start() - 70) : hit.start()])[-1]
        for hit in re.finditer(re.escape(what), text)
    ]


def _is_copyright(year: str, text: str) -> bool:
    return any(re.search(r"(?:©|\(c\)|copyright)[^|\n]{0,20}$", line, re.I) for line in _before(year, text))


def _size(case: _Case) -> Fact | None:
    there = case.held(lambda text: quoted(case.words, text))
    for phrase in (_tidy(case.words), *_phrases(case.words, there.text)) if there else ():
        if there and (its := people(phrase, case.value)):
            return case.fact(there, value=its, said=without_contacts(phrase)[:120].strip(" ,:|"))
    return None


def _phrases(quote: str, text: str) -> list[str]:
    """The line of the page in which a quote stands, and the same with the lines beside it: "100 | employees"."""
    text = text.replace("\n", " | ")
    its = r"\W{1,12}".join(map(re.escape, re.findall(r"\w+", quote)))
    hit = re.search(rf"(?<!\w){its}(?!\w)", text, re.I)
    if not hit:
        return []
    begin, end = text.rfind(" | ", 0, hit.start()) + 1, text.find(" | ", hit.end())
    end = len(text) if end < 0 else end
    line = text[max(begin, hit.start() - 60) : min(end, hit.end() + 60)]
    around = text[max(text.rfind(" | ", 0, max(0, begin - 1)) + 1, hit.start() - 50) : min(len(text), end + 50)]
    return [_tidy(line), _tidy(around)] if end - begin < 40 else [_tidy(line)]


def _phone(case: _Case) -> Fact | None:
    value = re.split(r"\s*(?:,|;|/(?=\s)|\bor\b|\boder\b)\s*", re.sub(r"(?i)^[^\d+(]+", "", case.value))[0].strip(" .-")
    digits = _digits(value)
    if (
        not 6 <= len(digits) <= 16
        or re.search(r"[^\W\d_]{4,}", value)
        or _NOBODYS_NUMBER.search(value)
        or _NO_PHONE.fullmatch(value)
    ):
        return None

    def printed(text: str) -> bool:
        for there in re.finditer(r"[+(\d][\d ()/.\-–‑ ]{4,}\d", text):
            before = fold(re.split(r"[|\n]", text[max(0, there.start() - 30) : there.start()])[-1])
            if _FAX.search(before) and not _TEL_AND_FAX.search(before):
                continue
            if any(hit.end() >= len(plain(before)) for hit in words.REGISTER.finditer(plain(before))):
                continue  # "KvK 87654321"
            if any(_same_number(digits, part) for part in (there[0], *re.split(r"\s*/\s*|\s{2,}", there[0]))):
                return not case.is_anothers(there[0], text)
        return False

    there = case.held(printed)
    return case.fact(there, value=value) if there else None


def _digits(number: str) -> str:
    return re.sub(r"\D", "", number.replace("(0)", ""))


def _same_number(digits: str, printed: str) -> bool:
    """The whole number: with or without the code of its country, and with or without the extension behind a hyphen."""
    there, short = _digits(printed), _digits(re.sub(r"\s?[-–]\s?\d{1,3}$", "", printed))
    return digits in (there, short) or (there.endswith(digits) and len(there) - len(digits) <= 4)


def _register(case: _Case) -> Fact | None:
    value = case.value
    longest = max(re.findall(r"\d[\d ./\-]*\d", value), key=len, default="")
    if len(re.sub(r"\D", "", longest)) < 4 or len(value) > 120:
        return None

    def says(text: str) -> bool:
        place = beside(value, text, 30, strict=False)
        labels_only = place is not None and all(words.REGISTER.fullmatch(one) for one in place.missing)
        return quoted(longest, text) and (quoted(value, text) or labels_only) and not case.is_anothers(longest, text)

    there, plainly = case.held(says), True
    if not there:  # the number is there, and its name is another one than the model says
        value, plainly = longest, False
        there = case.held(lambda text: longest in text and not case.is_anothers(longest, text))
    if not there:
        return None
    at = there.text.find(longest)
    line = re.split(r"[|\n]|\.\s", there.text[max(0, at - 60) : at])[-1]
    around = plain(there.text[max(0, at - 110) : at + len(longest) + 90])
    if not words.REGISTER.search(plain(value)):  # a bare number: its name stands in front of it on the page
        at = there.text.find(value if value in there.text else longest)
        name = _name_before(re.split(r"[|\n]", there.text[max(0, at - 45) : at])[-1]) if at > 0 else ""
        value = value if value in there.text else re.sub(r"^\D+", "", value)
        value = f"{name} {value}" if name else ""
    sentence = re.split(r"[|\n]|\.\s", there.text[max(0, at - 110) : at])[-1]
    if _DEPOSITED.search(plain(sentence)) or _OTHER_NUMBERS.search(plain(line)):
        return None
    if _ANY_NUMBER.match(plain(value)) and not _OF_A_COMPANY.search(around):
        return None
    legal = str(case.found["legal_name"].value) if "legal_name" in case.found else ""
    own = _of_its_own_part(value, legal, there.text, at)
    return case.fact(there, plainly and own == value, own) if own and _has_its_digits(own) else None


def _name_before(text: str, strictly: bool = False) -> str:
    """The name of a register at the end of a text: `Acme Ltd, Company No.` -> `Company No.`; strictly: with nothing but small words behind it."""
    for hit in re.finditer(r"(?<![\w(])[^\W\d_]", text):
        one = text[hit.start() :]
        name = words.REGISTER.match(plain(one)) if not re.search(r"\d", one) else None
        rest = plain(one)[name.end() :].split() if name else []
        if name and not (
            strictly and any(len(it) > 2 and it not in _SMALL_WORDS and not words.REGISTER.fullmatch(it) for it in rest)
        ):
            return " ".join(one.split())
    return ""


def _only_number(case: _Case) -> str:
    """The number of a register, when its own pages print one and no other: `Registered in England No. 1765396`. Not one behind the name of another company."""
    found: dict[str, str] = {}
    for line in (line for there in case.passages if there.first_hand for line in re.split(r"[|\n]", there.text)):
        for hit in _NUMBER.finditer(line):
            digits, before = re.sub(r"\D", "", hit[0]), line[max(0, hit.start() - 100) : hit.start()]
            name = _name_before(before[-45:], strictly=True)
            legal = [it.start() for it in words.LEGAL.finditer(before)]
            whose = " ".join(re.findall(r"\w+", before[: legal[-1]])[-3:]) if legal else ""
            if len(digits) < 6 or (whose and not case.is_ours(whose)):
                continue
            if name or re.search(r"(?i)\b(?:no|nr|number)\W{0,3}$", before):
                found.setdefault(digits, f"{name}{' ' if before[-1:].isspace() else ''}{hit[0]}" if name else "")
    return next(iter(found.values())) if len(found) == 1 else ""


def _of_its_own_part(value: str, legal: str, text: str, at: int) -> str:
    """`HRB 1234` is no number of a "GmbH & Co. KG", but of the GmbH that runs it: then the HRA beside it counts, and nothing without one."""
    if _PART_B.search(legal) and "HRA" in value and "HRB" not in value:
        return ""
    if not _PART_A.search(legal) or "HRA" in value or "HRB" not in value:
        return value
    near = [
        hit
        for hit in re.finditer(r"\bHRA\b\W{0,3}(?:Nr|Nummer)?\W{0,3}(?:\d{1,3}[ .]\d{3}|\d{1,6})(?!\d)", text)
        if abs(hit.start() - at) < 120
    ]
    return " ".join(min(near, key=lambda hit: abs(hit.start() - at))[0].split()) if near else ""


def _has_its_digits(value: str) -> bool:
    """`CIF: B 704246650` has one too many. Behind the name there may be the letters of a country: those of another one than ours have other numbers."""
    first = re.search(r"\d[\d ./\-–]*\d", value)
    name = flat(re.split(r"[,;|]", value[: first.start()])[-1]) if first else ""
    name = re.sub(r"^cif(?:es)?[a-w]$", "cifletter", re.sub(r"^ustid(?:nr)?(?!de|nr)[a-z]+$", "", name))
    known = [one for one in _DIGITS if re.fullmatch(rf"{one}(?:nr|no|nummer|number|numer)?(?:{_ITS_LETTERS})?", name)]
    return not (first and known) or str(len(re.sub(r"\D", "", first[0]))) in _DIGITS[max(known, key=len)].split("/")


_CHECKS: dict[str, Callable[[_Case], Fact | None]] = {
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
    """A general address on its own website: `info@acme.com` or `acme@acme.com`, never `ann.lee@acme.com` or `ann@annlee.com`."""
    called = {flat(website), flat(label_of(website))}
    called = {one for one in called.union(*({flat(name), slug(name)} for name in names)) if len(one) > 3}
    # Elsewhere only the whole name of a firm that does not sound like somebody: acmesheds@gmail.com, and not annlee@gmail.com.
    houses = {
        one for name in names if name.split() and not listed_first(name.split()[0]) for one in (flat(name), slug(name))
    }
    best: tuple[tuple[bool, bool, int, int], str, Passage] | None = None
    for place, there in enumerate(passages):
        for found in re.finditer(
            r"(?<![\w.+-])([a-z0-9][\w.+-]{0,40})@([\w-]{1,63}(?:\.[\w-]{1,63}){1,4})", there.text, re.I
        ):
            address = found[0].lower().rstrip(".")
            box, _, domain = address.partition("@")
            home = same_house(domain, website)
            own = home or flat(label_of(domain)) in called
            parts, mine = [one for one in re.split(r"[.\-_+\d]+", box) if one], flat(box)
            is_company = (
                len(mine) > 3
                and not re.search(r"[._]", box)
                and not listed_first(mine)
                and (
                    any(mine == one or (one.startswith(mine) and len(mine) >= 0.6 * len(one)) for one in called)
                    if own
                    else mine in houses
                )
            )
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
            of_a_part = len(parts) > 1 and not is_company  # info.leeds@ is that of a branch
            worth = not own, of_a_part, _BOXES.index(parts[0]) if is_general else 3, place
            if best is None or worth < best[0]:
                best = worth, address, Passage(there.url, there.kind, "", there.theirs and home and not of_a_part)
    return Fact(best[1], best[2].url, SURE if best[2].first_hand else LIKELY) if best else None
