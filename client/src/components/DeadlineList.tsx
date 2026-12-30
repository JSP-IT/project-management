import { Link } from 'react-router';
import type { Deadline } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { today } from '../numbers.ts';

/** Tasks, milestones and ends of projects with their dates. A late one is told in words too, not only with a colour. */
export function DeadlineList({ items }: { items: Deadline[] }) {
  const { t, formatDate } = useI18n();
  return (
    <ul className="compact-list compact-list--dates">
      {items.map((i) => {
        const late = i.dueDate < today();
        return (
          <li key={`${i.kind}-${i.id}`}>
            <span>
              <Link to={`/projects/${i.projectId}`} className="list-title">
                {i.title}
              </Link>
              <span className="muted small block">
                {[t(`deadlines.${i.kind}`), ...(i.kind === 'project_end' ? [] : [i.projectName]), ...(i.personName ? [i.personName] : [])].join(' · ')}
              </span>
            </span>
            <span className={`nowrap ${late ? 'late' : ''}`}>
              {late && `${t('deadlines.late')}: `}
              {formatDate(i.dueDate)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
