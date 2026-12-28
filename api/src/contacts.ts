/**
 * This API gives out no e-mail addresses and no telephone numbers of persons. The finder reads web
 * pages, and both can stand in any sentence there. So they are taken out of all free text here.
 */
const MAIL = /[^\s@＠<>()[\]"“”',;:|]{1,64}\s?[@＠]\s?(?:[\p{L}\p{N}-]{1,63}\.){1,5}\p{L}{2,24}/gu;
const MAIL_IN_WORDS = /[\p{L}\p{N}._+-]{1,64}\s?[[({]\s?(?:at|ät|arroba|chiocciola|@)\s?[\])}]\s?[\p{L}\p{N}-]{1,63}(?:\s?(?:\.|[[({]\s?(?:dot|punkt|punto|point)\s?[\])}])\s?[\p{L}\p{N}-]{1,63}){1,4}/giu;

/** A number after one of these words is a telephone number, however short it is. */
const AFTER_WORD = /(?<![\p{L}\p{N}])(?:tel(?:e(?:ph|f)on[eo]?)?|t[eé]l(?:[eé]phone)?|tel[eé]fono|phone|call|mobile?|mobil|m[oó]vil|cell|handy|fax|whats\s?app|ph|durchwahl|ext)\b[.:\s]{0,4}(?=[+(\d])[+\d][\d\s().\/‐-―-]{4,24}\d|(?<![\p{L}\p{N}])(?:tel|phone|mobile|fax|call)\b[.:\s]{0,4}\([\d\s().\/‐-―-]{5,24}\d/giu;
/** Everything that is long enough and made like one. What it is not is said in looksLikePhone. */
const NUMBER = /(?<![\p{L}\p{N}.,])(?:\+\s?|\()?\d[\d\s().\/‐-―-]{6,26}\d(?![\p{L}\p{N}])/gu;

const YEAR_DATE = /^(?:\d{1,2}[.\/-]\s?\d{1,2}[.\/-]\s?(?:19|20)\d\d|(?:19|20)\d\d[.\/-]\d{1,2}[.\/-]\d{1,2})(?!\d)/;

function looksLikePhone(raw: string, before: string, after: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return false;
  const grouped = /^\+?\d{1,3}(?:[ .\u00a0\u202f]\d{3})+$/.test(raw);
  // Amounts: 10 000 000 people, $912 345 678.
  if (grouped && /(?:000)+$/.test(digits)) return false;
  if (/[$€£¥₹]\s?$/.test(before) || /^\s?(?:[$€£¥₹%]|(?:usd|eur|euros?|dollars?|million|people|users|customers|rupees|z[lł]|kr)\b)/i.test(after)) return false;
  if (raw.startsWith("+") || /^\(?00/.test(raw)) return true;
  if (YEAR_DATE.test(raw)) return false;
  if (digits.length < 9) return false;
  if (/^\(?0\d/.test(raw)) return true; // 030 1234567, (0171) 123 45 67
  if (/^\(?\d{3}\)?[\s.\/‐-―-]{1,3}\d{3}[\s.‐-―-]\d{4}$/.test(raw)) return true; // (512) 555-0100
  if (/^\d{3}[ .-]\d{3}[ .-]\d{3}$/.test(raw)) return true; // 600 123 123
  return /^\d{9,15}$/.test(raw) || /^\d{5}[ -]\d{5}$/.test(raw); // 98765 43210
}

/** Text without e-mail addresses and telephone numbers, and without the commas they leave behind. */
export function withoutContacts(text: string): string {
  const clean = text
    .replace(MAIL_IN_WORDS, " ")
    .replace(MAIL, " ")
    .replace(AFTER_WORD, " ")
    .replace(NUMBER, (raw: string, at: number, all: string) => (looksLikePhone(raw, all.slice(Math.max(0, at - 3), at), all.slice(at + raw.length, at + raw.length + 12)) ? " " : raw));
  if (clean === text) return text;
  return clean
    .replace(/\(\s*\)|\[\s*\]|<\s*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ (?=[,;.)])/g, "")
    .replace(/([,;|·(])(?:\s*[,;|·])+/g, "$1")
    .replace(/^[\s,;:|·–-]+|[\s,;:|·(–-]+$/g, "");
}

/** Mailboxes that belong to a house and not to a person, without the signs between their words. */
const GENERAL = new Set(
  `info infos information contact contactus office hello mail email post kontakt contacto contato contatti contatto kontakti kontaktai enquiries enquiry inquiries inquiry general biuro firma company
hi hey hola ola ciao bonjour hallo hej ufficio segreteria sekretariat secretariat secretaria secretary bureau buero buro zentrale empfang reception recepcja recepcion recepcao accueil
admin administration administracion administracao amministrazione administracja verwaltung direction agence studio team
sales vendas ventas vente ventes vendite commerciale comercial commercial verkoop vertrieb verkauf sprzedaz prodaja myynti salg forsaljning
support help helpdesk service servis serwis kundenservice klantenservice customerservice customercare care customer
orders order bestellung bestellungen shop store booking bookings reservations reservation reservierung business partners partner partnerships press presse media marketing pr news newsletter
jobs careers career karriere hr recruiting bewerbung legal impressum privacy datenschutz billing accounts accounting buchhaltung invoice feedback ask welcome web webmaster website online`.split(/\s+/),
);

/**
 * Only the address of a house: a general word (info, sales, kontakt), or the website's own name on
 * its own domain (acme@acme.com). ann.lee@, jsmith@smith.com and office.okafor@ are persons.
 */
export function isGeneralMail(mail: string, website: string): boolean {
  const at = mail.lastIndexOf("@");
  const box = mail.slice(0, at).toLowerCase();
  const domain = mail.slice(at + 1).toLowerCase();
  if (domain === website && box === website.split(".")[0]) return true;
  const words = box.replace(/\d{1,2}$/, "").split(/[._+-]+/).filter(Boolean);
  return words.length > 0 && (GENERAL.has(words.join("")) || words.every((w) => GENERAL.has(w)));
}
