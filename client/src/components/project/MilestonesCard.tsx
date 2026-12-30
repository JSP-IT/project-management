import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { api } from '../../api/client.ts';
import type { Milestone } from '../../api/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import { FormDialog } from '../Dialog.tsx';
import { Card, ErrorNotice, Field, fieldErrors } from '../ui.tsx';
import { DueDate, useChange, type PartProps } from './shared.tsx';

export function MilestonesCard({ project, reload }: PartProps) {
  const { t, formatDateTime } = useI18n();
  const [open, setOpen] = useState<Milestone | 'new' | null>(null);
  const { error, run } = useChange(reload);
  const { milestones, canManage } = project;
  return (
    <Card
      title={t('milestones.title')}
      actions={
        canManage && (
          <button type="button" className="button button--small" onClick={() => setOpen('new')}>
            {t('milestones.add')}
          </button>
        )
      }
    >
      <ErrorNotice error={error} />
      {milestones.length === 0 && <p className="muted">{t('milestones.empty')}</p>}
      <ul className="compact-list">
        {milestones.map((m) => (
          <li key={m.id}>
            <span className="check">
              {canManage && (
                <input
                  type="checkbox"
                  aria-label={t('milestones.markDone', { name: m.name })}
                  checked={m.doneAt !== null}
                  onChange={(e) => {
                    const done = e.target.checked;
                    void run(() => api.patch(`/api/milestones/${m.id}`, { done }));
                  }}
                />
              )}
              <span>
                <strong className="block">{m.name}</strong>
                <span className="small muted">{m.doneAt ? t('milestones.done', { date: formatDateTime(m.doneAt) }) : <DueDate date={m.dueDate} />}</span>
              </span>
            </span>
            {canManage && (
              <button type="button" className="icon-button" aria-label={`${t('common.edit')}: ${m.name}`} title={t('common.edit')} onClick={() => setOpen(m)}>
                <Pencil size={16} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {open && <MilestoneDialog project={project} reload={reload} milestone={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function MilestoneDialog({ project, reload, milestone, onClose }: PartProps & { milestone: Milestone | null; onClose: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ name: milestone?.name ?? '', dueDate: milestone?.dueDate ?? '' });
  const { error, busy, run } = useChange(reload);
  const errors = fieldErrors(error, t);
  const save = () => void run(() => (milestone ? api.patch(`/api/milestones/${milestone.id}`, form) : api.post(`/api/projects/${project.id}/milestones`, form)), onClose);
  const remove = () => window.confirm(t('milestones.confirmDelete', { name: milestone!.name })) && void run(() => api.delete(`/api/milestones/${milestone!.id}`), onClose);
  return (
    <FormDialog
      title={milestone ? t('form.edit', { name: milestone.name }) : t('milestones.add')}
      error={error}
      busy={busy}
      submit={t('common.save')}
      onSubmit={save}
      onClose={onClose}
      extra={
        milestone && (
          <button type="button" className="button button--danger-ghost" disabled={busy} onClick={remove}>
            {t('common.delete')}
          </button>
        )
      }
    >
      <Field label={t('field.name')} error={errors.name}>
        {(p) => <input {...p} required autoFocus maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
      </Field>
      <Field label={t('field.dueDate')} error={errors.dueDate}>
        {(p) => <input {...p} type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />}
      </Field>
    </FormDialog>
  );
}
