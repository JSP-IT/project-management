import { useState } from 'react';
import { api } from '../../api/client.ts';
import type { ProjectHours, ProjectInvoices } from '../../api/types.ts';
import { useAuth } from '../../auth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { toNumber, today } from '../../numbers.ts';
import { FormDialog } from '../Dialog.tsx';
import { Card, ErrorNotice, Field, fieldErrors, useLoader } from '../ui.tsx';
import { ConnectionNote, counted, Fact, RemoveButton, useChange, type PartProps } from './shared.tsx';

/** The plan of this app against the sums of Timesheet, and the money. The sums are asked when the page is opened and not stored. */
export function HoursAndMoney({ project, reload }: PartProps) {
  const { status } = useAuth();
  const asks = status?.connections?.hours === true;
  const { data: hours, error } = useLoader(async () => (asks ? await api.get<ProjectHours>(`/api/projects/${project.id}/hours`) : null), [asks, project.id]);
  return (
    <>
      <HoursCard project={project} hours={hours} error={error} connected={asks} />
      {project.money && <MoneyCard project={project} reload={reload} hours={hours} />}
    </>
  );
}

function HoursCard({ project, hours, error, connected }: Pick<PartProps, 'project'> & { hours: ProjectHours | null; error: unknown; connected: boolean }) {
  const { t, formatHours } = useI18n();
  const estimates = counted(project).reduce((sum, x) => sum + (x.estimatedHours ?? 0), 0);
  const planned = project.plannedHours ?? estimates;
  const actual = hours?.sums ? hours.sums.minutes / 60 : null;
  const left = actual === null ? null : planned - actual;
  return (
    <Card title={t('hours.title')}>
      <ErrorNotice error={error} />
      <dl className="facts facts--numbers">
        <Fact label={t('hours.planned')}>
          {planned > 0 ? formatHours(planned) : t('common.missing')}
          {project.plannedHours === null && planned > 0 && <span className="muted small"> ({t('hours.fromTasks')})</span>}
        </Fact>
        {hours?.sums && actual !== null && (
          <>
            <Fact label={t('hours.actual')}>{formatHours(actual)}</Fact>
            <Fact label={t('hours.approved')}>{formatHours(hours.sums.approvedMinutes / 60)}</Fact>
            {project.billable && <Fact label={t('hours.billable')}>{formatHours(hours.sums.billableMinutes / 60)}</Fact>}
            {/* A part of the hours says nothing about what is left. */}
            {planned > 0 && left !== null && hours.scope === 'all' && (
              <Fact label={t(left < 0 ? 'hours.over' : 'hours.left')}>
                <span className={left < 0 ? 'late' : ''}>{formatHours(Math.abs(left))}</span>
              </Fact>
            )}
          </>
        )}
      </dl>
      {!connected && <p className="muted small">{t('hours.notConnected')}</p>}
      {hours && (
        <>
          <ConnectionNote state={hours.state} name={hours.name} />
          {hours.state === 'ok' && <p className="muted small">{t(hours.sums ? 'hours.source' : 'hours.notLinked', { name: hours.name })}</p>}
          {hours.sums && hours.scope !== 'all' && <p className="small">{t(`hours.scope.${hours.scope}`)}</p>}
        </>
      )}
    </Card>
  );
}

function MoneyCard({ project, reload, hours }: PartProps & { hours: ProjectHours | null }) {
  const { t, formatMoney, formatDate } = useI18n();
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  const { error, run } = useChange(reload);
  const asks = status?.connections?.invoices === true;
  const { data: invoices, error: invoicesError } = useLoader(async () => (asks ? await api.get<ProjectInvoices>(`/api/projects/${project.id}/invoices`) : null), [asks, project.id]);
  const { budget, hourlyRate, currency, costs } = project.money!;
  const money = (n: number) => formatMoney(n, currency);
  // In cents, so that the sum of many costs is exact.
  const spent = costs.reduce((sum, c) => sum + Math.round(c.amount * 100), 0) / 100;
  const left = budget === null ? null : Math.round((budget - spent) * 100) / 100;
  return (
    <Card
      title={t('money.title')}
      actions={
        project.canManage && (
          <button type="button" className="button button--small" onClick={() => setOpen(true)}>
            {t('money.add')}
          </button>
        )
      }
    >
      <ErrorNotice error={error ?? invoicesError} />
      <dl className="facts facts--numbers">
        <Fact label={t('field.budget')}>{budget === null ? t('common.missing') : money(budget)}</Fact>
        <Fact label={t('money.costs')}>{money(spent)}</Fact>
        {left !== null && (
          <Fact label={t(left < 0 ? 'money.over' : 'money.left')}>
            <span className={left < 0 ? 'late' : ''}>{money(Math.abs(left))}</span>
          </Fact>
        )}
        {hourlyRate !== null && <Fact label={t('field.hourlyRate')}>{money(hourlyRate)}</Fact>}
        {hourlyRate !== null && hours?.sums && hours.scope === 'all' && <Fact label={t('money.hoursValue')}>{money((hours.sums.minutes / 60) * hourlyRate)}</Fact>}
        {invoices?.sums && (
          <>
            <Fact label={t('money.invoiced')}>
              {formatMoney(invoices.sums.invoiced, invoices.currency)}
              <span className="muted small block">
                {[t('money.invoiceCount', { count: invoices.sums.count }), ...(invoices.sums.drafts ? [t('money.drafts', { count: invoices.sums.drafts })] : [])].join(', ')}
              </span>
            </Fact>
            <Fact label={t('money.outstanding')}>{formatMoney(invoices.sums.outstanding, invoices.currency)}</Fact>
          </>
        )}
      </dl>
      {invoices && <ConnectionNote state={invoices.state} name={invoices.name} />}
      {invoices?.state === 'ok' && !invoices.sums && <p className="muted small">{t('money.notInvoiced')}</p>}
      {costs.length === 0 && <p className="muted">{t('money.empty')}</p>}
      <ul className="compact-list">
        {costs.map((c) => (
          <li key={c.id}>
            <span>
              {c.description}
              <span className="muted small block">{formatDate(c.date)}</span>
            </span>
            <span className="row-tools">
              <span className="nowrap">{money(c.amount)}</span>
              {project.canManage && (
                <RemoveButton
                  label={`${t('common.delete')}: ${c.description}`}
                  onClick={() => window.confirm(t('money.confirmRemove', { name: c.description })) && void run(() => api.delete(`/api/costs/${c.id}`))}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">{t('money.withoutVat')}</p>
      {open && <CostDialog project={project} reload={reload} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function CostDialog({ project, reload, onClose }: PartProps & { onClose: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ date: today(), description: '', amount: '' });
  const { error, busy, run } = useChange(reload);
  const errors = fieldErrors(error, t);
  const save = () => void run(() => api.post(`/api/projects/${project.id}/costs`, { ...form, amount: toNumber(form.amount) ?? '' }), onClose);
  return (
    <FormDialog title={t('money.add')} error={error} busy={busy} submit={t('common.add')} onSubmit={save} onClose={onClose}>
      <Field label={t('field.description')} error={errors.description}>
        {(p) => <input {...p} required autoFocus maxLength={200} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
      </Field>
      <div className="form-grid">
        <Field label={`${t('field.amount')} (${project.money!.currency})`} hint={t('money.amountHint')} error={errors.amount}>
          {(p) => <input {...p} required inputMode="decimal" autoComplete="off" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}
        </Field>
        <Field label={t('field.date')} error={errors.date}>
          {(p) => <input {...p} type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}
        </Field>
      </div>
    </FormDialog>
  );
}
