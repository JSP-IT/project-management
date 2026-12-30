/** What a person wrote as a number, with a decimal comma or a point. A text that is not a number goes as it is, and the server refuses the field. */
export function toNumber(text: string): number | string | null {
  const plain = text.replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (plain === '') return null;
  return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : text;
}
/** A number for a text field, in the way of the language. */
export const toText = (n: number | null, locale: string) => (n === null ? '' : String(n).replace('.', locale === 'fi' ? ',' : '.'));

/** Today by the clock of this computer, as YYYY-MM-DD. */
export function today(plusDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + plusDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
