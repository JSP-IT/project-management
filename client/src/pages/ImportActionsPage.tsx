import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../api/client.ts';
import type { ActionFilePreview, FileAction, ProjectListItem } from '../api/types.ts';
import { SourceLink } from '../components/project/shared.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import { en, type MessageKey } from '../i18n/en.ts';
import { useI18n, type Translate } from '../i18n/index.tsx';

/** The largest file that the server takes. */
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4000;

/** The person's choice and texts for one action. */
interface Draft {
  chosen: boolean;
  title: string;
  description: string;
  dueDate: string;
  shortened: boolean;
}

/** The first characters of a text that is too long, without half a character at the end. */
const shorten = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`);

/**
 * The task proposed for an action: its own texts and due date, and the severity at the end of the description. A title that
 * is too long for a task is whole in the description. Only the instructions are cut when they do not fit.
 */
function draftOf(action: FileAction, t: Translate): Draft {
  const title = shorten(action.title, MAX_TITLE);
  const start = title === action.title ? '' : `${action.title}\n\n`;
  const end = t(`import.severity.${action.severity}`);
  const instructions = shorten(action.instructions, MAX_DESCRIPTION - start.length - end.length - 2);
  return {
    chosen: action.imported === null,
    title,
    description: start + (instructions ? `${instructions}\n\n` : '') + end,
    dueDate: action.dueOn ?? '',
    shortened: title !== action.title || instructions !== action.instructions,
  };
}

/** What is wrong, and in which action of the file. */
function ImportProblem({ error }: { error: unknown }) {
  const { t } = useI18n();
  const issue = error instanceof ApiError && error.code === 'invalid_action_file' ? error.issues[0] : undefined;
  if (!issue) return <ErrorNotice error={error} />;
  const known = `import.problem.${issue.message}`;
  const problem = t(known in en ? (known as MessageKey) : 'import.problem.action');
  const index = /^actions\.(\d+)$/.exec(issue.path)?.[1];
  return <Notice kind="error">{t('import.refused', { problem: index === undefined ? problem : t('import.problemIn', { n: Number(index) + 1, problem }) })}</Notice>;
}

/**
 * Tasks from the corrective actions of a security review (docs/corrective-actions.md). Choosing a file only shows what it
 * has. The tasks are made when the person confirms, and an action that is a task already is never made again.
 */
export function ImportActionsPage() {
  const { t, formatDate, formatDateTime } = useI18n();
  const navigate = useNavigate();
  const { data: projects } = useLoader(() => api.get<{ items: ProjectListItem[] }>('/api/projects?status=open'), []);
  /** The file as it was read. It is sent again with the choices, and the server checks it again. */
  const [loaded, setLoaded] = useState<{ file: unknown; preview: ActionFilePreview } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const read = async (chosenFile: File) => {
    setLoaded(null);
    setError(null);
    setBusy(true);
    try {
      if (chosenFile.size > MAX_FILE_BYTES) throw new ApiError(413, 'too_large', '');
      let file: unknown;
      try {
        file = JSON.parse(await chosenFile.text());
      } catch {
        throw new ApiError(400, 'not_action_file', '');
      }
      const preview = await api.post<ActionFilePreview>('/api/corrective-actions/preview', { file });
      setDrafts(Object.fromEntries(preview.actions.map((a) => [a.id, draftOf(a, t)])));
      setName(t('import.projectName'));
      setProjectId('');
      setLoaded({ file, preview });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      // The same file can be chosen again after it has been corrected.
      if (input.current) input.current.value = '';
    }
  };

  const fresh = loaded?.preview.actions.filter((a) => a.imported === null) ?? [];
  const imported = loaded?.preview.actions.filter((a) => a.imported !== null) ?? [];
  const chosen = fresh.filter((a) => drafts[a.id]?.chosen);
  const destinations = projects?.items.filter((p) => p.relation !== 'member') ?? [];
  const target = projectId ? (destinations.find((p) => String(p.id) === projectId)?.name ?? '') : name.trim();
  const errors = fieldErrors(error, t);
  const change = (id: string, part: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...part } }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!loaded) return;
    const { file } = loaded;
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.post<{ id: number }>('/api/corrective-actions/import', {
        file,
        projectId: projectId ? Number(projectId) : null,
        name: projectId ? '' : name,
        tasks: chosen.map((a) => {
          const { title, description, dueDate } = drafts[a.id]!;
          return { id: a.id, title, description, dueDate: dueDate || null };
        }),
      });
      await navigate(`/projects/${id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
      // Someone else was faster: show which ones are tasks now, and keep what the person has written.
      if (err instanceof ApiError && err.code === 'already_imported') {
        await api.post<ActionFilePreview>('/api/corrective-actions/preview', { file }).then((preview) => setLoaded({ file, preview }), setError);
      }
    }
  };

  return (
    <>
      <PageHeader title={t('import.title')} subtitle={t('import.subtitle')} />
      <Card title={t('import.file')}>
        {fresh.length === 0 && <ImportProblem error={error} />}
        <Field label={t('import.choose')} hint={t('import.fileHint')}>
          {(p) => (
            <input
              {...p}
              ref={input}
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void read(file);
              }}
            />
          )}
        </Field>
        {loaded && (
          <>
            <p role="status">{t('import.found', { count: loaded.preview.actions.length, time: formatDateTime(loaded.preview.exportedAt) })}</p>
            <p>{t('import.oneWay')}</p>
          </>
        )}
      </Card>

      {imported.length > 0 && (
        <Card title={t('import.already')}>
          <p>{t('import.alreadyText')}</p>
          <ul className="task-list">
            {imported.map((a) => (
              <li key={a.id}>
                <div className="task">
                  <div className="task__text">
                    <span className="task__title">{a.title}</span>
                    <span className="task__meta">{a.imported!.project ? <Link to={`/projects/${a.imported!.project.id}`}>{a.imported!.project.name}</Link> : t('import.elsewhere')}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {loaded && fresh.length > 0 && (
        <form onSubmit={submit} noValidate>
          <Card title={t('import.tasks')}>
            <p>{t('import.tasksText')}</p>
            <ul className="task-list">
              {fresh.map((a, i) => {
                const draft = drafts[a.id]!;
                const errorOf = (field: string) => errors[`tasks.${chosen.indexOf(a)}.${field}`];
                return (
                  <li key={a.id}>
                    <div className="task">
                      <div className="task__text">
                        <label className="check">
                          <input type="checkbox" checked={draft.chosen} onChange={(e) => change(a.id, { chosen: e.target.checked })} />
                          <span className="task__title">{a.title}</span>
                        </label>
                        <p className="task__meta">
                          <span>{t(`import.severity.${a.severity}`)}</span>
                          <span>{a.dueOn ? t('tasks.due', { date: formatDate(a.dueOn) }) : t('import.noDue')}</span>
                          <SourceLink title={t('import.risk', { risk: a.risk })} url={a.url} />
                        </p>
                        {draft.chosen && (
                          <>
                            <div className="form-grid">
                              <Field label={t('import.taskTitle', { n: i + 1 })} error={errorOf('title')}>
                                {(p) => <input {...p} required maxLength={MAX_TITLE} value={draft.title} onChange={(e) => change(a.id, { title: e.target.value })} />}
                              </Field>
                              <Field label={t('import.taskDue', { n: i + 1 })} error={errorOf('dueDate')} optional>
                                {(p) => <input {...p} type="date" value={draft.dueDate} onChange={(e) => change(a.id, { dueDate: e.target.value })} />}
                              </Field>
                            </div>
                            <Field label={t('import.taskDescription', { n: i + 1 })} hint={draft.shortened ? t('import.shortened') : undefined} error={errorOf('description')} optional>
                              {(p) => <textarea {...p} rows={4} maxLength={MAX_DESCRIPTION} value={draft.description} onChange={(e) => change(a.id, { description: e.target.value })} />}
                            </Field>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title={t('import.destination')}>
            <div className="form-grid">
              <Field label={t('import.project')} hint={t(projectId ? 'import.existingHint' : 'import.newHint')}>
                {(p) => (
                  <select {...p} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">{t('projects.add')}</option>
                    {destinations.map((x) => (
                      <option key={x.id} value={x.id}>
                        {`${x.code} ${x.name}`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {!projectId && (
                <Field label={t('field.name')} error={errors.name}>
                  {(p) => <input {...p} required maxLength={200} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
                </Field>
              )}
            </div>
            <p role="status">{chosen.length === 0 ? t('import.noneChosen') : target && t(projectId ? 'import.confirmExisting' : 'import.confirmNew', { count: chosen.length, name: target })}</p>
            <ImportProblem error={error} />
            <div className="form-actions">
              <Link to="/projects" className="button button--ghost">
                {t('common.cancel')}
              </Link>
              <button type="submit" className="button button--primary" disabled={busy || chosen.length === 0}>
                {busy ? t('common.saving') : t(projectId ? 'import.add' : 'form.create')}
              </button>
            </div>
          </Card>
        </form>
      )}
    </>
  );
}
