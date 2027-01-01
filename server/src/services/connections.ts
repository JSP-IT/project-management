// What other apps of Business Suite know: customers, people, the hours of a project and its invoices. Each is asked when a
// page needs it, with the person's own token, and nothing of the answers is stored except what the person chooses. An app that
// does not answer is a normal state. Every answer is untrusted, so only what fits the contract is used.
import { z } from 'zod';
import type { Lang } from '../auth/sso-messages.ts';
import type { Config } from '../config.ts';
import { appName, appOfAddress, nameOfAddress } from '../suite/apps.ts';
import type { CallState, Logger, SuiteCalls } from '../suite/calls.ts';
import { isHttpUrl } from '../urls.ts';

/** Who asks: the token of the person, or null when they have to sign in again first. */
export interface Caller {
  accessToken: string | null;
  lang: Lang;
  log?: Logger | undefined;
}

export type State = CallState;
const LIMIT = 20;
const ID = /^[A-Za-z0-9_.:-]{1,80}$/;

const line = (max: number) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').trim())
    .pipe(z.string().max(max).regex(/^\P{Cc}*$/u));
/** A detail that is missing or that the forms here would not take is left empty. */
const detail = (max: number) => line(max).catch('');
const url = z.string().refine((s) => isHttpUrl(s)).catch('');
const answer = (app = z.string().regex(/^[a-z0-9-]{1,40}$/)) => z.object({ contract: z.literal(1), app, name: detail(100), items: z.array(z.unknown()).max(1000) });

const customer = z.object({
  id: z.string().regex(ID),
  name: line(200).pipe(z.string().min(1)),
  businessId: detail(50),
  contactPerson: detail(150),
  email: detail(255),
  phone: detail(50),
  address: z
    .string()
    .transform((s) => s.normalize('NFC').replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().max(500).regex(/^[\P{Cc}\n]*$/u))
    .catch(''),
  url,
});
const person = z.object({ id: z.string().regex(ID), name: line(200).pipe(z.string().min(1)), email: detail(254), team: detail(120), url });
/** The answer to `ids`. The record that is left of a merge tells the ids of the earlier ones. */
const customerRecord = customer.extend({
  mergedFrom: z
    .array(z.unknown())
    .transform((ids) => ids.filter((id): id is string => typeof id === 'string' && ID.test(id)))
    .catch([]),
});
export type FoundCustomer = z.output<typeof customer>;
export type FoundPerson = z.output<typeof person>;

export interface Source<T> {
  /** Null when the app did not tell its id. */
  app: string | null;
  name: string;
  state: State;
  items: T[];
}

/** The current details of the record that a customer was copied from. */
export interface CustomerNow {
  /** `not_connected`: the app of the record is not one of the directories of the setting. */
  state: State | 'not_connected';
  name: string;
  /** Null when the app does not have the record any more, or the person may not see it. Its id is another one after a merge. */
  record: FoundCustomer | null;
}

const minutes = z.int().nonnegative().max(1e9);
const hoursRow = z.object({ project: z.string(), minutes, approvedMinutes: minutes, billableMinutes: minutes });
/** `scope`: whose hours the sum has. `sums` is null when no project there is linked to this one. */
export interface ProjectHours {
  state: State;
  name: string;
  scope: 'all' | 'team' | 'own';
  sums: { minutes: number; approvedMinutes: number; billableMinutes: number } | null;
}

const amount = z
  .string()
  .regex(/^-?\d{1,12}(\.\d{1,2})?$/)
  .transform(Number);
const count = z.int().nonnegative().max(1e6);
const invoicesRow = z.object({ project: z.string(), count, invoiced: amount, outstanding: amount, drafts: count });
export interface ProjectInvoices {
  state: State;
  name: string;
  currency: string;
  sums: { count: number; invoiced: number; outstanding: number; drafts: number } | null;
}

const projectId = (id: number) => `project:${id}`;
/** The items that fit. One bad item does not hide the others. */
const fitting = <T>(schema: z.ZodType<T>, items: unknown[]): T[] => items.flatMap((item) => schema.safeParse(item).data ?? []);

export class Connections {
  private readonly apps: Config['apps'];
  private readonly calls: SuiteCalls;

  constructor(apps: Config['apps'], calls: SuiteCalls) {
    this.apps = apps;
    this.calls = calls;
  }

  /** Asks every directory in parallel. The answers keep the order of the setting. */
  customers(caller: Caller, q: string): Promise<Source<FoundCustomer>[]> {
    return Promise.all(this.apps.directory.map((address) => this.search(caller, address, nameOfAddress(address, caller.lang), 'directory', q, customer)));
  }

  /** Asks the app that a customer was copied from for the same record by its id. Only the answer of that app counts. */
  async customerNow(caller: Caller, { app, id }: { app: string; id: string }): Promise<CustomerNow> {
    const none = { name: appName(app, caller.lang), record: null };
    // An address that is known to be another app is not asked.
    const addresses = this.apps.directory.filter((address) => [null, app].includes(appOfAddress(address)));
    const query = new URLSearchParams({ ids: id }).toString();
    const sources = await Promise.all(
      addresses.map(async (address) => ({ known: appOfAddress(address) === app, ...(await this.list(caller, address, nameOfAddress(address, caller.lang), `directory?${query}`, customerRecord)) })),
    );
    const answered = sources.find((s) => s.app === app);
    if (!answered) {
      const failed = sources.filter((s) => s.state !== 'ok').sort((a, b) => Number(b.known) - Number(a.known))[0];
      return { ...none, state: failed?.state ?? 'not_connected' };
    }
    // An older version does not know `ids` and answers with its first customers.
    const { name } = answered;
    if (answered.items.some((c) => c.id !== id && !c.mergedFrom.includes(id))) return { ...none, name, state: 'unsupported' };
    const found = answered.items.find((c) => c.id === id) ?? answered.items[0];
    if (!found) return { ...none, name, state: 'ok' };
    const { mergedFrom: _merged, ...record } = found;
    return { state: 'ok', name, record };
  }

  async people(caller: Caller, q: string): Promise<Source<FoundPerson>[]> {
    return this.apps.people ? [await this.search(caller, this.apps.people, appName('staff-manager', caller.lang), 'people', q, person)] : [];
  }

  async hours(caller: Caller, id: number): Promise<ProjectHours | null> {
    const address = this.apps.hours;
    if (!address) return null;
    const none = { name: appName('timesheet', caller.lang), scope: 'all' as const, sums: null };
    const res = await this.ask(caller, address, `project-hours?ids=${projectId(id)}`);
    if (res.state !== 'ok') return { ...none, state: res.state };
    const parsed = answer().extend({ scope: z.enum(['all', 'team', 'own']) }).safeParse(res.body);
    if (!parsed.success) return this.badAnswer(caller, address, none);
    const { app, name, scope, items } = parsed.data;
    const { project, ...sums } = fitting(hoursRow, items).find((row) => row.project === projectId(id)) ?? {};
    return { state: 'ok', name: appName(app, caller.lang, name), scope, sums: project === undefined ? null : (sums as ProjectHours['sums']) };
  }

  async invoices(caller: Caller, id: number): Promise<ProjectInvoices | null> {
    const address = this.apps.invoices;
    if (!address) return null;
    const none = { name: appName('invoicing', caller.lang), currency: '', sums: null };
    const res = await this.ask(caller, address, `project-invoices?ids=${projectId(id)}`);
    if (res.state !== 'ok') return { ...none, state: res.state };
    const parsed = answer().extend({ currency: z.string().regex(/^[A-Z]{3}$/) }).safeParse(res.body);
    if (!parsed.success) return this.badAnswer(caller, address, none);
    const { app, name, currency, items } = parsed.data;
    const { project, ...sums } = fitting(invoicesRow, items).find((row) => row.project === projectId(id)) ?? {};
    return { state: 'ok', name: appName(app, caller.lang, name), currency, sums: project === undefined ? null : (sums as ProjectInvoices['sums']) };
  }

  private async search<T>(caller: Caller, address: string, expected: string, endpoint: string, q: string, schema: z.ZodType<T>): Promise<Source<T>> {
    const found = await this.list(caller, address, expected, `${endpoint}?${new URLSearchParams({ q, limit: String(LIMIT) }).toString()}`, schema);
    return { ...found, items: found.items.slice(0, LIMIT) };
  }

  private async list<T>(caller: Caller, address: string, expected: string, path: string, schema: z.ZodType<T>): Promise<Source<T>> {
    const none = { app: null, name: expected, items: [] };
    const res = await this.ask(caller, address, path);
    if (res.state !== 'ok') return { ...none, state: res.state };
    const parsed = answer().safeParse(res.body);
    if (!parsed.success) return this.badAnswer(caller, address, none);
    const { app, name, items } = parsed.data;
    return { app, name: appName(app, caller.lang, name), state: 'ok', items: fitting(schema, items) };
  }

  private async ask({ accessToken, lang, log }: Caller, address: string, path: string): Promise<{ state: State; body?: unknown }> {
    if (accessToken === null) return { state: 'sign_in' };
    return this.calls.call(`${address}/api/suite/${path}`, { method: 'GET', accessToken, lang }, log);
  }

  private badAnswer<T extends object>({ log }: Caller, address: string, none: T): T & { state: State } {
    log?.warn({ url: address }, 'an app of Business Suite sent an answer of the wrong shape');
    return { ...none, state: 'unavailable' };
  }
}
