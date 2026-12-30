import { useState } from 'react';
import { api } from '../../api/client.ts';
import type { Task } from '../../api/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import { toNumber, toText } from '../../numbers.ts';
import { FormDialog } from '../Dialog.tsx';
import { Field, fieldErrors } from '../ui.tsx';
import { useChange, type PartProps } from './shared.tsx';

const FIELDS = ['title', 'description', 'assigneeId', 'milestoneId', 'dueDate', 'estimatedHours'] as const;
type Form = Record<(typeof FIELDS)[number], string>;

/** Adds a task or a subtask, or changes one. Its state is changed in the list and on the board. */
export function TaskDialog({ project, reload, onClose, task, parent = null }: PartProps & { onClose: () => void; task?: Task; parent?: Task | null }) {
  const { t, locale } = useI18n();
  const [before] = useState<Form>({
    title: task?.title ?? '',
    description: task?.description ?? '',
    assigneeId: String(task?.assigneeId ?? ''),
    milestoneId: String(task?.milestoneId ?? parent?.milestoneId ?? ''),
    dueDate: task?.dueDate ?? '',
    estimatedHours: toText(task?.estimatedHours ?? null, locale),
  });
  const [form, setForm] = useState(before);
  const { error, busy, run } = useChange(reload);
  const errors = fieldErrors(error, t);
  const set = (field: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value });

  const valueOf = (f: keyof Form) => {
    if (f === 'title' || f === 'description') return form[f];
    if (f === 'estimatedHours') return toNumber(form[f]);
    if (f === 'dueDate') return form[f] || null;
    return form[f] ? Number(form[f]) : null;
  };
  const save = () =>
    void run(() => {
      // Only what changed, so that nothing else is undone.
      const changes = Object.fromEntries(FIELDS.filter((f) => !task || form[f] !== before[f]).map((f) => [f, valueOf(f)]));
      return task ? api.patch(`/api/tasks/${task.id}`, { ...changes, version: task.version }) : api.post(`/api/projects/${project.id}/tasks`, { ...changes, parentId: parent?.id ?? null });
    }, onClose);
  const remove = () => {
    const key = project.tasks.some((x) => x.parentId === task!.id) ? 'tasks.confirmDeleteSubs' : 'tasks.confirmDelete';
    if (window.confirm(t(key, { name: task!.title }))) void run(() => api.delete(`/api/tasks/${task!.id}`), onClose);
  };

  return (
    <FormDialog
      title={task ? t('tasks.edit') : parent ? t('tasks.addSubTo', { name: parent.title }) : t('tasks.add')}
      error={error}
      busy={busy}
      submit={t('common.save')}
      onSubmit={save}
      onClose={onClose}
      extra={
        task && (
          <button type="button" className="button button--danger-ghost" disabled={busy} onClick={remove}>
            {t('common.delete')}
          </button>
        )
      }
    >
      <Field label={t('field.title')} error={errors.title}>
        {(p) => <input {...p} required autoFocus maxLength={200} value={form.title} onChange={set('title')} />}
      </Field>
      <Field label={t('field.description')} error={errors.description} optional>
        {(p) => <textarea {...p} rows={3} maxLength={4000} value={form.description} onChange={set('description')} />}
      </Field>
      <div className="form-grid">
        <Field label={t('field.assigneeId')} error={errors.assigneeId} hint={project.members.length === 0 ? t('tasks.assigneeHint') : undefined} optional>
          {(p) => (
            <select {...p} value={form.assigneeId} onChange={set('assigneeId')}>
              <option value="">{t('tasks.unassigned')}</option>
              {project.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('field.milestoneId')} error={errors.milestoneId} optional>
          {(p) => (
            <select {...p} value={form.milestoneId} onChange={set('milestoneId')}>
              <option value="">{t('tasks.noMilestone')}</option>
              {project.milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('field.dueDate')} error={errors.dueDate} optional>
          {(p) => <input {...p} type="date" value={form.dueDate} onChange={set('dueDate')} />}
        </Field>
        <Field label={t('field.estimatedHours')} error={errors.estimatedHours} optional>
          {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.estimatedHours} onChange={set('estimatedHours')} />}
        </Field>
      </div>
    </FormDialog>
  );
}
