import { useState } from 'react';
import { Link } from 'react-router';
import { api, qs } from '../api/client.ts';
import type { AuditItem, LogPage } from '../api/types.ts';
import { LogText } from '../components/LogText.tsx';
import { Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function AuditPage() {
  const { t, formatDateTime } = useI18n();
  const load = (before?: number | null) => api.get<LogPage<AuditItem>>(`/api/audit${qs({ before })}`);
  const { data, setData, error: loadError } = useLoader(() => load(), []);
  const [error, setError] = useState<unknown>(null);

  const older = async () => {
    try {
      const page = await load(data!.next);
      setData({ items: [...data!.items, ...page.items], next: page.next });
      setError(null);
    } catch (err) {
      setError(err);
    }
  };

  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return (
    <>
      <PageHeader title={t('audit.title')} subtitle={t('audit.subtitle')} />
      <ErrorNotice error={error} />
      <Card className="table-card">
        {data.items.length === 0 ? (
          <EmptyState>{t('audit.empty')}</EmptyState>
        ) : (
          <table className="table table--responsive">
            <thead>
              <tr>
                <th scope="col">{t('audit.at')}</th>
                <th scope="col">{t('audit.actor')}</th>
                <th scope="col">{t('audit.action')}</th>
                <th scope="col">{t('audit.target')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td data-label={t('audit.at')} className="nowrap">
                    {formatDateTime(i.at)}
                  </td>
                  <td data-label={t('audit.actor')}>{i.automatic ? t('audit.automatic') : (i.actorName ?? t('audit.unknown'))}</td>
                  <td data-label={t('audit.action')}>
                    <LogText entry={i} />
                  </td>
                  <td data-label={t('audit.target')}>
                    {i.projectId && i.targetName ? <Link to={`/projects/${i.projectId}`}>{i.targetName}</Link> : (i.targetName ?? (i.entityId ? t('audit.deleted', { id: i.entityId }) : '–'))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {data.next !== null && (
        <button type="button" className="button" onClick={() => void older()}>
          {t('audit.older')}
        </button>
      )}
    </>
  );
}
