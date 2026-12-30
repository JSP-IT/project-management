import { useState } from 'react';
import { api } from '../../api/client.ts';
import type { Source, TaskTarget } from '../../api/types.ts';
import { useI18n } from '../../i18n/index.tsx';
import { FormDialog } from '../Dialog.tsx';
import { ErrorNotice, Field, Loading, Notice, useLoader } from '../ui.tsx';
import { ConnectionNote, useChange, type PartProps } from './shared.tsx';

type SendState = 'ok' | 'not_found' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';

/** Sends open tasks to an app where they are done one by one, such as Business Checklists. */
export function SendDialog({ project, reload, onClose }: PartProps & { onClose: () => void }) {
  const { t } = useI18n();
  const { data, error: loadError } = useLoader(() => api.get<Source<TaskTarget>[]>('/api/task-targets'), []);
  const [target, setTarget] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [failed, setFailed] = useState<{ state: SendState; name: string } | null>(null);
  const { error, setError, busy, run } = useChange(reload);

  const apps = (data ?? []).filter((s) => s.app !== null && s.items.length > 0);
  const [app, ...rest] = target.split(' ');
  // What is already in that app is not offered again.
  const tasks = project.tasks.filter((x) => x.status !== 'done' && !x.sent.some((s) => s.app === app));
  const ids = tasks.map((x) => x.id).filter((id) => chosen.has(id));
  const toggle = (id: number) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };

  const send = () => {
    setFailed(null);
    void run(async () => {
      // At most 50 in one request.
      for (let i = 0; i < ids.length; i += 50) {
        const results = await api.post<{ id: number; state: SendState }[]>(`/api/projects/${project.id}/send-tasks`, { app, target: rest.join(' '), taskIds: ids.slice(i, i + 50) });
        const bad = results.find((r) => r.state !== 'ok');
        if (bad) {
          await reload();
          setFailed({ state: bad.state, name: apps.find((s) => s.app === app)?.name ?? app! });
          return;
        }
      }
      onClose();
    }).catch(setError);
  };

  return (
    <FormDialog title={t('send.title')} error={error} busy={busy} submit={t('send.submit', { count: ids.length })} canSubmit={app !== '' && ids.length > 0} onSubmit={send} onClose={onClose}>
      {failed && (
        <Notice kind="warning">
          {t('send.failed')} {failed.state === 'not_found' ? t('send.targetGone') : failed.state !== 'ok' && t(`connection.${failed.state}`, { name: failed.name })}
        </Notice>
      )}
      {!data ? (
        loadError ? <ErrorNotice error={loadError} /> : <Loading />
      ) : (
        <>
          {data.map((s, i) => (
            <ConnectionNote key={i} state={s.state} name={s.name} />
          ))}
          {apps.length === 0 ? (
            <p>{t('send.none')}</p>
          ) : (
            <Field label={t('send.target')}>
              {(p) => (
                <select {...p} value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="" />
                  {apps.map((s) => (
                    <optgroup key={s.app} label={s.name}>
                      {s.items.map((x) => (
                        <option key={x.id} value={`${s.app} ${x.id}`}>
                          {x.detail ? `${x.title} (${x.detail})` : x.title}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </Field>
          )}
          {app && (tasks.length === 0 ? <p>{t('send.nothing')}</p> : (
            <fieldset className="choices">
              <legend>{t('tasks.title')}</legend>
              {tasks.map((x) => (
                <label key={x.id} className="check">
                  <input type="checkbox" checked={chosen.has(x.id)} onChange={() => toggle(x.id)} /> {x.title}
                </label>
              ))}
            </fieldset>
          ))}
        </>
      )}
    </FormDialog>
  );
}
