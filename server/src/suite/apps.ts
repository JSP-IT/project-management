// The apps of Business Suite by their ids, with the name that people see in each language.
import type { Config } from '../config.ts';
import type { Lang } from '../auth/sso-messages.ts';

/** `host`: the app's first part of the address in the suite, which tells its name when it does not answer. */
const APPS: Record<string, { en: string; fi: string; host: string }> = {
  'business-checklists': { en: 'Business Checklists', fi: 'Tarkistuslistat', host: 'checklists' },
  'contract-reminder': { en: 'Contract Reminder', fi: 'Sopimusmuistuttaja', host: 'contracts' },
  'customer-management': { en: 'Customer Management', fi: 'Asiakkuudenhallinta', host: 'customers' },
  'employee-onboarding': { en: 'Employee Onboarding', fi: 'Perehdytys', host: 'onboarding' },
  invoicing: { en: 'Invoicing', fi: 'Laskutus', host: 'invoices' },
  'meeting-minutes': { en: 'Meeting Minutes', fi: 'Kokousmuistio', host: 'meetings' },
  'project-management': { en: 'Project Management', fi: 'Projektinhallinta', host: 'projects' },
  'quotation-calculator': { en: 'Quotation Calculator', fi: 'Tarjouslaskuri', host: 'quotes' },
  'staff-manager': { en: 'Staff Manager', fi: 'Henkilöstö', host: 'staff' },
  timesheet: { en: 'Timesheet', fi: 'Tuntikirjaus', host: 'timesheet' },
};

/** The app's name. For an app that is not in the table, the name that it gave, or its id. */
export function appName(app: string, lang: Lang, given = ''): string {
  return Object.hasOwn(APPS, app) ? APPS[app]![lang] : given || app;
}

/** The app that has such an address in the suite, or null when the address does not tell. */
export function appOfAddress(address: string): string | null {
  const host = new URL(address).hostname.split('.')[0]!;
  return Object.keys(APPS).find((app) => app === host || APPS[app]!.host === host) ?? null;
}

/** A name for an address that did not answer: the app that has such an address in the suite, or the host name. */
export function nameOfAddress(address: string, lang: Lang): string {
  const id = appOfAddress(address);
  return id ? appName(id, lang) : new URL(address).hostname;
}

/** What the pages can offer. */
export const connections = ({ apps }: Config) => ({
  customers: apps.directory.length > 0,
  people: apps.people !== null,
  hours: apps.hours !== null,
  invoices: apps.invoices !== null,
  tasks: apps.tasks.length > 0,
});
