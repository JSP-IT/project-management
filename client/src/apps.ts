import type { Locale } from './api/types.ts';

/** The names of the other apps that this one works with, by their ids. */
const NAMES: Record<string, Record<Locale, string>> = {
  'business-checklists': { en: 'Business Checklists', fi: 'Tarkistuslistat' },
  'contract-reminder': { en: 'Contract Reminder', fi: 'Sopimusmuistuttaja' },
  'customer-management': { en: 'Customer Management', fi: 'Asiakkuudenhallinta' },
  'employee-onboarding': { en: 'Employee Onboarding', fi: 'Perehdytys' },
  'quotation-calculator': { en: 'Quotation Calculator', fi: 'Tarjouslaskuri' },
  'security-audit-toolkit': { en: 'Security Audit Toolkit', fi: 'Tietoturvakatselmus' },
  'staff-manager': { en: 'Staff Manager', fi: 'Henkilöstö' },
};
export const appName = (id: string, locale: Locale) => NAMES[id]?.[locale] ?? id;
