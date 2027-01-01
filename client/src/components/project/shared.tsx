import { useState, type ReactNode } from 'react';
import { ExternalLink, Trash2 } from 'lucide-react';
import type { ConnectionState, Project, ProjectListItem, Status, TaskState } from '../../api/types.ts';
import { TASK_STATES } from '../../api/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import { today } from '../../numbers.ts';

/** What every part of the project page gets. `reload` reads the project again after a change. */
export interface PartProps {
  project: Project;
  reload: () => Promise<void>;
}

/** Runs one change at a time, reads the page again after it and keeps the error for the form. */
export function useChange(reload: () => Promise<unknown>) {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const run = async (change: () => Promise<unknown>, then?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      then?.();
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { error, setError, busy, run };
}

export function StatusBadge({ status, archived = false }: { status: Status; archived?: boolean }) {
  const { t } = useI18n();
  const shown = archived ? 'archived' : status;
  return <span className={`badge badge--${shown}`}>{t(`status.${shown}`)}</span>;
}

/** The bar repeats what the text says, so it is not read aloud. */
export function Progress({ done, total }: { done: number; total: number }) {
  const { t } = useI18n();
  if (total === 0) return <span className="muted small">{t('project.noTasks')}</span>;
  return (
    <span className="progress">
      <progress max={total} value={done} aria-hidden="true" />
      <span className="small">{t('project.progressText', { done, total })}</span>
    </span>
  );
}

/** The tasks that count: a task with subtasks counts through them. */
export function counted(project: Project) {
  const parents = new Set(project.tasks.map((x) => x.parentId));
  return project.tasks.filter((x) => !parents.has(x.id));
}

export function DueDate({ date, done = false }: { date: string; done?: boolean }) {
  const { t, formatDate } = useI18n();
  const late = !done && date < today();
  return <span className={late ? 'late' : ''}>{t(late ? 'tasks.dueLate' : 'tasks.due', { date: formatDate(date) })}</span>;
}

/** The record of another application. It opens in a new tab, and is only a text when it has no address. */
export function SourceLink({ title, url }: { title: string; url: string | null }) {
  const { t } = useI18n();
  if (!url) return <span className="break">{title}</span>;
  return (
    <a className="break" href={url} target="_blank" rel="noopener noreferrer">
      {title} <ExternalLink size={12} aria-hidden="true" />
      <span className="visually-hidden"> {t('suiteBar.newTab')}</span>
    </a>
  );
}

export function StateSelect({ name, value, disabled = false, onChange }: { name: string; value: TaskState; disabled?: boolean; onChange: (state: TaskState) => void }) {
  const { t } = useI18n();
  return (
    <select className={`state-select state-select--${value}`} aria-label={t('tasks.stateOf', { name })} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as TaskState)}>
      {TASK_STATES.map((s) => (
        <option key={s} value={s}>
          {t(`taskState.${s}`)}
        </option>
      ))}
    </select>
  );
}

/** Why another app gave nothing. Nothing at all when it did. */
export function ConnectionNote({ state, name }: { state: ConnectionState; name: string }) {
  const { t } = useI18n();
  return state === 'ok' ? null : <p className="muted small">{t(`connection.${state}`, { name })}</p>;
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-button icon-button--danger" aria-label={label} title={label} onClick={onClick}>
      <Trash2 size={16} aria-hidden="true" />
    </button>
  );
}

export function usePeriod() {
  const { t, formatDate } = useI18n();
  /** The time of a project, or nothing when it has no dates. */
  return ({ startDate, endDate }: Pick<ProjectListItem, 'startDate' | 'endDate'>): string => {
    if (startDate && endDate) return `${formatDate(startDate)} – ${formatDate(endDate)}`;
    if (startDate) return t('project.from', { start: formatDate(startDate) });
    return endDate ? t('project.until', { end: formatDate(endDate) }) : '';
  };
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
