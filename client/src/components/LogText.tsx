import type { LogEntry } from '../api/types.ts';
import { appName } from '../apps.ts';
import { en, type MessageKey } from '../i18n/en.ts';
import { useI18n } from '../i18n/index.tsx';

/** What was done, the fields it was done to, and the role, the status, the state or the other app that it was about. */
export function LogText({ entry }: { entry: LogEntry }) {
  const { t, locale } = useI18n();
  /** The first of the texts that has a translation, or else the text itself. */
  const known = (text: string, ...groups: string[]) => {
    const key = groups.map((g) => `${g}.${text}`).find((k) => k in en);
    return key ? t(key as MessageKey) : appName(text, locale);
  };
  const detail = entry.detail
    .split(' > ')
    .map((d) => (entry.action.startsWith('task.') ? known(d, 'taskState') : known(d, 'role', 'status')))
    .join(' → ');
  return (
    <span>
      {known(entry.action, 'action')}
      {entry.fields.length > 0 && <span className="muted block small">{entry.fields.map((f) => known(f, 'field')).join(', ')}</span>}
      {detail && <span className="muted block small">{detail}</span>}
    </span>
  );
}
