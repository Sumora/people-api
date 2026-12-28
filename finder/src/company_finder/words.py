"""The words by which a page speaks of itself: founded when, how many people, registered where. Yours is missing? Add it here, no program needs to change.

They are looked for in text without capitals and accents (`plain`), so "Gegründet" is written "gegrundet" here."""

from __future__ import annotations

import re

from whorunsit.words import WORD, fold

YEAR = r"(?:1[6-9]\d\d|20[0-4]\d)"

FOUNDED = re.compile(
    r"\b(?:since|found(?:ed|ing|ation|ingdate)|established|establishment|estab?\.?|est|incorporated|started|began|begun|start(?:ed)? in|opened|formed|born|launched|created|origins?|roots|"
    r"in business|"
    r"seit|gegr(?:undet|undung)?|grund(?:ete|eten|ung|ungsjahr)|entstanden|depuis|fondee?s?|creee?s?|creation|fondation|nee? en|"
    r"dal|fondat[aoe]|nat[ao]|nasce|fondazione|costituit[ao]|desde|fundad[ao]s?|fundacion|fundacao|fundou|nacio|nasceu|creada|iniciou|constituida|"
    r"sinds|opgericht|gesticht|ontstaan|sedan|grundat|grundades|siden|grunnlagt|grundlagt|etablert|etableret|stiftet|startet|perustettu|vuodesta|vuonna|"
    r"od|roku|zalozon[aey]|zalozeni\w*|powstal[aoi]?|istnieje|vznikl[ao]?|zalozen[aoy]?|vznik|zalozil\w*|"
    r"alapit\w*|alakult|ota|din|infiintat[ae]?|fondat[ae]?|anul|osnovan[aoi]?|utemeljen[ao]?|pocel[aoi]?|ustanovljen[ao]?|"
    r"основан\w*|создан\w*|работает|с|от|през|години|году|года|заснован\w*|з|створен\w*|"
    r"ikurt[ao]s?|ikurta|nuo|dibinat[as]?|kops|asutat\w*|aastast|"
    r"ιδρυθηκε|απο|ετος|kurul\w*|yilinda|beri|sejak|berdiri|didirikan|tu nam|thanh lap|"
    r"תאסיס|נוסד\w*|מאז|تاسست|منذ|تأسست)\b|"
    r"\d\s?(?:年|년)|(?:创立|成立|創業|設立|创建|始于|설립|창립)",
    re.I,
)
#: Of these, the ones that are said of a company and hardly of anything else: a product is launched, a shop is opened.
FOUNDATION = re.compile(
    r"\b(?:found(?:ed|ing|ation|ingdate)|established|estab?|est|incorporated|gegr(?:undet)?|grundung\w*|fondee?|fondat[ao]|fondazione|costituit[ao]|fundad[ao]|fundacion|fundacao|constituida|opgericht|gesticht|"
    r"grundat|grundades|grunnlagt|grundlagt|etablert|etableret|stiftet|perustettu|zalozon\w*|zalozeni\w*|zalozen\w*|alapit\w*|infiintat[ae]?|osnovan[aoi]?|utemeljen[ao]?|ustanovljen[ao]?|основан\w*|заснован\w*|"
    r"ikurt\w*|dibinat\w*|asutat\w*|ιδρυθηκε|kurul\w*|didirikan|berdiri|thanh lap)\b|创立|成立|創業|設立|설립|창립",
    re.I,
)
SINCE = re.compile(
    r"\b(?:since|seit|depuis|dal|desde|sinds|sedan|siden|od|ota|din|nuo|kops|aastast|с|от|з|από|απο|beri|sejak|tu nam|in business)\b",
    re.I,
)
PEOPLE = re.compile(
    r"\b(?:employ(?:ees?|s|ed)|numberofemployees|(?:company|firm|team) size|staff|workforce|colleagues|team ?members?|team|people|persons?|professionals|specialists|experts|workers|crew|headcount|associates|craftsmen|engineers|"
    r"mitarbeiter\w*|mitarbeitend\w*|beschaftigt\w*|angestellt\w*|kolleg\w*|personen|menschen|fachkraft\w*|kopfe|"
    r"collaborat(?:eurs?|rices?|ori)|operat(?:ori|rici)|lavoratori|salaries|employes|effectifs?|personnes|dipendenti|persone|addetti|"
    r"empleados|trabajadores|colaboradores|personas|profesionales|funcionarios|profissionais|pessoas|"
    r"medewerkers?|werknemers|collega s?|collegas|mensen|vakmensen|anstallda|medarbetare|ansatte|medarbejdere|tyontekija\w*|henkilo\w*|"
    r"pracownik\w*|osob\w*|specjalist\w*|zamestnan\w*|zamestnanc\w*|lidi|alkalmazott\w*|munkatars\w*|dolgozo\w*|"
    r"angajati|salariati|specialisti|oameni|zaposlen\w*|djelatnik\w*|radnik\w*|"
    r"служител\w*|сотрудник\w*|работник\w*|специалист\w*|человек|людей|співробітник\w*|працівник\w*|"
    r"darbuotoj\w*|darbinie\w*|tootaja\w*|εργαζομεν\w*|calisan\w*|personel|karyawan|nhan vien)\b|"
    r"员工|員工|社員|従業員|직원|人",
    re.I,
)
#: What stands in front of the number under which a company is registered. Its own name for it is kept: "HRB 12345", "KvK 12345678".
REGISTER = re.compile(
    r"\b(?:tax (?:id|no|number)|steuernummer|hr ?[ab]|handelsregister\w*|registergericht|amtsgericht|firmenbuch\w*|fn|uid(?: nr)?|che|"
    r"company (?:no|number|reg\w*|registration)|compan(?:y|ies) house|registered (?:in|number|no|office|company)|registration (?:no|number)|reg(?:istration)? ?(?:no|nr|number)|"
    r"charity (?:no|number)|registered charity|abn|acn|nzbn|"
    r"siren|siret|rcs|r c s|rna|kbo|bce|ondernemingsnummer|numero d entreprise|kvk|k v k|kamer van koophandel|"
    r"cvr|org(?:anisasjons|anisations)? ?(?:nr|nummer|no)|(?:business id )?y tunnus|krs|regon|nip|ico|ic|spisova znacka|"
    r"cegjegyzekszam|cegjegyzek|adoszam|cui|cif|(?:nr )?(?:ord )?reg(?:istrul)? ?com(?:ertului)?|oib|mbs|maticni broj|mb|pib|maticna stevilka|"
    r"cnpj|cuit|nit|ruc|rut|rfc|nif|nipc|p ?iva|partita iva|p i|c ?f|codice fiscale|rea|r e a|registro (?:mercantil|imprese|delle imprese)|"
    r"инн|огрн|огрнип|кпп|еик|булстат|єдрпоу|едрпоу|"
    r"imones kodas|i k|reg\.? ?nr|registracijas numurs|registrikood|"
    r"cin|gstin?|llpin|uen|ssm|nib|npwp|αφμ|γεμη|gemi|mersis|vergi no|ein|dun|"
    r"vat|tva|ust ?id\w*|btw|mwst|moms|pvm|dic|dph|iva)\b",
    re.I,
)
#: As pages write them: in small letters half of these are ordinary words of some language.
LEGAL = re.compile(
    r"©|\b(?:GmbH|GMBH|mbH|AG|KG|KGaA|OHG|GbR|UG|e\.\s?K\.|e\.\s?V\.|eG|Ltd|LTD|Limited|LIMITED|LLC|L\.L\.C|LLP|Inc|INC|Incorporated|Corp|CORP|Corporation|PLC|plc|Pty|PTY|Pte|PTE|Pvt|PVT|"
    r"SARL|S\.A\.R\.L|SAS|S\.A\.S|SASU|EURL|SA|S\.A|S\.?[rR]\.?[lL]|SRL|S\.?p\.?A|SPA|SNC|Ltda|LTDA|EIRELI|EPP|ME|S\.L|SL|SLU|Lda|LDA|B\.?V|N\.?V|VOF|V\.O\.F|BVBA|"
    r"AB|A/S|AS|ASA|ApS|APS|Oy|OY|Oyj|[sS][pP]\.? ?[zZ] ?[oO]\.? ?[oO]|[sS]\. ?[rR]\. ?[oO]|a\. ?s\.|[kK]ft|KFT|[zZ]rt|ZRT|Bt|[dD]\.? ?[oO]\.? ?[oO]|d\.d|UAB|MB|SIA|OÜ|"
    r"ООО|ОАО|ЗАО|ПАО|АО|ИП|ТОВ|ПП|ЕООД|ООД|АД|ЕТ|ΑΕ|ΕΠΕ|ΙΚΕ|ΟΕ|A\.Ş|Şti|PT|CV|Sdn)\b|株式会社|有限会社|有限公司|주식회사"
)
CONTACT = re.compile(
    r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,4}|(?:\+|\b00)\d[\d ()/.\-–]{6,}\d|\b(?:tel|phone|telefon\w*|telefono|telefone|tlf|telephone|call|fon|mob|gsm|t)\b\.?\s?:?\s?[+(\d][\d ()/.\-–]{5,}\d|"
    r"\(\d{2,5}\)\s?\d[\d .\-–]{4,}\d|\b\d{3}[ .\-]\d{3}[ .\-]\d{4}\b",
    re.I,
)
#: A postal code with a town beside it, or a street with its number.
PLACE = re.compile(
    r"\b[A-Z]{2}\.?,?\s+\d{5}(?:-\d{4})?\b|\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b|\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b|\b(?:[A-Z]{1,2}-)?\d{2,3}[ -]?\d{2,3}\s+[A-ZÀ-ŽА-Я][^\W\d_]{2,}|\b\d{4}\s?[A-Z]{2}\b|"
    r"(?i:\b(?:street|st\.|road|rd\.?|avenue|ave\.?|lane|drive|boulevard|blvd|suite|p\.?\s?o\.?\s?box|stra(?:ße|sse)|str\.|\w+(?:straße|strasse|straat|weg|laan|gatan|gata|vej|veien|gade|katu|utca)|platz|"
    r"rue|avenue|chemin|via|viale|piazza|calle|avenida|av\.|rua|travessa|ul\.|ulica|al\.|ulice|tér|út|strada|bulevardul|ул\.|улица|бул\.|g\.|gatvė|iela|οδός|cad\.|sok\.|mah\.|jalan|jl\.)\b)",
)
STREET = re.compile(
    r"(?i)\b(?:street|st\.|road|rd\b|avenue|ave\b|lane|drive|boulevard|blvd|square|suite|plaza|highway|p\.?\s?o\.?\s?box|postfach|stra(?:ße|sse)|str\.|\w+(?:straße|strasse|str\.|straat|weg|laan|plein|gatan|gata|vägen|vej|veien|gade|katu|tie|utca)|"
    r"platz|rue|chemin|via|viale|piazza|corso|calle|avenida|av\.|carrer|rua|travessa|ul\.|ulica|aleja|al\.|ulice|náměstí|tér|út|strada|str|bulevardul|calea|ул\.|улица|бул\.|проспект|вул\.|g\.|gatvė|pr\.|iela|οδός|cad\.|sok\.|mah\.|jalan|jl\.)(?!\w)"
)
POSTAL_CODE = re.compile(
    r"\b(?:[A-Z]{1,2}-)?(?:\d{5}(?:-\d{3,4})?|\d{2}-\d{3}|\d{3} \d{2}|\d{4}(?:\s?[A-Z]{2})?)\b(?=[,\s|]|$)|\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b|\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b|\b[A-Z]\d[\dW]\s?[A-Z\d]{4}\b"
)
NOT_OURS = re.compile(r"cookie|gdpr|consent|slapuk|analytics|javascript|recaptcha|your cart|skip to|browser", re.I)


def plain(text: str) -> str:
    """Small letters without accents, words with one space between them, in every alphabet."""
    return " ".join(WORD.findall(fold(text)))


def flat(text: str) -> str:
    """The same without the spaces: how "Sperrin Metal" and "sperrin-metal" are compared."""
    return "".join(WORD.findall(fold(text)))


def founded(line: str) -> bool:
    """Does this line tell a year together with a word for beginning?"""
    return re.search(rf"\b{YEAR}\b", line) is not None and FOUNDED.search(plain(line)) is not None


def counts_people(line: str) -> bool:
    text = plain(line)
    return any(re.search(r"\d", text[max(0, hit.start() - 40) : hit.end() + 25]) for hit in PEOPLE.finditer(text))


def says_who(line: str) -> bool:
    """A number of a register, or a name with a legal form."""
    text = plain(line)
    return bool(re.search(r"\d", text) and REGISTER.search(text)) or LEGAL.search(line) is not None


_TENS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen"
#: Small numbers in words, folded. Left out is what means something else in another language: once, sei.
NUMBERS = {
    word: number
    for row in (
        _TENS,
        "- - zwei drei vier funf sechs sieben acht neun zehn elf zwolf",
        "- - deux trois quatre cinq six sept huit neuf dix onze douze",
        "- - due tre quattro cinque - sette otto nove dieci undici dodici",
        "- - dos tres cuatro cinco seis siete ocho nueve diez - doce",
        "- - dois - quatro cinco seis sete oito nove dez onze doze",
        "- - twee drie vier vijf zes zeven acht negen tien elf twaalf",
        "- - dwoch trzech czterech pieciu szesciu siedmiu osmiu dziewieciu dziesieciu - dwunastu",
    )
    for number, word in enumerate(row.split())
    if word != "-" and number > 1
}


def several(text: str) -> tuple[str, ...]:
    """A list of words, written as running text."""
    return tuple(text.split())
