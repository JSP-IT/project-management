import { useRef, useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import { api, ApiError, download } from '../api/client.ts';
import { useAuth } from '../auth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, Notice } from './ui.tsx';

/** One file out, and back in. Restoring over projects needs a choice and a confirmation. */
export function BackupCard() {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<number | null>(null);

  const restore = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || (replace && !window.confirm(t('backup.confirmReplace')))) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      let document: unknown;
      try {
        document = JSON.parse(await file.text());
      } catch {
        throw new ApiError(400, 'invalid_document', 'The file is not JSON');
      }
      const { imported } = await api.post<{ imported: Record<string, number> }>('/api/backup/restore', { document, replace });
      setDone(imported.projects ?? 0);
      setReplace(false);
      setFile(null);
      input.current!.value = '';
      // The name of the organisation came with it.
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('backup.title')}>
      <p className="muted">{t('backup.text')}</p>
      <button type="button" className="button" onClick={() => void download('/api/backup').then(() => setError(null), setError)}>
        <Download size={18} aria-hidden="true" /> {t('backup.download')}
      </button>
      <form className="card__footer" onSubmit={restore}>
        <ErrorNotice error={error} />
        {done !== null && <Notice kind="success">{t('backup.done', { count: done })}</Notice>}
        <Field label={t('backup.file')}>{(p) => <input {...p} ref={input} type="file" accept=".json,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
        <label className="check">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> {t('backup.replace')}
        </label>
        <p className="field__hint">{t('backup.replaceHint')}</p>
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy || !file}>
            {t('backup.submit')}
          </button>
        </div>
      </form>
    </Card>
  );
}
