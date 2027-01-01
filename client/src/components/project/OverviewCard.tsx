import { appName } from '../../apps.ts';
import { useI18n } from '../../i18n/index.tsx';
import { Card } from '../ui.tsx';
import { CustomerNow } from './CustomerNow.tsx';
import { counted, Fact, Progress, usePeriod, type PartProps } from './shared.tsx';

export function OverviewCard({ project, reload }: PartProps) {
  const { t, locale } = useI18n();
  const period = usePeriod()(project);
  const { customer, source } = project;
  const tasks = counted(project);
  return (
    <Card title={t('project.overview')} className="card--wide">
      <div className="overview">
        <div>
          <Progress done={tasks.filter((x) => x.status === 'done').length} total={tasks.length} />
          {project.description && <p className="preserve-lines overview__text">{project.description}</p>}
        </div>
        <dl className="facts">
          <Fact label={t('project.owner')}>{project.ownerName ?? t('project.noOwner')}</Fact>
          {period && <Fact label={t('project.period')}>{period}</Fact>}
          <Fact label={t('project.customer')}>
            {customer ? (
              <>
                {customer.name}
                {customer.businessId && <span className="muted"> ({customer.businessId})</span>}
                {project.billable && <span className="tag">{t('project.billable')}</span>}
                {customer.url && customer.app && (
                  <a className="block small" href={customer.url}>
                    {t('project.openRecord', { name: appName(customer.app, locale) })}
                  </a>
                )}
              </>
            ) : (
              t('project.internal')
            )}
          </Fact>
          {customer && (customer.contactPerson || customer.email || customer.phone || customer.address) && (
            <Fact label={t('project.contact')}>
              {customer.contactPerson && <span className="block">{customer.contactPerson}</span>}
              {customer.email && (
                <a className="block break" href={`mailto:${customer.email}`}>
                  {customer.email}
                </a>
              )}
              {customer.phone && (
                <a className="block" href={`tel:${customer.phone.replace(/[^\d+]/g, '')}`}>
                  {customer.phone}
                </a>
              )}
              {customer.address && <span className="preserve-lines">{customer.address}</span>}
            </Fact>
          )}
          {source && (
            <Fact label={t('project.source')}>
              <a href={source.url}>{source.title}</a>
            </Fact>
          )}
        </dl>
      </div>
      <CustomerNow project={project} reload={reload} />
    </Card>
  );
}
