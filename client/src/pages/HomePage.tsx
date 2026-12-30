import { CalendarCheck2, CircleCheck, FolderKanban } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../api/client.ts';
import type { Deadline, MyTask, ProjectListItem } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { DeadlineList } from '../components/DeadlineList.tsx';
import { DueDate, Progress, StateSelect, StatusBadge, useChange } from '../components/project/shared.tsx';
import { Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';
import { today } from '../numbers.ts';

const SHOWN = 8;
const DAYS = 14;

export function HomePage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { data, error: loadError, reload } = useLoader(async () => {
    const [tasks, projects, deadlines] = await Promise.all([
      api.get<MyTask[]>('/api/my/tasks'),
      api.get<{ items: ProjectListItem[] }>('/api/projects?mine=true'),
      api.get<{ items: Deadline[] }>('/api/deadlines'),
    ]);
    return { tasks, projects: projects.items, deadlines: deadlines.items };
  }, []);
  const { error, run } = useChange(reload);
  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  const soon = data.deadlines.filter((d) => d.dueDate <= today(DAYS));
  const all = (to: string, count: number) => count > SHOWN && <Link to={to}>{t('home.all')}</Link>;
  return (
    <>
      <PageHeader title={t('home.title', { name: user!.name.split(' ')[0]! })} />
      <ErrorNotice error={error ?? loadError} />
      <div className="settings-grid">
        <Card title={t('home.tasks')}>
          {data.tasks.length === 0 ? (
            <EmptyState icon={<CircleCheck size={32} />}>{t('home.noTasks')}</EmptyState>
          ) : (
            <ul className="compact-list">
              {data.tasks.map((x) => (
                <li key={x.id}>
                  <span>
                    <Link to={`/projects/${x.projectId}`} className="list-title">
                      {x.title}
                    </Link>
                    <span className="muted small block">
                      {x.projectName}
                      {x.dueDate && (
                        <>
                          {' · '}
                          <DueDate date={x.dueDate} />
                        </>
                      )}
                    </span>
                  </span>
                  <StateSelect name={x.title} value={x.status} onChange={(status) => void run(() => api.patch(`/api/tasks/${x.id}`, { version: x.version, status }))} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('home.deadlines')} actions={all('/deadlines', soon.length)}>
          {soon.length === 0 ? <EmptyState icon={<CalendarCheck2 size={32} />}>{t('home.noDeadlines')}</EmptyState> : <DeadlineList items={soon.slice(0, SHOWN)} />}
        </Card>
        <Card title={t('home.projects')} actions={all('/projects?mine=true', data.projects.length)} className="card--wide">
          {data.projects.length === 0 ? (
            <EmptyState icon={<FolderKanban size={32} />}>{t('home.noProjects')}</EmptyState>
          ) : (
            <ul className="project-tiles">
              {data.projects.slice(0, SHOWN).map((p) => (
                <li key={p.id}>
                  <span className="project-tiles__top">
                    <Link to={`/projects/${p.id}`} className="list-title">
                      {p.name}
                    </Link>
                    <StatusBadge status={p.status} />
                  </span>
                  <span className="muted small block">{p.customerName ?? t('project.internal')}</span>
                  <Progress done={p.tasksDone} total={p.tasks} />
                  {p.overdue > 0 && <span className="late small">{t('project.lateCount', { count: p.overdue })}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
