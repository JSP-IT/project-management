import { useState } from 'react';
import { api, qs } from '../../api/client.ts';
import type { LogEntry, LogPage } from '../../api/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import { LogText } from '../LogText.tsx';
import { Card, ErrorNotice, Loading, useLoader } from '../ui.tsx';

/** Who did what in the project. Read again whenever the project has been read again. */
export function ActivityCard({ projectId, changed }: { projectId: number; changed: unknown }) {
  const { t, formatDateTime } = useI18n();
  const load = (before?: number | null) => api.get<LogPage<LogEntry>>(`/api/projects/${projectId}/activity${qs({ before })}`);
  const { data, setData, error: loadError } = useLoader(() => load(), [projectId, changed]);
  const [error, setError] = useState<unknown>(null);
  const older = () =>
    load(data!.next).then(
      (page) => setData({ items: [...data!.items, ...page.items], next: page.next }),
      (err: unknown) => setError(err),
    );
  return (
    <Card title={t('activity.title')} className="no-print">
      <ErrorNotice error={error ?? loadError} />
      {!data ? (
        !loadError && <Loading />
      ) : (
        <ul className="compact-list">
          {data.items.map((i) => (
            <li key={i.id}>
              <span>
                <span className="muted small block">
                  {i.automatic ? t('audit.automatic') : (i.actorName ?? t('audit.unknown'))}, {formatDateTime(i.at)}
                </span>
                {i.targetName && <strong className="block">{i.targetName}</strong>}
                <LogText entry={i} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {data?.next != null && (
        <button type="button" className="button button--small" onClick={() => void older()}>
          {t('audit.older')}
        </button>
      )}
    </Card>
  );
}
