import { useEffect, useId, useState, type ReactNode } from 'react';
import { api, qs } from '../api/client.ts';
import type { Source } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { ConnectionNote } from './project/shared.tsx';
import { Field } from './ui.tsx';

interface Props<T> {
  path: string;
  label: string;
  hint?: string;
  detail: (item: T) => ReactNode;
  onPick: (item: T, app: string) => void;
}

/** Searches the records of other apps. When an app does not answer, that is told, and the person goes on by typing. */
export function Lookup<T extends { id: string; name: string }>({ path, label, hint, detail, onPick }: Props<T>) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Source<T>[]>([]);
  const heading = useId();
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    let old = false;
    const timer = setTimeout(() => {
      api.get<Source<T>[]>(`${path}${qs({ q })}`).then(
        (sources) => !old && setFound(sources),
        () => !old && setFound([]),
      );
    }, 300);
    return () => {
      old = true;
      clearTimeout(timer);
    };
  }, [path, text]);

  return (
    <div className="lookup">
      <Field label={label} hint={hint} optional>
        {(p) => <input {...p} type="search" autoComplete="off" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <div role="status">
        {found.map((s, i) => (
          <section key={i} aria-labelledby={`${heading}-${i}`}>
            <h3 id={`${heading}-${i}`} className="lookup__app">
              {s.name}
            </h3>
            <ConnectionNote state={s.state} name={s.name} />
            {s.state === 'ok' && s.items.length === 0 && <p className="muted small">{t('connection.nothing', { name: s.name })}</p>}
            <ul>
              {s.app !== null &&
                s.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="lookup__item"
                      onClick={() => {
                        onPick(item, s.app!);
                        setText('');
                      }}
                    >
                      <strong>{item.name}</strong> <span className="muted small">{detail(item)}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
