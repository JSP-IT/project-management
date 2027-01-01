import { useEffect, useState, type DragEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, Download, ExternalLink, Pencil, Plus, Send } from 'lucide-react';
import { api, download } from '../../api/client.ts';
import { TASK_STATES, type Task, type TaskState } from '../../api/types.ts';
import { appName } from '../../apps.ts';
import { useAuth } from '../../auth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { Card, ErrorNotice, Notice } from '../ui.tsx';
import { SendDialog } from './SendDialog.tsx';
import { DueDate, SourceLink, StateSelect, useChange, type PartProps } from './shared.tsx';
import { TaskDialog } from './TaskDialog.tsx';

type Open = { task: Task } | { parent: Task | null } | 'send' | null;

export function TasksCard({ project, reload }: PartProps) {
  const { t, locale } = useI18n();
  const { status } = useAuth();
  const [params, setParams] = useSearchParams();
  const board = params.get('view') === 'board';
  const [open, setOpen] = useState<Open>(null);
  const [signIn, setSignIn] = useState(false);
  const { error, setError, run } = useChange(reload);
  const { tasks, canManage } = project;
  const sends = canManage && status?.connections?.tasks === true;

  // Tasks that are done in another app become done here when the project is opened.
  const waiting = sends && tasks.some((x) => x.sent.some((s) => s.status === 'open'));
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    api.post<{ signIn: boolean; changed: boolean }>(`/api/projects/${project.id}/task-status`).then(
      (res) => {
        if (gone) return;
        setSignIn(res.signIn);
        if (res.changed) void reload();
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [waiting, project.id, reload]);

  const setState = (task: Task, state: TaskState) => {
    if (state !== task.status) void run(() => api.patch(`/api/tasks/${task.id}`, { version: task.version, status: state }));
  };
  const parts: TaskParts = {
    canManage,
    canSetState: (task) => canManage || (!project.archived && task.assigneeId !== null && task.assigneeId === project.memberId),
    setState,
    edit: (task) => setOpen({ task }),
    addSub: (parent) => setOpen({ parent }),
    move: (task, before) => void run(() => api.post(`/api/tasks/${task.id}/move`, { before })),
    milestoneName: (id) => project.milestones.find((m) => m.id === id)?.name,
  };

  return (
    <Card title={t('tasks.title')} className="card--wide">
      <div className="tools">
        <div className="segmented segmented--small" role="group" aria-label={t('tasks.view')}>
          {([false, true] as const).map((b) => (
            <button key={String(b)} type="button" aria-pressed={board === b} onClick={() => setParams(b ? { view: 'board' } : {}, { replace: true })}>
              {t(b ? 'tasks.board' : 'tasks.list')}
            </button>
          ))}
        </div>
        <div className="tools__buttons">
          <button type="button" className="button button--small" onClick={() => void download(`/api/projects/${project.id}/export`).catch(setError)}>
            <Download size={16} aria-hidden="true" /> {t('tasks.csv')}
          </button>
          {sends && (
            <button type="button" className="button button--small" onClick={() => setOpen('send')}>
              <Send size={16} aria-hidden="true" /> {t('send.button')}
            </button>
          )}
          {canManage && (
            <button type="button" className="button button--small button--primary" onClick={() => setOpen({ parent: null })}>
              <Plus size={16} aria-hidden="true" /> {t('tasks.add')}
            </button>
          )}
        </div>
      </div>
      {signIn && <Notice kind="info">{t('connection.sign_in', { name: [...new Set(tasks.flatMap((x) => x.sent.map((s) => s.app)))].map((a) => appName(a, locale)).join(', ') })}</Notice>}
      <ErrorNotice error={error} />
      {board ? <TaskBoard tasks={tasks} {...parts} /> : <TaskList tasks={tasks} {...parts} />}
      {open === 'send' && <SendDialog project={project} reload={reload} onClose={() => setOpen(null)} />}
      {open && open !== 'send' && <TaskDialog project={project} reload={reload} onClose={() => setOpen(null)} {...('task' in open ? { task: open.task } : { parent: open.parent })} />}
    </Card>
  );
}

interface TaskParts {
  canManage: boolean;
  canSetState: (task: Task) => boolean;
  setState: (task: Task, state: TaskState) => void;
  edit: (task: Task) => void;
  addSub: (parent: Task) => void;
  move: (task: Task, before: number | null) => void;
  milestoneName: (id: number | null) => string | undefined;
}

function TaskMeta({ task, milestoneName, short = false }: { task: Task; milestoneName: TaskParts['milestoneName']; short?: boolean }) {
  const { t, locale, formatHours } = useI18n();
  const milestone = milestoneName(task.milestoneId);
  return (
    <>
      <span className="task__meta">
        <span>{task.assigneeName ?? t('tasks.unassigned')}</span>
        {task.dueDate && <DueDate date={task.dueDate} done={task.status === 'done'} />}
        {!short && milestone && <span>{milestone}</span>}
        {task.estimatedHours !== null && <span>{formatHours(task.estimatedHours)}</span>}
      </span>
      {task.source && (
        <span className="task__meta">
          <SourceLink title={`${appName(task.source.app, locale)}: ${task.source.title}`} url={task.source.url} />
        </span>
      )}
      {task.sent.map((s) => (
        <a key={s.app} className="task__sent" href={s.url}>
          {t(`send.status.${s.status}`, { name: appName(s.app, locale) })} <ExternalLink size={12} aria-hidden="true" />
        </a>
      ))}
    </>
  );
}

/** The tasks in their order, with the subtasks under them. Everything works with the keyboard alone. */
function TaskList({ tasks, ...p }: TaskParts & { tasks: Task[] }) {
  const { t } = useI18n();
  if (tasks.length === 0) return <p className="muted">{t('tasks.empty')}</p>;
  const level = (parentId: number | null) => {
    const siblings = tasks.filter((x) => x.parentId === parentId);
    return siblings.map((task, i) => {
      const subtasks = parentId === null ? tasks.filter((x) => x.parentId === task.id) : [];
      return (
        <li key={task.id}>
          <div className={`task ${task.status === 'done' ? 'task--done' : ''}`}>
            {p.canSetState(task) ? (
              <StateSelect name={task.title} value={task.status} onChange={(s) => p.setState(task, s)} />
            ) : (
              <span className={`badge state-badge state-select--${task.status}`}>{t(`taskState.${task.status}`)}</span>
            )}
            <div className="task__text">
              <span className="task__title">{task.title}</span>
              {task.description && <span className="muted small preserve-lines block">{task.description}</span>}
              <TaskMeta task={task} milestoneName={p.milestoneName} />
              {subtasks.length > 0 && <span className="muted small">{t('tasks.subtasks', { done: subtasks.filter((x) => x.status === 'done').length, total: subtasks.length })}</span>}
            </div>
            {p.canManage && (
              <div className="row-tools">
                {parentId === null && <IconButton label={t('tasks.addSub', { name: task.title })} icon={<Plus size={16} />} onClick={() => p.addSub(task)} />}
                <IconButton label={t('tasks.up', { name: task.title })} icon={<ArrowUp size={16} />} disabled={i === 0} onClick={() => p.move(task, siblings[i - 1]!.id)} />
                <IconButton label={t('tasks.down', { name: task.title })} icon={<ArrowDown size={16} />} disabled={i === siblings.length - 1} onClick={() => p.move(task, siblings[i + 2]?.id ?? null)} />
                <IconButton label={`${t('common.edit')}: ${task.title}`} icon={<Pencil size={16} />} onClick={() => p.edit(task)} />
              </div>
            )}
          </div>
          {subtasks.length > 0 && <ul>{level(task.id)}</ul>}
        </li>
      );
    });
  };
  return <ul className="task-list">{level(null)}</ul>;
}

function IconButton({ label, icon, disabled = false, onClick }: { label: string; icon: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <span aria-hidden="true">{icon}</span>
    </button>
  );
}

/** The same tasks by state. A card can be dragged, and its state chosen from a list, which works without a mouse. */
function TaskBoard({ tasks, ...p }: TaskParts & { tasks: Task[] }) {
  const { t } = useI18n();
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<TaskState | null>(null);
  const drop = (e: DragEvent, state: TaskState) => {
    e.preventDefault();
    setOver(null);
    setDragged(null);
    const task = tasks.find((x) => x.id === dragged);
    if (task) p.setState(task, state);
  };
  return (
    <>
      {tasks.some(p.canSetState) && <p className="muted small no-print">{t('tasks.dragHint')}</p>}
      <div className="board">
        {TASK_STATES.map((state) => {
          const column = tasks.filter((x) => x.status === state);
          return (
            <section
              key={state}
              className={`board__column ${over === state ? 'board__column--over' : ''}`}
              aria-labelledby={`column-${state}`}
              onDragOver={(e) => {
                if (dragged === null) return;
                e.preventDefault();
                setOver(state);
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
              onDrop={(e) => drop(e, state)}
            >
              <h3 id={`column-${state}`}>
                {t(`taskState.${state}`)} <span className="muted">{column.length}</span>
              </h3>
              {column.length === 0 && <p className="muted small">{t('tasks.columnEmpty')}</p>}
              <ul>
                {column.map((task) => {
                  const movable = p.canSetState(task);
                  const parent = tasks.find((x) => x.id === task.parentId);
                  return (
                    <li
                      key={task.id}
                      className={`board__card ${movable ? 'board__card--movable' : ''} ${dragged === task.id ? 'board__card--dragged' : ''}`}
                      draggable={movable}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        // Firefox starts to drag only when there is something to carry.
                        e.dataTransfer.setData('text/plain', String(task.id));
                        setDragged(task.id);
                      }}
                      onDragEnd={() => {
                        setDragged(null);
                        setOver(null);
                      }}
                    >
                      {parent && <span className="muted small block">{parent.title}</span>}
                      <span className="task__title">{task.title}</span>
                      <TaskMeta task={task} milestoneName={p.milestoneName} short />
                      {movable && (
                        <span className="board__tools">
                          <StateSelect name={task.title} value={task.status} onChange={(s) => p.setState(task, s)} />
                          {p.canManage && <IconButton label={`${t('common.edit')}: ${task.title}`} icon={<Pencil size={16} />} onClick={() => p.edit(task)} />}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
