/** HTML with one rule: everything put into it is escaped, unless it is HTML made here. */
export class Html {
  constructor(readonly text: string) {}
}

export const escape = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

type Part = Html | string | number | null | undefined | false | Part[];

const show = (p: Part): string => {
  if (p === null || p === undefined || p === false) return "";
  if (Array.isArray(p)) return p.map(show).join("");
  return p instanceof Html ? p.text : escape(String(p));
};

export function html(strings: TemplateStringsArray, ...parts: Part[]): Html {
  return new Html(strings.reduce((out, s, i) => out + show(parts[i - 1]) + s));
}
