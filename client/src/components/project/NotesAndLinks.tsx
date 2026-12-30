import { useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { api } from '../../api/client.ts';
import { useI18n } from '../../i18n/index.tsx';
import { FormDialog } from '../Dialog.tsx';
import { Card, ErrorNotice, Field, fieldErrors } from '../ui.tsx';
import { RemoveButton, useChange, type PartProps } from './shared.tsx';

export function NotesCard({ project, reload }: PartProps) {
  const { t, formatDateTime } = useI18n();
  const [text, setText] = useState('');
  const { error, busy, run } = useChange(reload);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.post(`/api/projects/${project.id}/notes`, { text }), () => setText(''));
  };
  return (
    <Card title={t('notes.title')}>
      {!fieldErrors(error, t).text && <ErrorNotice error={error} />}
      {project.notes.length === 0 && <p className="muted">{t('notes.empty')}</p>}
      <ul className="compact-list compact-list--top">
        {project.notes.map((n) => (
          <li key={n.id}>
            <span>
              <span className="muted small block">
                {n.authorName ?? t('notes.unknown')}, {formatDateTime(n.createdAt)}
              </span>
              <span className="preserve-lines">{n.text}</span>
            </span>
            {n.canRemove && (
              <RemoveButton label={t('notes.removeOf', { name: n.authorName ?? t('notes.unknown') })} onClick={() => window.confirm(t('notes.confirmRemove')) && void run(() => api.delete(`/api/notes/${n.id}`))} />
            )}
          </li>
        ))}
      </ul>
      {!project.archived && (
        <form className="no-print" onSubmit={save} noValidate>
          <Field label={t('notes.label')} error={fieldErrors(error, t).text}>
            {(p) => <textarea {...p} rows={3} maxLength={10_000} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <div className="form-actions">
            <button type="submit" className="button" disabled={busy}>
              {t('notes.add')}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

export function LinksCard({ project, reload }: PartProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { error, run } = useChange(reload);
  return (
    <Card
      title={t('links.title')}
      actions={
        project.canManage && (
          <button type="button" className="button button--small" onClick={() => setOpen(true)}>
            {t('links.add')}
          </button>
        )
      }
    >
      <ErrorNotice error={error} />
      {project.links.length === 0 && <p className="muted">{t('links.empty')}</p>}
      <ul className="compact-list">
        {project.links.map((l) => (
          <li key={l.id}>
            <a href={l.url} rel="noreferrer">
              {l.title} <ExternalLink size={14} aria-hidden="true" />
            </a>
            {project.canManage && (
              <RemoveButton label={`${t('common.delete')}: ${l.title}`} onClick={() => window.confirm(t('links.confirmRemove', { name: l.title })) && void run(() => api.delete(`/api/links/${l.id}`))} />
            )}
          </li>
        ))}
      </ul>
      {open && <LinkDialog project={project} reload={reload} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function LinkDialog({ project, reload, onClose }: PartProps & { onClose: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ title: '', url: '' });
  const { error, busy, run } = useChange(reload);
  const errors = fieldErrors(error, t);
  return (
    <FormDialog title={t('links.add')} error={error} busy={busy} submit={t('common.add')} onSubmit={() => void run(() => api.post(`/api/projects/${project.id}/links`, form), onClose)} onClose={onClose}>
      <Field label={t('field.title')} error={errors.title}>
        {(p) => <input {...p} required autoFocus maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
      </Field>
      <Field label={t('field.url')} error={errors.url}>
        {(p) => <input {...p} type="url" required maxLength={500} placeholder="https://" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />}
      </Field>
    </FormDialog>
  );
}
