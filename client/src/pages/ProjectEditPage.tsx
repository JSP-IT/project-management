import { useState, type FormEvent, type HTMLInputTypeAttribute } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api/client.ts';
import { STATUSES, type AccountChoice, type CustomerDetails, type FoundCustomer, type Project, type Status } from '../api/types.ts';
import { appName } from '../apps.ts';
import { useAuth } from '../auth.tsx';
import { Lookup } from '../components/Lookup.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import type { MessageKey } from '../i18n/en.ts';
import { useI18n } from '../i18n/index.tsx';
import { toNumber, toText } from '../numbers.ts';

const NO_CUSTOMER = { name: '', businessId: '', contactPerson: '', email: '', phone: '', address: '', app: null as string | null, id: null as string | null, url: '' };
const CUSTOMER_FIELDS: [keyof CustomerDetails, MessageKey, HTMLInputTypeAttribute, number][] = [
  ['name', 'field.name', 'text', 200],
  ['businessId', 'field.businessId', 'text', 50],
  ['contactPerson', 'field.contactPerson', 'text', 150],
  ['email', 'field.email', 'email', 255],
  ['phone', 'field.phone', 'tel', 50],
];

const formOf = (p: Project | null, locale: string, me: number) => ({
  name: p?.name ?? '',
  code: p?.code ?? '',
  description: p?.description ?? '',
  status: p?.status ?? ('planned' as Status),
  ownerId: String(p ? (p.ownerId ?? '') : me),
  startDate: p?.startDate ?? '',
  endDate: p?.endDate ?? '',
  plannedHours: toText(p?.plannedHours ?? null, locale),
  billable: p?.billable ?? false,
  hourlyRate: toText(p?.money?.hourlyRate ?? null, locale),
  budget: toText(p?.money?.budget ?? null, locale),
  currency: p?.money?.currency ?? 'EUR',
  hasCustomer: p?.customer != null,
  customer: p?.customer ?? NO_CUSTOMER,
});
type Form = ReturnType<typeof formOf>;

/** What the server gets of a form. A field that did not change is left out, so that saving never undoes something else. */
const bodyOf = (f: Form) => ({
  name: f.name,
  code: f.code,
  description: f.description,
  status: f.status,
  ownerId: f.ownerId ? Number(f.ownerId) : null,
  startDate: f.startDate || null,
  endDate: f.endDate || null,
  plannedHours: toNumber(f.plannedHours),
  billable: f.hasCustomer && f.billable,
  hourlyRate: toNumber(f.hourlyRate),
  budget: toNumber(f.budget),
  currency: f.currency.trim().toUpperCase(),
  customer: f.hasCustomer ? f.customer : null,
});

export function ProjectEditPage() {
  const { id } = useParams();
  const { data, error } = useLoader(async () => {
    const [project, accounts] = await Promise.all([id ? api.get<Project>(`/api/projects/${id}`) : null, api.get<AccountChoice[]>('/api/accounts')]);
    return { project, accounts };
  }, [id]);
  if (!data || (id && String(data.project?.id) !== id)) return error ? <ErrorNotice error={error} /> : <Loading />;
  if (data.project && !data.project.canManage) return <NotAllowed project={data.project} />;
  return <ProjectForm key={id ?? 'new'} {...data} />;
}

function NotAllowed({ project }: { project: Project }) {
  const { t } = useI18n();
  return (
    <>
      <Notice kind="error">{t(project.archived ? 'error.archived' : 'common.forbidden')}</Notice>
      <Link to={`/projects/${project.id}`} className="button">
        {project.name}
      </Link>
    </>
  );
}

function ProjectForm({ project, accounts }: { project: Project | null; accounts: AccountChoice[] }) {
  const { t, locale } = useI18n();
  const { user, status, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [before] = useState(() => formOf(project, locale, user!.userId));
  const [form, setForm] = useState(before);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);
  const customerError = (field: string) => errors[`customer.${field}`];
  const set = (change: Partial<Form>) => setForm({ ...form, ...change });
  const setCustomer = (change: Partial<Form['customer']>) => set({ customer: { ...form.customer, ...change } });

  const pick = ({ url, id, name, businessId, contactPerson, email, phone, address }: FoundCustomer, app: string) =>
    set({ customer: { name, businessId, contactPerson, email, phone, address, app, id, url } });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const old = bodyOf(before) as Record<string, unknown>;
    const changes = Object.fromEntries(Object.entries(bodyOf(form)).filter(([field, value]) => !project || JSON.stringify(value) !== JSON.stringify(old[field])));
    try {
      let id = project?.id;
      if (project) await api.patch(`/api/projects/${id}`, { ...changes, version: project.version });
      else ({ id } = await api.post<{ id: number }>('/api/projects', changes));
      await navigate(`/projects/${id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const owners = accounts.filter((a) => a.role !== 'employee');
  // An owner whose account has been closed or whose role has changed stays until someone chooses another.
  const gone = project?.ownerId && !owners.some((a) => a.id === project.ownerId) ? project : null;
  const { customer } = form;
  return (
    <>
      <PageHeader title={project ? t('form.edit', { name: project.name }) : t('form.new')} />
      <ErrorNotice error={error} />
      <form onSubmit={save} noValidate>
        <Card title={t('form.basic')}>
          <Field label={t('field.name')} error={errors.name}>
            {(p) => <input {...p} required maxLength={200} autoComplete="off" value={form.name} onChange={(e) => set({ name: e.target.value })} />}
          </Field>
          <div className="form-grid">
            <Field label={t('field.code')} hint={project ? undefined : t('form.codeHint')} error={errors.code} optional={!project}>
              {(p) => <input {...p} maxLength={30} autoComplete="off" value={form.code} onChange={(e) => set({ code: e.target.value })} />}
            </Field>
            <Field label={t('field.status')} error={errors.status}>
              {(p) => (
                <select {...p} value={form.status} onChange={(e) => set({ status: e.target.value as Status })}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`status.${s}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('field.startDate')} error={errors.startDate} optional>
              {(p) => <input {...p} type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />}
            </Field>
            <Field label={t('field.endDate')} error={errors.endDate} optional>
              {(p) => <input {...p} type="date" value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />}
            </Field>
            <Field label={t('field.ownerId')} hint={t('form.ownerHint')} error={errors.ownerId}>
              {(p) => (
                <select {...p} value={form.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
                  {isAdmin && <option value="">{t('project.noOwner')}</option>}
                  {gone && <option value={String(gone.ownerId)}>{gone.ownerName}</option>}
                  {owners.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('field.plannedHours')} hint={t('form.plannedHoursHint')} error={errors.plannedHours} optional>
              {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.plannedHours} onChange={(e) => set({ plannedHours: e.target.value })} />}
            </Field>
          </div>
          {!isAdmin && form.ownerId !== String(user!.userId) && <Notice kind="warning">{t('form.ownerWarning')}</Notice>}
          <Field label={t('field.description')} error={errors.description} optional>
            {(p) => <textarea {...p} rows={4} maxLength={5000} value={form.description} onChange={(e) => set({ description: e.target.value })} />}
          </Field>
        </Card>

        <Card title={t('form.customerTitle')}>
          <div className="field">
            <div className="segmented" role="group" aria-label={t('projects.kind')}>
              {[false, true].map((has) => (
                <button key={String(has)} type="button" aria-pressed={form.hasCustomer === has} onClick={() => set({ hasCustomer: has })}>
                  {t(has ? 'form.customerHas' : 'form.customerNone')}
                </button>
              ))}
            </div>
          </div>
          {form.hasCustomer && (
            <>
              {status?.connections?.customers && (
                <Lookup<FoundCustomer> path="/api/lookup/customers" label={t('form.customerSearch')} hint={t('form.customerSearchHint')} detail={(c) => [c.businessId, c.contactPerson].filter(Boolean).join(', ')} onPick={pick} />
              )}
              {customer.app && (
                <p className="check">
                  <span className="badge badge--planned">{t('form.customerFrom', { name: appName(customer.app, locale) })}</span>
                  <button type="button" className="button button--small button--ghost" onClick={() => setCustomer({ app: null, id: null, url: '' })}>
                    {t('form.customerUnlink')}
                  </button>
                </p>
              )}
              <div className="form-grid">
                {CUSTOMER_FIELDS.map(([field, label, type, max]) => (
                  <Field key={field} label={t(label)} error={customerError(field)} optional={field !== 'name'}>
                    {(p) => <input {...p} type={type} maxLength={max} autoComplete="off" required={field === 'name'} value={customer[field]} onChange={(e) => setCustomer({ [field]: e.target.value })} />}
                  </Field>
                ))}
                <Field label={t('field.address')} error={customerError('address')} optional>
                  {(p) => <textarea {...p} rows={2} maxLength={500} value={customer.address} onChange={(e) => setCustomer({ address: e.target.value })} />}
                </Field>
              </div>
            </>
          )}
        </Card>

        <Card title={t('form.money')}>
          <p className="muted">{t('form.moneyHint')}</p>
          {form.hasCustomer && (
            <label className="check field">
              <input type="checkbox" checked={form.billable} onChange={(e) => set({ billable: e.target.checked })} /> {t('form.billableLabel')}
            </label>
          )}
          <div className="form-grid">
            <Field label={t('field.budget')} error={errors.budget} optional>
              {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.budget} onChange={(e) => set({ budget: e.target.value })} />}
            </Field>
            <Field label={t('field.hourlyRate')} error={errors.hourlyRate} optional>
              {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} />}
            </Field>
            <Field label={t('field.currency')} error={errors.currency}>
              {(p) => <input {...p} maxLength={3} autoComplete="off" value={form.currency} onChange={(e) => set({ currency: e.target.value })} />}
            </Field>
          </div>
        </Card>
        <div className="form-actions">
          <Link to={project ? `/projects/${project.id}` : '/projects'} className="button button--ghost">
            {t('common.cancel')}
          </Link>
          <button type="submit" className="button button--primary" disabled={busy}>
            {busy ? t('common.saving') : t(project ? 'common.save' : 'form.create')}
          </button>
        </div>
      </form>
    </>
  );
}
