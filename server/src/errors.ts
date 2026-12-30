/** An error whose message and code are safe to show to the person who made the request. */
export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  /** More fields for the answer. */
  readonly extra: object;

  constructor(statusCode: number, message: string, code: string, extra: object = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`, 'not_found');
export const forbidden = () => new HttpError(403, 'You do not have permission to do this', 'forbidden');
export const conflict = (message: string, code: string) => new HttpError(409, message, code);
