import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api/client.ts';
import type { Project } from '../api/types.ts';
import { ActivityCard } from '../components/project/ActivityCard.tsx';
import { HoursAndMoney } from '../components/project/HoursAndMoney.tsx';
import { MembersCard } from '../components/project/MembersCard.tsx';
import { MilestonesCard } from '../components/project/MilestonesCard.tsx';
import { LinksCard, NotesCard } from '../components/project/NotesAndLinks.tsx';
import { OverviewCard } from '../components/project/OverviewCard.tsx';
import { StatusBadge } from '../components/project/shared.tsx';
import { TasksCard } from '../components/project/TasksCard.tsx';
import { ErrorNotice, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function ProjectPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: project, error: loadError, reload } = useLoader(() => api.get<Project>(`/api/projects/${id}`), [id]);
  const [error, setError] = useState<unknown>(null);

  // On the way from one project to another, the earlier one must not stay under the buttons of the next.
  if (!project || String(project.id) !== id) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  const manages = project.relation !== 'member';

  const act = async (change: () => Promise<unknown>, then: () => unknown) => {
    setError(null);
    try {
      await change();
      await then();
    } catch (err) {
      setError(err);
    }
  };
  const archive = () => window.confirm(t('project.confirmArchive', { name: project.name })) && void act(() => api.post(`/api/projects/${id}/archive`), reload);
  const remove = () => window.confirm(t('project.confirmDelete', { name: project.name })) && void act(() => api.delete(`/api/projects/${id}`), () => navigate('/projects'));

  return (
    <>
      <PageHeader
        title={project.name}
        subtitle={
          <span className="project-subtitle">
            {project.code}
            <StatusBadge status={project.status} archived={project.archived} />
          </span>
        }
        actions={
          <>
            <button type="button" className="button" onClick={() => window.print()}>
              <Printer size={18} aria-hidden="true" /> {t('project.print')}
            </button>
            {manages && project.archived && (
              <button type="button" className="button" onClick={() => void act(() => api.post(`/api/projects/${id}/restore`), reload)}>
                {t('project.restore')}
              </button>
            )}
            {project.relation === 'admin' && project.archived && (
              <button type="button" className="button button--danger-ghost" onClick={remove}>
                {t('project.delete')}
              </button>
            )}
            {project.canManage && (
              <>
                <button type="button" className="button" onClick={archive}>
                  {t('project.archive')}
                </button>
                <Link to={`/projects/${id}/edit`} className="button button--primary">
                  {t('project.edit')}
                </Link>
              </>
            )}
          </>
        }
      />
      {project.archived && <Notice kind="warning">{t('project.archivedNotice')}</Notice>}
      <ErrorNotice error={error ?? loadError} />
      <div className="settings-grid" key={project.id}>
        <OverviewCard project={project} reload={reload} />
        <TasksCard project={project} reload={reload} />
        <div>
          <MilestonesCard project={project} reload={reload} />
          <MembersCard project={project} reload={reload} />
          <LinksCard project={project} reload={reload} />
        </div>
        <div>
          <HoursAndMoney project={project} reload={reload} />
        </div>
        <NotesCard project={project} reload={reload} />
        <ActivityCard projectId={project.id} changed={project} />
      </div>
    </>
  );
}
