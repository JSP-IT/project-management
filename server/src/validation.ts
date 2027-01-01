import { z } from 'zod';
import { MIN_PASSWORD_LENGTH } from './auth/password.ts';
import { ROLES } from './policy.ts';
import { isHttpUrl } from './urls.ts';

/** One line of text: trimmed, normalised and without control characters. */
const line = (max: number, min = 0) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').trim())
    .pipe(
      z
        .string()
        .min(min, 'required')
        .max(max, 'too_long')
        .regex(/^\P{Cc}*$/u, 'invalid_characters'),
    );

/** Free text, where line breaks are allowed. */
const text = (max: number) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .max(max, 'too_long')
        .regex(/^[\P{Cc}\n]*$/u, 'invalid_characters'),
    );

const email = z
  .string()
  .transform((s) => s.normalize('NFC').trim().toLowerCase())
  .pipe(z.email('invalid_email').max(254, 'too_long'));
const password = z.string().min(MIN_PASSWORD_LENGTH, 'too_short').max(200, 'too_long');
const locale = z.enum(['fi', 'en']);
const role = z.enum(ROLES);
const id = z.int().positive().max(Number.MAX_SAFE_INTEGER);
export const date = z.iso.date('invalid_date').refine((d) => d >= '1900-01-01' && d <= '2200-12-31', 'invalid_date');

export const idParams = z.strictObject({ id: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number) });

export const setupBody = z.strictObject({ name: line(120, 1), email, password, organizationName: line(120).default(''), locale, code: z.string().max(100).default('') });
export const loginBody = z.strictObject({ email: z.string().max(254).transform((s) => s.normalize('NFC').trim().toLowerCase()), password: z.string().max(200) });
/** `fromSuite`: the locale comes from the suite bar, so the dashboard already has it. */
export const profileBody = z.strictObject({ locale, fromSuite: z.boolean().default(false) });
export const passwordBody = z.strictObject({ currentPassword: z.string().max(200), newPassword: password });
export const settingsBody = z.strictObject({ organizationName: line(120) });

export const createUserBody = z.strictObject({ name: line(120, 1), email, password, role, locale: locale.default('fi') });
export const updateUserBody = z
  .strictObject({ name: line(120, 1), role, disabled: z.boolean(), password })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'empty');

const money = z.number().min(0, 'invalid_amount').max(999_999_999_999, 'invalid_amount').multipleOf(0.01, 'invalid_amount');
const hours = z.number().min(0, 'invalid_hours').max(100_000, 'invalid_hours').multipleOf(0.01, 'invalid_hours');
const httpUrl = z
  .string()
  .trim()
  .max(500, 'too_long')
  .refine((s) => isHttpUrl(s), 'invalid_url');

/** The ids of apps and of their records, as the integration contract of Business Suite defines them. */
const APP = /^[a-z0-9-]{1,40}$/;
const RECORD = /^[A-Za-z0-9_.:-]{1,80}$/;
const appId = z.string().regex(APP);
const recordId = z.string().regex(RECORD);

/** The customer of a project. Without `app` and `id` it was typed here. */
const customer = z
  .strictObject({
    name: line(200, 1),
    businessId: line(50).default(''),
    contactPerson: line(150).default(''),
    email: line(255).default(''),
    phone: line(50).default(''),
    address: text(500).default(''),
    app: appId.nullable().default(null),
    id: recordId.nullable().default(null),
    url: z.union([z.literal(''), httpUrl]).default(''),
  })
  .refine((c) => (c.app === null) === (c.id === null), 'invalid');

const projectFields = {
  /** Empty: the next free code. */
  code: line(30),
  name: line(200, 1),
  description: text(5000),
  status: z.enum(['planned', 'active', 'on_hold', 'completed']),
  ownerId: id.nullable(),
  startDate: date.nullable(),
  endDate: date.nullable(),
  plannedHours: hours.nullable(),
  billable: z.boolean(),
  hourlyRate: money.max(99_999_999, 'invalid_amount').nullable(),
  budget: money.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'invalid_currency'),
  customer: customer.nullable(),
};
export const createProjectBody = z.strictObject({ ...z.strictObject(projectFields).partial().shape, name: projectFields.name });
/** `version` is the one the person saw when they opened the form. */
export const updateProjectBody = z.strictObject({ ...z.strictObject(projectFields).partial().shape, version: z.int().positive() });

export const projectQuery = z.strictObject({
  q: z.string().max(100).default(''),
  /** `open`: planned, active and on hold. */
  status: z.enum(['open', 'planned', 'active', 'on_hold', 'completed', 'archived', 'all']).default('open'),
  kind: z.enum(['customer', 'internal']).optional(),
  late: z.literal('true').optional(),
  mine: z.literal('true').optional(),
});

export const memberBody = z
  .strictObject({
    userId: id.optional(),
    name: line(200, 1).optional(),
    email: z.union([z.literal(''), email]).default(''),
    responsibility: line(120).default(''),
    person: z.strictObject({ app: appId, id: recordId, url: z.union([z.literal(''), httpUrl]) }).optional(),
  })
  .refine((m) => m.userId !== undefined || m.name !== undefined, { path: ['name'], message: 'required' });
export const updateMemberBody = z.strictObject({ responsibility: line(120) });

export const milestoneBody = z.strictObject({ name: line(200, 1), dueDate: date });
export const updateMilestoneBody = z.strictObject({ name: line(200, 1), dueDate: date, done: z.boolean() }).partial();

const taskFields = {
  title: line(200, 1),
  description: text(4000),
  status: z.enum(['todo', 'doing', 'done']),
  assigneeId: id.nullable(),
  milestoneId: id.nullable(),
  dueDate: date.nullable(),
  estimatedHours: hours.nullable(),
};
export const createTaskBody = z.strictObject({ ...z.strictObject(taskFields).partial().shape, title: taskFields.title, parentId: id.nullable().default(null) });
export const updateTaskBody = z.strictObject({ ...z.strictObject(taskFields).partial().shape, version: z.int().positive() });
/** The task goes before another one with the same parent, or to the end. */
export const moveTaskBody = z.strictObject({ before: id.nullable() });

/** The most corrective actions in one file. */
export const MAX_IMPORT_TASKS = 200;
/** The file is checked by parseActionFile, which tells what is wrong with it. */
export const previewActionsBody = z.strictObject({ file: z.unknown() });
/** The chosen actions by their ids in the file, as the person left them. Without a project they go to a new one. */
export const importActionsBody = z
  .strictObject({
    file: z.unknown(),
    projectId: id.nullable(),
    name: line(200).default(''),
    tasks: z.array(z.strictObject({ id: z.string().max(50), title: taskFields.title, description: taskFields.description, dueDate: taskFields.dueDate })).min(1).max(MAX_IMPORT_TASKS),
  })
  .refine((b) => b.projectId !== null || b.name !== '', { path: ['name'], message: 'required' });

export const noteBody = z.strictObject({ text: text(10_000).pipe(z.string().min(1, 'required')) });
export const linkBody = z.strictObject({ title: line(200, 1), url: httpUrl });
export const costBody = z.strictObject({
  date,
  description: line(200, 1),
  amount: z
    .number()
    .min(-999_999_999_999, 'invalid_amount')
    .max(999_999_999_999, 'invalid_amount')
    .multipleOf(0.01, 'invalid_amount')
    .refine((n) => n !== 0, 'invalid_amount'),
});

export const sendTasksBody = z.strictObject({ app: appId, target: recordId, taskIds: z.array(id).min(1).max(50) });
export const lookupQuery = z.strictObject({ q: z.string().trim().max(100).default('') });
export const referencesBody = z.strictObject({ projectIds: z.array(id).min(1).max(5000) });
/** `replace`: the projects that are here now are deleted first, in the same transaction. */
export const restoreBody = z.strictObject({ document: z.unknown(), replace: z.boolean().default(false) });

export const auditQuery = z.strictObject({ before: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).optional() });

// Requests of Business Suite. A parameter that a later version of the contract adds is not an error.
const tz = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/)
  .refine((name) => {
    try {
      return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }));
    } catch {
      return false;
    }
  }, 'invalid_time_zone')
  .optional();
export const demoQuery = z.object({ tz });
/** The pages of the other apps' example records by key. Any fault refuses the whole request. */
export const demoLinksBody = z.object({
  links: z.record(z.string(), z.string().refine((url) => isHttpUrl(url, 2000), 'invalid_url')).refine((links) => Object.keys(links).length <= 100, 'too_many'),
});
export const feedQuery = z.object({ date: date.optional(), tz });
export const agendaQuery = z
  // An unknown scope is the same as none.
  .object({ from: date, to: date, tz, scope: z.unknown().optional() })
  .refine((p) => p.to >= p.from, { path: ['to'], message: 'before_start' })
  .refine((p) => Date.parse(p.to) - Date.parse(p.from) <= 92 * 86_400_000, { path: ['to'], message: 'too_long' });
const PROJECT_ID = /^project:([1-9]\d{0,14})$/;
const listLimit = z.coerce.number().int().min(1).max(50);
/** Which projects another app asks for: a search, or records it already refers to. */
export const projectsQuery = z.object({
  q: z.string().max(100).default(''),
  limit: listLimit.optional(),
  // An id that is well formed but not of this app is only not found.
  ids: z
    .string()
    .transform((s) => [...new Set(s.split(','))])
    .refine((ids) => ids.length <= 50 && ids.every((x) => RECORD.test(x)), { message: 'invalid_ids' })
    .transform((ids) => ids.map((x) => Number(PROJECT_ID.exec(x)?.[1] ?? 0)).filter((n) => n > 0))
    .optional(),
});
/** The other records of the same customer, as `app/id` separated by commas. */
const recordRefs = z
  .string()
  .transform((s) => (s === '' ? [] : [...new Set(s.split(','))]))
  .refine(
    (refs) =>
      refs.length <= 50 &&
      refs.every((ref) => {
        const [app = '', id = '', ...more] = ref.split('/');
        return APP.test(app) && RECORD.test(id) && more.length === 0;
      }),
    { message: 'invalid_refs' },
  );
export const customerRecordsQuery = z.object({
  customer: recordId,
  businessId: z.string().max(50).default(''),
  refs: recordRefs.default([]),
  limit: listLimit.default(20),
});

/** Null, a missing field and an empty text are the same for another app. */
const optional = (max: number) =>
  z
    .string()
    .nullish()
    .transform((s) => s ?? '')
    .pipe(line(max));
const decimal = (max: number) =>
  z
    .string()
    .regex(/^\d{1,12}(\.\d{1,2})?$/)
    .transform(Number)
    .pipe(z.number().max(max));
/** A project that another app asks for, such as Quotation Calculator of an accepted quotation. Unknown fields are ignored. */
export const projectDraftBody = z
  .object({
    name: line(200, 1),
    customer: z
      .object({
        app: appId.nullish(),
        id: recordId.nullish(),
        name: line(200, 1),
        businessId: optional(50),
        contactPerson: optional(150),
        email: optional(255),
        phone: optional(50),
        address: z
          .string()
          .nullish()
          .transform((s) => s ?? '')
          .pipe(text(500)),
      })
      .nullish(),
    startDate: date.nullish(),
    endDate: date.nullish(),
    budget: z.object({ amount: decimal(999_999_999_999), currency: z.string().regex(/^[A-Z]{3}$/) }).nullish(),
    tasks: z
      .array(z.object({ title: line(200, 1), estimatedHours: decimal(100_000).nullish() }))
      .max(100)
      .nullish(),
    notes: text(10_000).nullish(),
    source: z.object({ app: appId, id: recordId, title: line(200, 1), url: httpUrl }),
    repeat: z.boolean().default(false),
  })
  .refine((p) => !p.startDate || !p.endDate || p.endDate >= p.startDate, { path: ['endDate'], message: 'before_start' });
export const idempotencyKey = z.string().regex(RECORD).optional();

export const notificationsQuery = z.object({
  since: z.iso
    .datetime({ offset: true })
    .transform((s) => new Date(s))
    .optional(),
});

export type Customer = z.output<typeof customer>;
export type CreateProject = z.output<typeof createProjectBody>;
export type UpdateProject = z.output<typeof updateProjectBody>;
export type ProjectFilter = z.output<typeof projectQuery>;
export type NewMember = z.output<typeof memberBody>;
export type CreateTask = z.output<typeof createTaskBody>;
export type UpdateTask = z.output<typeof updateTaskBody>;
export type ImportActions = z.output<typeof importActionsBody>;
export type ProjectDraft = z.output<typeof projectDraftBody>;
