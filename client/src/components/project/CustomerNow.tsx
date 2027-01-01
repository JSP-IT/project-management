import { useState } from 'react';
import { api } from '../../api/client.ts';
import type { Customer, CustomerDetails, CustomerNow as Now, FoundCustomer } from '../../api/types.ts';
import { appName } from '../../apps.ts';
import { useAuth } from '../../auth.tsx';
import type { MessageKey } from '../../i18n/en.ts';
import { useI18n } from '../../i18n/index.tsx';
import { ErrorNotice, useLoader } from '../ui.tsx';
import { ConnectionNote, useChange, type PartProps } from './shared.tsx';

const FIELDS: [keyof CustomerDetails, MessageKey][] = [
  ['name', 'field.name'],
  ['businessId', 'field.businessId'],
  ['contactPerson', 'field.contactPerson'],
  ['email', 'field.email'],
  ['phone', 'field.phone'],
  ['address', 'field.address'],
];

/** Kinds of line breaks and spaces at the ends of lines are not a difference. */
const plain = (text: string) => text.split(/\r\n?|\n/).map((line) => line.trim()).join('\n').trim();

/** The customer as it would be with the current details. A detail that the other app does not have stays as it is here. */
function withCurrent(customer: Customer, record: FoundCustomer): Customer {
  const details = Object.fromEntries(FIELDS.map(([field]) => [field, plain(record[field]) ? record[field] : customer[field]])) as unknown as CustomerDetails;
  return { ...details, app: customer.app, id: record.id, url: record.url || (record.id === customer.id ? customer.url : '') };
}

/**
 * Compares the customer of the project with the app that it was copied from, and lets the person take the current details.
 * It is asked after the page is there, and the page does not wait for it.
 */
export function CustomerNow({ project, reload }: PartProps) {
  const { status } = useAuth();
  const { customer } = project;
  if (!project.canManage || !customer?.app || !customer.id || status?.connections?.customers !== true) return null;
  return <Comparison project={project} reload={reload} customer={customer} app={customer.app} />;
}

function Comparison({ project, reload, customer, app }: PartProps & { customer: Customer; app: string }) {
  const { t, locale } = useI18n();
  const { data, error: loadError } = useLoader(() => api.get<Now>(`/api/projects/${project.id}/customer-now`), [project.id, customer.app, customer.id]);
  const { error, busy, run } = useChange(reload);
  const [taken, setTaken] = useState(false);
  const name = data?.name ?? appName(app, locale);
  const record = data?.record;
  const next = record && withCurrent(customer, record);
  const changes = next ? FIELDS.filter(([field]) => plain(next[field]) !== plain(customer[field])) : [];
  const merged = record != null && record.id !== customer.id;
  const differs = changes.length > 0 || merged;
  const take = () => void run(() => api.patch(`/api/projects/${project.id}`, { customer: next, version: project.version }), () => setTaken(true));

  return (
    <div className="customer-now no-print">
      <div role="status">
        {merged && <p>{t('customerNow.merged', { name, customer: record.name })}</p>}
        {changes.length > 0 && <p>{t('customerNow.changed', { name })}</p>}
        {taken && !differs && !busy && <p>{t('customerNow.taken')}</p>}
        {data?.state === 'ok' && !record && <p className="muted small">{t('customerNow.gone', { name })}</p>}
        {(loadError !== null || (data && data.state !== 'ok')) && <p className="muted small">{t('customerNow.failed', { name })}</p>}
        {data?.state === 'not_connected' ? <p className="muted small">{t('customerNow.notConnected', { name })}</p> : data && <ConnectionNote state={data.state} name={name} />}
      </div>
      {differs && (
        <>
          <ErrorNotice error={error} />
          {changes.length > 0 && (
            <dl className="changes">
              {changes.map(([field, label]) => (
                <div key={field}>
                  <dt>{t(label)}</dt>
                  <dd>
                    <span className="muted small block">{t('customerNow.before')}</span>
                    {customer[field] || t('common.missing')}
                  </dd>
                  <dd>
                    <span className="muted small block">{t('customerNow.now', { name })}</span>
                    {next![field]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="muted small">{t('customerNow.hint')}</p>
          <button type="button" className="button button--small" disabled={busy} onClick={take}>
            {t('customerNow.take')}
          </button>
        </>
      )}
    </div>
  );
}
