import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { api } from '../../api/client.ts';
import type { AccountChoice, FoundPerson, Member } from '../../api/types.ts';
import { appName } from '../../apps.ts';
import { useAuth } from '../../auth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { FormDialog } from '../Dialog.tsx';
import { Lookup } from '../Lookup.tsx';
import { Card, ErrorNotice, Field, fieldErrors, useLoader } from '../ui.tsx';
import { RemoveButton, useChange, type PartProps } from './shared.tsx';

export function MembersCard({ project, reload }: PartProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<Member | 'new' | null>(null);
  const { error, run } = useChange(reload);
  const { members, canManage } = project;
  return (
    <Card
      title={t('members.title')}
      actions={
        canManage && (
          <button type="button" className="button button--small" onClick={() => setOpen('new')}>
            {t('members.add')}
          </button>
        )
      }
    >
      <ErrorNotice error={error} />
      {members.length === 0 && <p className="muted">{t('members.empty')}</p>}
      <ul className="compact-list">
        {members.map((m) => (
          <li key={m.id}>
            <span>
              <strong>{m.name}</strong>
              {m.userId === null && <span className="tag">{t('members.noAccount')}</span>}
              {m.responsibility && <span className="block small">{m.responsibility}</span>}
              {m.personUrl && m.personApp && (
                <a className="block small" href={m.personUrl}>
                  {t('project.openRecord', { name: appName(m.personApp, locale) })}
                </a>
              )}
            </span>
            {canManage && (
              <span className="row-tools">
                <button type="button" className="icon-button" aria-label={t('members.responsibilityOf', { name: m.name })} title={t('members.responsibilityOf', { name: m.name })} onClick={() => setOpen(m)}>
                  <Pencil size={16} aria-hidden="true" />
                </button>
                <RemoveButton
                  label={`${t('common.remove')}: ${m.name}`}
                  onClick={() => window.confirm(t('members.confirmRemove', { name: m.name })) && void run(() => api.delete(`/api/members/${m.id}`))}
                />
              </span>
            )}
          </li>
        ))}
      </ul>
      {open === 'new' && <AddMemberDialog project={project} reload={reload} onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <ResponsibilityDialog reload={reload} member={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function ResponsibilityDialog({ member, reload, onClose }: { member: Member; reload: () => Promise<void>; onClose: () => void }) {
  const { t } = useI18n();
  const [responsibility, setResponsibility] = useState(member.responsibility);
  const { error, busy, run } = useChange(reload);
  return (
    <FormDialog title={member.name} error={error} busy={busy} submit={t('common.save')} onSubmit={() => void run(() => api.patch(`/api/members/${member.id}`, { responsibility }), onClose)} onClose={onClose}>
      <Field label={t('field.responsibility')} hint={t('members.responsibilityHint')} error={fieldErrors(error, t).responsibility}>
        {(p) => <input {...p} autoFocus maxLength={120} value={responsibility} onChange={(e) => setResponsibility(e.target.value)} />}
      </Field>
    </FormDialog>
  );
}

const OTHER = 'other';
const NEW = { userId: '', name: '', email: '', responsibility: '', person: null as { app: string; id: string; url: string } | null };

function AddMemberDialog({ project, reload, onClose }: PartProps & { onClose: () => void }) {
  const { t } = useI18n();
  const { status } = useAuth();
  const { data, error: loadError } = useLoader(() => api.get<AccountChoice[]>('/api/accounts'), []);
  const [form, setForm] = useState(NEW);
  const { error, busy, run } = useChange(reload);
  const errors = fieldErrors(error, t);
  const accounts = (data ?? []).filter((a) => !project.members.some((m) => m.userId === a.id));
  const other = form.userId === OTHER;

  /** A person of the staff directory with the email of an account is that account. */
  const pick = (found: FoundPerson, app: string) => {
    const account = accounts.find((a) => a.email === found.email.toLowerCase());
    setForm({ ...form, userId: account ? String(account.id) : OTHER, name: found.name, email: found.email, person: { app, id: found.id, url: found.url } });
  };
  const save = () => {
    const { responsibility, person } = form;
    const who = other ? { name: form.name, email: form.email } : form.userId ? { userId: Number(form.userId) } : {};
    void run(() => api.post(`/api/projects/${project.id}/members`, { ...who, responsibility, ...(person ? { person } : {}) }), onClose);
  };

  return (
    <FormDialog title={t('members.add')} error={error ?? loadError} busy={busy} submit={t('common.add')} onSubmit={save} onClose={onClose}>
      {status?.connections?.people && <Lookup<FoundPerson> path="/api/lookup/people" label={t('members.search')} detail={(p) => [p.team, p.email].filter(Boolean).join(', ')} onPick={pick} />}
      <Field label={t('members.account')} error={other ? undefined : errors.name}>
        {(p) => (
          <select {...p} value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value, person: null })}>
            <option value="" />
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.email})
              </option>
            ))}
            <option value={OTHER}>{t('members.other')}</option>
          </select>
        )}
      </Field>
      {other && (
        <div className="form-grid">
          <Field label={t('field.name')} error={errors.name}>
            {(p) => <input {...p} required maxLength={200} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
          </Field>
          <Field label={t('field.email')} hint={t('members.noAccountHint')} error={errors.email} optional>
            {(p) => <input {...p} type="email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}
          </Field>
        </div>
      )}
      <Field label={t('field.responsibility')} hint={t('members.responsibilityHint')} error={errors.responsibility} optional>
        {(p) => <input {...p} maxLength={120} value={form.responsibility} onChange={(e) => setForm({ ...form, responsibility: e.target.value })} />}
      </Field>
    </FormDialog>
  );
}
