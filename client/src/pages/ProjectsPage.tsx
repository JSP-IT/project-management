import { useEffect, useState } from 'react';
import { Download, FileJson, FileUp, FolderKanban, FolderPlus, Search } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { api, download, qs } from '../api/client.ts';
import { STATUSES, type ProjectListItem } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { Progress, StatusBadge, usePeriod } from '../components/project/shared.tsx';
import { Card, EmptyState, ErrorNotice, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import type { MessageKey } from '../i18n/en.ts';
import { useI18n } from '../i18n/index.tsx';

const SCOPES = ['open', ...STATUSES, 'archived', 'all'] as const;
const scopeText = (s: (typeof SCOPES)[number]): MessageKey => (s === 'open' || s === 'all' ? `projects.status.${s}` : `status.${s}`);
const KINDS = ['customer', 'internal'] as const;
const FLAGS = ['mine', 'late'] as const;

export function ProjectsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const period = usePeriod();
  const [params, setParams] = useSearchParams();
  // An address from elsewhere may have anything in it.
  const status = SCOPES.find((s) => s === params.get('status')) ?? 'open';
  const kind = KINDS.find((k) => k === params.get('kind')) ?? '';
  const flags = Object.fromEntries(FLAGS.map((f) => [f, params.get(f) === 'true' ? 'true' : ''])) as Record<(typeof FLAGS)[number], string>;
  // The search stays out of the page address, because browsers and proxies remember addresses.
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const query = qs({ q, status: status === 'open' ? '' : status, kind, ...flags });
  const { data, error: loadError, loading } = useLoader(() => api.get<{ items: ProjectListItem[]; more: boolean }>(`/api/projects${query}`), [query]);
  const [error, setError] = useState<unknown>(null);
  /** The projects that go to the reference file, or null when nobody is choosing. */
  const [picked, setPicked] = useState<ReadonlySet<number> | null>(null);
  const setParam = (name: string, value: string) =>
    setParams((p) => {
      if (value) p.set(name, value);
      else p.delete(name);
      return p;
    });
  const manager = user?.role !== 'employee';
  const save = (path: string, body?: unknown) => download(path, body).then(() => setError(null), setError);
  const items = data?.items ?? [];
  const chosen = items.filter((p) => picked?.has(p.id)).map((p) => p.id);

  return (
    <>
      <PageHeader
        title={t('projects.title')}
        actions={
          <>
            <button type="button" className="button" onClick={() => void save(`/api/exports/projects${query}`)}>
              <Download size={18} aria-hidden="true" /> {t('projects.csv')}
            </button>
            {manager && (
              <>
                <button type="button" className="button" aria-pressed={picked !== null} onClick={() => setPicked(picked ? null : new Set())}>
                  <FileJson size={18} aria-hidden="true" /> {t('projects.references')}
                </button>
                <Link to="/projects/import" className="button">
                  <FileUp size={18} aria-hidden="true" /> {t('import.title')}
                </Link>
                <Link to="/projects/new" className="button button--primary">
                  <FolderPlus size={18} aria-hidden="true" /> {t('projects.add')}
                </Link>
              </>
            )}
          </>
        }
      />
      <div className="filters">
        <div className="filters__row filters__row--wrap">
          <label className="search-input search-input--grow">
            <Search size={18} aria-hidden="true" />
            <span className="visually-hidden">{t('projects.search')}</span>
            <input type="search" placeholder={t('projects.search')} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <select aria-label={t('projects.status')} value={status} onChange={(e) => setParam('status', e.target.value === 'open' ? '' : e.target.value)}>
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {t(scopeText(s))}
              </option>
            ))}
          </select>
          <select aria-label={t('projects.kind')} value={kind} onChange={(e) => setParam('kind', e.target.value)}>
            <option value="">{t('projects.kind.all')}</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`projects.kind.${k}`)}
              </option>
            ))}
          </select>
          {FLAGS.map((f) => (
            <label key={f} className="check filters__check">
              <input type="checkbox" checked={flags[f] !== ''} onChange={(e) => setParam(f, e.target.checked ? 'true' : '')} /> {t(`projects.${f}`)}
            </label>
          ))}
        </div>
      </div>
      <ErrorNotice error={error ?? loadError} />
      {picked && (
        <Notice kind="info">
          <p>{t('projects.referencesText')}</p>
          <div className="row-tools">
            <button type="button" className="button button--small button--primary" disabled={chosen.length === 0} onClick={() => void save('/api/exports/references', { projectIds: chosen }).then(() => setPicked(null))}>
              {t('projects.referencesDownload', { count: chosen.length })}
            </button>
            <button type="button" className="button button--small" onClick={() => setPicked(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </Notice>
      )}
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <>
            <p className="muted" role="status">
              {t('projects.count', { count: items.length })}
              {data.more && ` · ${t('projects.more')}`}
            </p>
            <Card className="table-card">
              {items.length === 0 ? (
                <EmptyState icon={<FolderKanban size={32} />}>{t(manager ? 'projects.empty' : 'projects.emptyMember')}</EmptyState>
              ) : (
                <table className="table table--responsive">
                  <thead>
                    <tr>
                      {picked && (
                        <th scope="col">
                          <input type="checkbox" aria-label={t('projects.pickAll')} checked={chosen.length === items.length} onChange={(e) => setPicked(new Set(e.target.checked ? items.map((p) => p.id) : []))} />
                        </th>
                      )}
                      <th scope="col">{t('field.name')}</th>
                      <th scope="col">{t('field.status')}</th>
                      <th scope="col">{t('field.customer')}</th>
                      <th scope="col">{t('field.ownerId')}</th>
                      <th scope="col">{t('project.period')}</th>
                      <th scope="col">{t('project.progress')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((p) => (
                      <tr key={p.id}>
                        {picked && (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={t('projects.pick', { name: p.name })}
                              checked={picked.has(p.id)}
                              onChange={() => {
                                const next = new Set(picked);
                                if (!next.delete(p.id)) next.add(p.id);
                                setPicked(next);
                              }}
                            />
                          </td>
                        )}
                        <td className="table__name">
                          <Link to={`/projects/${p.id}`} className="table__primary">
                            {p.name}
                          </Link>
                          <span className="muted small block">{p.code}</span>
                        </td>
                        <td data-label={t('field.status')}>
                          <StatusBadge status={p.status} archived={p.archived} />
                        </td>
                        <td data-label={t('field.customer')}>{p.customerName ?? <span className="muted">{t('project.internal')}</span>}</td>
                        <td data-label={t('field.ownerId')}>{p.ownerName ?? '–'}</td>
                        <td data-label={t('project.period')}>{period(p) || '–'}</td>
                        <td data-label={t('project.progress')}>
                          <span>
                            <Progress done={p.tasksDone} total={p.tasks} />
                            {p.overdue > 0 && <span className="late small block">{t('project.lateCount', { count: p.overdue })}</span>}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </>
        )
      )}
    </>
  );
}
