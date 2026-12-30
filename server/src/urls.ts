/** True for an absolute http(s) address. Nothing else from a person or another app is ever linked. */
export function isHttpUrl(value: unknown, max = 500): value is string {
  if (typeof value !== 'string' || value.length > max || !/^https?:\/\//i.test(value)) return false;
  return URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);
}
