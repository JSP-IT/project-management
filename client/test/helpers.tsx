import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { I18nProvider } from '../src/i18n/index.tsx';
import { ThemeProvider } from '../src/theme.tsx';
import { AuthProvider } from '../src/auth.tsx';
import type { Locale } from '../src/api/types.ts';

type Route = (url: string, init: RequestInit) => { status?: number; body?: unknown } | undefined;

/** Replaces fetch with a router of canned JSON responses and records every call. */
export function mockFetch(route: Route) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const res = route(url, init) ?? { status: 404, body: { error: 'not_found', message: 'Not found' } };
    const status = res.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(res.body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return calls;
}

export function renderWithProviders(ui: ReactNode, { locale = 'en' as Locale, path = '/' } = {}) {
  return render(
    <ThemeProvider>
      <I18nProvider locale={locale}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

export const user = { userId: 3, email: 'sofia@example.com', name: 'Sofia Demola', role: 'employee', locale: 'en' } as const;
export const manager = { ...user, userId: 2, email: 'eero@example.com', name: 'Eero Malli', role: 'manager' } as const;
export const admin = { ...user, userId: 1, email: 'aino@example.com', name: 'Aino Esimerkki', role: 'admin' } as const;

const task = { parentId: null, description: '', status: 'todo', assigneeId: null, assigneeName: null, milestoneId: null, dueDate: null, estimatedHours: null, doneAt: null, version: 1, sent: [], source: null };
/** A project as its owner gets it. */
export const managed = {
  id: 5,
  code: 'P-2027-005',
  name: 'Club room',
  description: 'Paint and floor',
  status: 'active',
  archived: false,
  ownerId: 2,
  ownerName: 'Eero Malli',
  startDate: '2027-01-04',
  endDate: null,
  plannedHours: null,
  billable: true,
  customer: { name: 'Customer Oy', businessId: '1234567-8', contactPerson: '', email: '', phone: '', address: '', app: null, id: null, url: '' },
  source: null,
  version: 4,
  relation: 'owner',
  memberId: null,
  canManage: true,
  money: { hourlyRate: 60, budget: 1000, currency: 'EUR', costs: [{ id: 1, date: '2027-01-05', description: 'Paint', amount: 0.1 }, { id: 2, date: '2027-01-06', description: 'Floor', amount: 0.2 }] },
  members: [{ id: 9, userId: 3, name: 'Sofia Demola', email: 'sofia@example.com', responsibility: 'Painting', personApp: null, personUrl: null }],
  milestones: [{ id: 7, name: 'Half', dueDate: '2099-01-01', doneAt: null }],
  tasks: [
    { ...task, id: 11, title: 'Paint', assigneeId: 9, assigneeName: 'Sofia Demola', estimatedHours: 100 },
    { ...task, id: 12, title: 'Primer', parentId: 11, status: 'done', assigneeId: 9, assigneeName: 'Sofia Demola', estimatedHours: 7.5 },
    { ...task, id: 13, title: 'Floor', dueDate: '2020-01-01', version: 3 },
  ],
  notes: [],
  links: [],
};
/** The same for a member: no money, and only the state of their own tasks can be changed. */
export const joined = { ...managed, relation: 'member', memberId: 9, canManage: false, money: null };
