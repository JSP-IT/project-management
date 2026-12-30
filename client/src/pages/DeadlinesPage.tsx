import { CalendarCheck2 } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { api } from '../api/client.ts';
import type { Deadline } from '../api/types.ts';
import { DeadlineList } from '../components/DeadlineList.tsx';
import { Card, EmptyState, ErrorNotice, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';
import { today } from '../numbers.ts';

export function DeadlinesPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const mine = params.get('mine') === 'true';
  const { data, error } = useLoader(() => api.get<{ items: Deadline[]; more: boolean }>('/api/deadlines'), []);
  if (!data) return error ? <ErrorNotice error={error} /> : <Loading />;
  const now = today();
  const items = data.items.filter((i) => !mine || i.mine);
  const groups = [
    { key: 'late', items: items.filter((i) => i.dueDate < now) },
    { key: 'today', items: items.filter((i) => i.dueDate === now) },
    { key: 'coming', items: items.filter((i) => i.dueDate > now) },
  ] as const;
  return (
    <>
      <PageHeader title={t('deadlines.title')} subtitle={t('deadlines.subtitle')} />
      <div className="filters">
        <label className="check">
          <input type="checkbox" checked={mine} onChange={(e) => setParams(e.target.checked ? { mine: 'true' } : {})} /> {t('deadlines.mine')}
        </label>
      </div>
      {data.more && <Notice kind="info">{t('deadlines.more')}</Notice>}
      {items.length === 0 && (
        <Card>
          <EmptyState icon={<CalendarCheck2 size={32} />}>{t('deadlines.empty')}</EmptyState>
        </Card>
      )}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <Card key={g.key} title={`${t(`deadlines.${g.key}`)} (${g.items.length})`}>
              <DeadlineList items={g.items} />
            </Card>
          ),
      )}
    </>
  );
}
