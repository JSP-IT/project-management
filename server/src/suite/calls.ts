// Calls from this app's server to the Business Suite dashboard and to the other apps, with the signed-in person's own
// access token. The other end accepts the token because the provider puts every client the person has a role in into its
// audience, and it applies the person's own role there. No service accounts and no shared secrets.
import * as client from 'openid-client';
import { OidcUnavailableError, type OidcClient } from '../auth/oidc.ts';
import { providerSession, saveProviderSession } from '../auth/sessions.ts';
import type { Lang } from '../auth/sso-messages.ts';
import type { Db } from '../db/database.ts';

/** Refresh the access token when it expires within this many milliseconds. */
export const REFRESH_MARGIN_MS = 30_000;
/** Answers larger than this are not read. */
const MAX_ANSWER_BYTES = 1_000_000;

export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** Time limit of one call to another app. */
export const CALL_TIMEOUT_MS = 5_000;

/**
 * How the other end answered: `ok`; `sign_in` when the person must sign in again (no token, or it was not accepted);
 * `forbidden` when the person has no role there; `unsupported` when that version does not have the endpoint;
 * `unavailable` for anything else, such as a network error, a timeout or an answer that is too large or not JSON.
 */
export type CallState = 'ok' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';
export interface CallResult {
  state: CallState;
  /** HTTP status of the answer, 0 without one. */
  status: number;
  /** Of a success, undefined when it had no content. Untrusted: whoever uses it checks its shape. */
  body?: unknown;
}

const stateOf = (status: number): CallState => (status === 401 ? 'sign_in' : status === 403 ? 'forbidden' : status === 404 || status === 405 ? 'unsupported' : 'unavailable');

/** The text of an answer, or null when it is larger than what is read. The rest of it is then not received. */
async function limitedText(res: Response): Promise<string | null> {
  if (Number(res.headers.get('content-length') ?? '0') > MAX_ANSWER_BYTES) {
    await res.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_ANSWER_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class SuiteCalls {
  private readonly db: Db;
  private readonly oidc: OidcClient;
  private readonly now: () => Date;
  private readonly fetch: typeof fetch;
  /** Look-ups in progress per session, so that parallel calls never use one refresh token twice. */
  private readonly refreshing = new Map<string, Promise<string | null>>();

  constructor(deps: { db: Db; oidc: OidcClient; now: () => Date; fetch: typeof fetch }) {
    this.db = deps.db;
    this.oidc = deps.oidc;
    this.now = deps.now;
    this.fetch = deps.fetch;
  }

  /**
   * The person's access token for the session `sessionToken`, refreshed first when it expires within 30 seconds.
   * Null means there is none to use: the session began with a password, or the refresh failed.
   */
  accessToken(sessionToken: string, log?: Logger): Promise<string | null> {
    const running = this.refreshing.get(sessionToken);
    if (running) return running;
    const token = this.currentToken(sessionToken, log).finally(() => this.refreshing.delete(sessionToken));
    this.refreshing.set(sessionToken, token);
    return token;
  }

  private async currentToken(sessionToken: string, log?: Logger): Promise<string | null> {
    const provider = await providerSession(this.db, sessionToken);
    if (!provider?.tokens) return null;
    const { accessToken, refreshToken, expiresAt } = provider.tokens;
    if (expiresAt - this.now().getTime() > REFRESH_MARGIN_MS) return accessToken;
    const forget = () => saveProviderSession(this.db, sessionToken, { ...provider, tokens: null });
    if (!refreshToken) {
      await forget();
      return null;
    }
    try {
      const tokens = await this.oidc.refresh(refreshToken, this.now().getTime());
      await saveProviderSession(this.db, sessionToken, { ...provider, tokens });
      return tokens.accessToken;
    } catch (err) {
      // The provider refused the refresh token (expired, revoked or used): forget the tokens. Other failures (the
      // provider not reachable) keep them for the next try. Only the error's kind is logged, never a token.
      const refused = err instanceof client.ResponseBodyError;
      if (refused) await forget();
      log?.info({ reason: refused ? err.error : err instanceof OidcUnavailableError ? 'provider_unreachable' : 'refresh_failed' }, 'single sign-on token refresh failed');
      return null;
    }
  }

  /** Asks the other end with the person's access token. Never throws, and follows no redirects. */
  async call(
    url: string,
    opts: { method: 'GET' | 'POST' | 'PUT'; accessToken: string; lang: Lang; timeoutMs?: number; body?: unknown; headers?: Record<string, string> },
    log?: Logger,
  ): Promise<CallResult> {
    // The query can have the name of the one who was searched for.
    const address = url.split('?')[0];
    try {
      const res = await this.fetch(url, {
        method: opts.method,
        headers: {
          ...opts.headers,
          Accept: 'application/json',
          'Accept-Language': opts.lang,
          Authorization: `Bearer ${opts.accessToken}`,
          ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? CALL_TIMEOUT_MS),
      });
      if (!res.ok || res.status === 204) {
        // Read to the end, so that the connection can be used again.
        await res.body?.cancel();
        if (res.ok) return { state: 'ok', status: res.status };
        log?.info({ url: address, status: res.status }, 'an app of Business Suite refused a call');
        return { state: stateOf(res.status), status: res.status };
      }
      const text = await limitedText(res);
      if (text === null) {
        log?.warn({ url: address }, 'an app of Business Suite sent too large an answer');
        return { state: 'unavailable', status: res.status };
      }
      return { state: 'ok', status: res.status, body: JSON.parse(text) };
    } catch (err) {
      log?.warn({ url: address, reason: err instanceof Error ? err.name : 'error' }, 'an app of Business Suite gave no usable answer');
      return { state: 'unavailable', status: 0 };
    }
  }
}
