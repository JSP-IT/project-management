import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App.tsx';
import { admin, joined, managed, manager, mockFetch, renderWithProviders, user } from './helpers.tsx';

type Body = { status?: number; body?: unknown };
/** The server's answers by "METHOD path", with everyone signed in as `who`. */
function start(path: string, who: object | null, answers: Record<string, Body | unknown[]> = {}, connections: object = {}) {
  const calls = mockFetch((url, init) => {
    const key = `${init.method} ${url}`;
    if (key in answers) return Array.isArray(answers[key]) ? { body: answers[key] } : (answers[key] as Body);
    if (key === 'GET /api/auth/status') return { body: { setupRequired: false, user: who, organizationName: 'Example Ltd', localLogin: true, sso: null, suiteUrl: null, hasPassword: true, connections } };
    if (/^GET \/api\/(projects(\?.*)?|deadlines|projects\/\d+\/activity)$/.test(key)) return { body: { items: [], next: null } };
    if (init.method === 'GET') return { body: [] };
    return undefined;
  });
  renderWithProviders(<AppRoutes />, { path });
  const sent = (method: string, url: string) => calls.filter((c) => c.init.method === method && c.url === url).map((c) => JSON.parse(String(c.init.body)));
  return { calls, sent };
}

describe('signing in', () => {
  it('shows the sign-in page without a session, and the reason of a failure', async () => {
    start('/', null, { 'POST /api/auth/login': { status: 401, body: { error: 'invalid_credentials', message: 'x' } } });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
  });

  it('returns to sign-in when the session has ended', async () => {
    start('/projects', user, { 'GET /api/projects': { status: 401, body: { error: 'unauthenticated' } } });
    expect(await screen.findByText('Your session has ended. Sign in again.')).toBeInTheDocument();
  });

  it('tells when the server cannot be reached instead of asking to sign in', async () => {
    start('/', null, { 'GET /api/auth/status': { status: 500, body: {} } });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('stays on the page and says so when signing out fails', async () => {
    start('/projects', user, { 'POST /api/auth/logout': { status: 500, body: {} } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('you are still signed in');
  });
});

describe('menu and pages by role', () => {
  it('an employee has no administration and cannot open it by address', async () => {
    start('/audit', user);
    expect(await screen.findByRole('heading', { name: 'Hello, Sofia' })).toBeInTheDocument();
    const menu = within(screen.getByRole('navigation', { name: 'Main menu' }));
    expect(menu.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Projects', 'Deadlines', 'Settings']);
  });

  it('an administrator has', async () => {
    start('/', admin);
    const menu = within(await screen.findByRole('navigation', { name: 'Main menu' }));
    expect(menu.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Projects', 'Deadlines', 'Accounts', 'Audit log', 'Settings']);
  });
});

const PROJECT = { 'GET /api/projects/5': { body: managed } };
const card = async (name: string) => within(await screen.findByRole('region', { name }));

describe('the first page', () => {
  it('has the own tasks, whose state can be changed at once, and what is late', async () => {
    const { sent } = start('/', user, {
      'GET /api/my/tasks': [{ id: 11, title: 'Paint', status: 'todo', dueDate: '2020-01-01', projectId: 5, projectName: 'Club room', version: 2 }],
      'GET /api/deadlines': { body: { items: [{ kind: 'milestone', id: 7, title: 'Half', dueDate: '2020-01-01', projectId: 5, projectName: 'Club room', personName: null, mine: false }, { kind: 'task', id: 8, title: 'Far away', dueDate: '2099-01-01', projectId: 5, projectName: 'Club room', personName: null, mine: false }] } },
      'PATCH /api/tasks/11': { status: 204 },
    });
    await userEvent.selectOptions((await card('My tasks')).getByRole('combobox', { name: 'State: Paint' }), 'Done');
    await waitFor(() => expect(sent('PATCH', '/api/tasks/11')).toEqual([{ version: 2, status: 'done' }]));
    const late = await card('Late and coming soon');
    expect(late.getByText(/Late: 1 Jan 2020/)).toBeInTheDocument();
    expect(late.queryByText('Far away')).not.toBeInTheDocument();
  });
});

describe('a project', () => {
  it('counts progress and hours through the subtasks, and costs in cents', async () => {
    start('/projects/5', manager, { ...PROJECT, 'GET /api/projects/5/hours': { body: { state: 'ok', name: 'Timesheet', scope: 'all', sums: { minutes: 600, approvedMinutes: 300, billableMinutes: 0 } } } }, { hours: true });
    expect(await screen.findByText('1 of 2 tasks done')).toBeInTheDocument();
    const hours = await card('Hours');
    expect(hours.getByText(/^7.5 h/)).toHaveTextContent('7.5 h (sum of the tasks)');
    expect(await hours.findByText('Over the plan')).toBeInTheDocument();
    expect(hours.getByText('2.5 h')).toBeInTheDocument();
    const money = await card('Budget and costs');
    expect(money.getByText('€999.70')).toBeInTheDocument();
    expect(money.getByText('€600.00')).toBeInTheDocument();
  });

  it('a member sees no money, and changes only the state of their own tasks', async () => {
    start('/projects/5', user, { 'GET /api/projects/5': { body: joined } });
    expect(await screen.findByRole('combobox', { name: 'State: Paint' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'State: Floor' })).not.toBeInTheDocument();
    for (const name of ['Edit', 'Archive', 'Add task', 'Add member', 'Add milestone', 'Edit: Paint']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Budget and costs' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add note' })).toBeInTheDocument();
  });

  it('hours of only a part of the people are not compared with the plan', async () => {
    start('/projects/5', user, { 'GET /api/projects/5': { body: joined }, 'GET /api/projects/5/hours': { body: { state: 'ok', name: 'Timesheet', scope: 'own', sums: { minutes: 60, approvedMinutes: 0, billableMinutes: 0 } } } }, { hours: true });
    expect(await screen.findByText('You see only your own hours.')).toBeInTheDocument();
    expect(screen.queryByText('Left of the plan')).not.toBeInTheDocument();
  });

  it('tells when another app does not answer', async () => {
    start('/projects/5', manager, { ...PROJECT, 'GET /api/projects/5/hours': { body: { state: 'unavailable', name: 'Timesheet', scope: 'all', sums: null } }, 'GET /api/projects/5/invoices': { body: { state: 'sign_in', name: 'Invoicing', currency: '', sums: null } } }, { hours: true, invoices: true });
    expect(await screen.findByText(/Timesheet does not answer right now/)).toBeInTheDocument();
    expect(await screen.findByText('Sign out and in again to see the data of Invoicing.')).toBeInTheDocument();
  });

  it('is archived only after a confirmation, and an archived one has nothing to change', async () => {
    const answers: Record<string, Body> = { ...PROJECT, 'POST /api/projects/5/archive': { status: 204 } };
    const { sent } = start('/projects/5', admin, answers);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(sent('POST', '/api/projects/5/archive')).toHaveLength(0);
    answers['GET /api/projects/5'] = { body: { ...managed, relation: 'admin', archived: true, canManage: false } };
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Delete for good' })).toBeInTheDocument();
    for (const name of ['Add task', 'Add note', 'Add cost']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});

describe('the customer of a project that was copied from another app', () => {
  const customer = { name: 'Customer Oy', businessId: '1234567-8', contactPerson: 'Anna', email: 'anna@example.com', phone: '040', address: 'Street 1\n00100 Helsinki', app: 'customer-management', id: 'customer:12', url: 'https://customers.example.com/12' };
  const { app: _app, ...record } = customer;
  const copied = { ...managed, customer };
  const NOW = 'GET /api/projects/5/customer-now';
  const open = (project: object, now: Body, more: Record<string, Body> = {}, who: object = manager) => {
    const answers: Record<string, Body> = { 'GET /api/projects/5': { body: project }, [NOW]: now, ...more };
    return { answers, ...start('/projects/5', who, answers, { customers: true }) };
  };
  const ok = (now: object | null): Body => ({ body: { state: 'ok', name: 'Customer Management', record: now } });
  const take = () => screen.queryByRole('button', { name: 'Take the current details' });

  it('shows what has changed, and takes it only when the person chooses', async () => {
    const { answers, sent } = open(copied, ok({ ...record, name: ' Customer Oy ', phone: '050', email: '', address: 'Street 1 \r\n00100 Helsinki\n' }), { 'PATCH /api/projects/5': { status: 204 } });
    expect(await screen.findByText('The details of the customer have changed in Customer Management.')).toBeInTheDocument();
    // Spaces, line breaks and a detail that the other app does not have are not differences.
    const shown = document.querySelector('.changes')!;
    expect(within(shown as HTMLElement).getAllByRole('term').map((x) => x.textContent)).toEqual(['Phone']);
    expect(shown).toHaveTextContent('PhoneIn this project040In Customer Management050');
    expect(sent('PATCH', '/api/projects/5')).toEqual([]);
    answers['GET /api/projects/5'] = { body: { ...copied, version: 5, customer: { ...customer, phone: '050' } } };
    await userEvent.click(take()!);
    expect(await screen.findByText('The project now has the current details.')).toBeInTheDocument();
    expect(sent('PATCH', '/api/projects/5')).toMatchObject([{ version: 4, customer: { ...customer, name: ' Customer Oy ', phone: '050', address: expect.stringContaining('Street 1') } }]);
    expect(take()).not.toBeInTheDocument();
  });

  it('links the project to the record that is left of a merge', async () => {
    const { sent } = open(copied, ok({ ...record, id: 'customer:30', url: '' }), { 'PATCH /api/projects/5': { status: 409, body: { error: 'changed', message: 'x' } } });
    expect(await screen.findByText('The customer has been merged into another one in Customer Management: Customer Oy.')).toBeInTheDocument();
    await userEvent.click(take()!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed this');
    expect(sent('PATCH', '/api/projects/5')).toEqual([{ version: 4, customer: { ...customer, id: 'customer:30', url: '' } }]);
  });

  it('says nothing when the details are the same', async () => {
    const { calls } = open(copied, ok(record));
    await waitFor(() => expect(calls.map((c) => c.url)).toContain('/api/projects/5/customer-now'));
    await screen.findByText('1 of 2 tasks done');
    expect(document.querySelector('.customer-now')).toHaveTextContent(/^$/);
  });

  it.each([
    [{ body: { state: 'unavailable', name: 'Customer Management', record: null } }, /Customer Management does not answer right now/],
    [{ body: { state: 'not_connected', name: 'Customer Management', record: null } }, /Customer Management is not connected to this app/],
    [{ status: 500, body: {} }, /could not be compared with Customer Management/],
    [ok(null), /does not have the customer any more/],
  ] as [Body, RegExp][])('tells calmly why there is nothing to compare with', async (now, text) => {
    open(copied, now);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(take()).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Customer Management' })).toBeInTheDocument();
  });

  it('is not asked for those who cannot edit, in the archive or for a customer that was typed here', async () => {
    for (const project of [{ ...joined, customer }, { ...copied, archived: true, canManage: false }, managed]) {
      const { calls } = open(project, ok({ ...record, phone: '050' }));
      await screen.findByText('1 of 2 tasks done');
      expect(calls.map((c) => c.url)).not.toContain('/api/projects/5/customer-now');
      cleanup();
    }
  });
});

describe('tasks', () => {
  it('are on the board by state, with a list for changing it without a mouse', async () => {
    const { sent } = start('/projects/5?view=board', manager, { ...PROJECT, 'PATCH /api/tasks/13': { status: 409, body: { error: 'changed', message: 'x' } } });
    const todo = await card('To do 2');
    expect(todo.getAllByRole('listitem')).toHaveLength(2);
    expect((await card('Done 1')).getByText('Primer')).toBeInTheDocument();
    await userEvent.selectOptions(todo.getByRole('combobox', { name: 'State: Floor' }), 'In progress');
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed this');
    expect(sent('PATCH', '/api/tasks/13')).toEqual([{ version: 3, status: 'doing' }]);
  });

  it('a card is dragged to another column', async () => {
    const { sent } = start('/projects/5?view=board', manager, { ...PROJECT, 'PATCH /api/tasks/13': { status: 204 } });
    const { container } = { container: (await screen.findByText('Floor', { selector: '.task__title' })).closest('li')! };
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(container, { dataTransfer });
    fireEvent.dragOver(screen.getByRole('region', { name: 'Done 1' }), { dataTransfer });
    fireEvent.drop(screen.getByRole('region', { name: 'Done 1' }), { dataTransfer });
    await waitFor(() => expect(sent('PATCH', '/api/tasks/13')).toEqual([{ version: 3, status: 'done' }]));
  });

  it('only what changed is sent, a decimal comma is understood, and a number that is not one is explained', async () => {
    const { sent } = start('/projects/5', manager, { ...PROJECT, 'PATCH /api/tasks/11': { status: 400, body: { error: 'validation', issues: [{ path: 'estimatedHours', message: 'invalid_hours' }] } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit: Paint' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit task' }));
    const hours = dialog.getByLabelText(/Estimated hours/);
    for (const value of ['1 200,5', 'many']) {
      await userEvent.clear(hours);
      await userEvent.type(hours, value);
      await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
      expect(await dialog.findByText(/Give hours from 0/)).toBeInTheDocument();
    }
    expect(sent('PATCH', '/api/tasks/11')).toEqual([{ estimatedHours: 1200.5, version: 1 }, { estimatedHours: 'many', version: 1 }]);
  });

  it('move in the list with buttons', async () => {
    const { sent } = start('/projects/5', manager, { ...PROJECT, 'POST /api/tasks/11/move': { status: 204 }, 'POST /api/tasks/13/move': { status: 204 } });
    expect(await screen.findByRole('button', { name: 'Move up: Paint' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Move down: Paint' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move up: Floor' }));
    expect(sent('POST', '/api/tasks/11/move')).toEqual([{ before: null }]);
    expect(sent('POST', '/api/tasks/13/move')).toEqual([{ before: 11 }]);
  });

  it('are sent to another app, and what is done there is asked when the page is opened', async () => {
    const tasks = [{ ...managed.tasks[0]!, sent: [{ app: 'business-checklists', url: 'https://checklists.example.com/1', status: 'open' }] }, ...managed.tasks.slice(1)];
    const { sent, calls } = start(
      '/projects/5',
      manager,
      {
        'GET /api/projects/5': { body: { ...managed, tasks } },
        'POST /api/projects/5/task-status': { body: { signIn: false, changed: false } },
        'GET /api/task-targets': [{ app: 'business-checklists', name: 'Business Checklists', state: 'ok', items: [{ id: 'new', title: 'New checklist', detail: '' }] }, { app: null, name: 'Employee Onboarding', state: 'forbidden', items: [] }],
        'POST /api/projects/5/send-tasks': { body: [{ id: 13, state: 'not_found' }] },
      },
      { tasks: true },
    );
    expect(await screen.findByRole('link', { name: 'Sent to Business Checklists' })).toHaveAttribute('href', 'https://checklists.example.com/1');
    await waitFor(() => expect(sent('POST', '/api/projects/5/task-status')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Send to another app' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Send tasks to another app' }));
    expect(await dialog.findByText('You have no role in Employee Onboarding.')).toBeInTheDocument();
    await userEvent.selectOptions(dialog.getByLabelText('Where to'), 'New checklist');
    // Neither what is done nor what is there already.
    expect(dialog.getAllByRole('checkbox').map((c) => c.closest('label')!.textContent!.trim())).toEqual(['Floor']);
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Floor' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Send (1)' }));
    expect(await dialog.findByText(/Not all tasks were sent/)).toHaveTextContent('The chosen place is no longer there.');
    expect(sent('POST', '/api/projects/5/send-tasks')).toEqual([{ app: 'business-checklists', target: 'new', taskIds: [13] }]);
    expect(calls.filter((c) => c.url === '/api/projects/5').length).toBeGreaterThan(1);
  });
});

describe('the form of a project', () => {
  const accounts = { 'GET /api/accounts': [{ id: 1, name: 'Aino Esimerkki', email: 'aino@example.com', role: 'admin' }, { id: 2, name: 'Eero Malli', email: 'eero@example.com', role: 'manager' }, { id: 3, name: 'Sofia Demola', email: 'sofia@example.com', role: 'employee' }] };

  it('copies a customer from another app, and shows a wrong field in the language of the person', async () => {
    const found = { id: 'customer:12', name: 'Asunto Oy Esimerkki', businessId: '1234567-8', contactPerson: 'Anna', email: '', phone: '', address: 'Street 1', url: 'https://customers.example.com/12' };
    const { sent } = start(
      '/projects/new',
      manager,
      {
        ...accounts,
        'GET /api/lookup/customers?q=esim': [{ app: 'customer-management', name: 'Customer Management', state: 'ok', items: [found] }, { app: null, name: 'Quotation Calculator', state: 'unavailable', items: [] }],
        'POST /api/projects': { status: 400, body: { error: 'validation', issues: [{ path: 'name', message: 'required' }] } },
      },
      { customers: true },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Customer project' }));
    await userEvent.type(screen.getByLabelText(/Search for a customer/), 'esim');
    await userEvent.click(await screen.findByRole('button', { name: /Asunto Oy Esimerkki/ }));
    expect(screen.getByText('From Customer Management')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Budget/), '1500,50');
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await (await card('Project')).findByLabelText('Name')).toHaveAccessibleDescription('Fill in this field.');
    const { id, url, ...copied } = found;
    expect(sent('POST', '/api/projects')).toMatchObject([{ name: '', ownerId: 2, budget: 1500.5, currency: 'EUR', plannedHours: null, customer: { ...copied, app: 'customer-management', id, url } }]);
    // An employee cannot own a project.
    expect(within(screen.getByLabelText('Owner')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Aino Esimerkki', 'Eero Malli']);
  });

  it('sends only what changed, and warns before the project is given away', async () => {
    const { sent } = start('/projects/5/edit', manager, { ...PROJECT, ...accounts, 'PATCH /api/projects/5': { status: 204 } });
    await userEvent.selectOptions(await screen.findByLabelText('Owner'), 'Aino Esimerkki');
    expect(screen.getByText(/You will no longer manage this project/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PATCH', '/api/projects/5')).toEqual([{ ownerId: 1, version: 4 }]));
  });
});

describe('a member', () => {
  it('who has an account is chosen, and a found person with the same email is that account', async () => {
    const { sent } = start(
      '/projects/5',
      manager,
      {
        ...PROJECT,
        'GET /api/accounts': [{ id: 4, name: 'Onni', email: 'onni@example.com', role: 'employee' }],
        'GET /api/lookup/people?q=onni': [{ app: 'staff-manager', name: 'Staff Manager', state: 'ok', items: [{ id: 'employee:7', name: 'Onni Näyte', email: 'Onni@example.com', team: 'Sales', url: 'https://staff.example.com/7' }] }],
        'POST /api/projects/5/members': { status: 409, body: { error: 'member_exists', message: 'x' } },
      },
      { people: true },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Add member' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Add member' }));
    await userEvent.type(dialog.getByLabelText(/Search in the staff directory/), 'onni');
    await userEvent.click(await dialog.findByRole('button', { name: /Onni Näyte/ }));
    await userEvent.click(dialog.getByRole('button', { name: 'Add' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('in the project already');
    expect(sent('POST', '/api/projects/5/members')).toEqual([{ userId: 4, responsibility: '', person: { app: 'staff-manager', id: 'employee:7', url: 'https://staff.example.com/7' } }]);
  });
});

describe('lists', () => {
  const row = { id: 5, code: 'P-2027-005', name: 'Club room', status: 'active', archived: false, customerName: null, ownerName: 'Eero Malli', startDate: null, endDate: '2027-03-01', relation: 'owner', tasks: 4, tasksDone: 1, overdue: 2 };

  it('filter by the address, but keep the search out of it', async () => {
    const { calls } = start('/projects?status=completed&late=true&kind=x', user, { 'GET /api/projects?status=completed&late=true': { body: { items: [row], more: false } } });
    expect(await screen.findByRole('link', { name: 'Club room' })).toHaveAttribute('href', '/projects/5');
    expect(screen.getByText('until 1 Mar 2027')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox'), 'nobody');
    expect(await screen.findByText(/You see the projects that you are a member of/)).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toContain('/api/projects?q=nobody&status=completed&late=true');
    expect(window.location.search).toBe('');
  });

  it('the chosen projects go to a reference file, and a failure is not saved as a file', async () => {
    const answers: Record<string, Body> = { 'GET /api/projects': { body: { items: [row, { ...row, id: 6, name: 'Other' }], more: false } }, 'POST /api/exports/references': { status: 500, body: {} } };
    const { sent } = start('/projects', manager, answers);
    const create = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await userEvent.click(await screen.findByRole('button', { name: 'Reference file' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Choose Other' }));
    await userEvent.click(screen.getByRole('button', { name: 'Download (1)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(sent('POST', '/api/exports/references')).toEqual([{ projectIds: [6] }]);
  });

  it('deadlines are grouped, and only the own ones shown when wanted', async () => {
    const item = { kind: 'task', id: 1, title: 'Late task', dueDate: '2020-01-01', projectId: 5, projectName: 'Club room', personName: 'Sofia', mine: true };
    start('/deadlines', user, { 'GET /api/deadlines': { body: { items: [item, { ...item, kind: 'project_end', id: 5, title: 'Club room', dueDate: '2099-01-01', mine: false }], more: false } } });
    expect(await screen.findByRole('heading', { name: 'Late (1)' })).toBeInTheDocument();
    expect(screen.getByText('Project ends · Sofia')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only mine' }));
    expect(screen.queryByRole('heading', { name: 'Coming (1)' })).not.toBeInTheDocument();
  });

  it('the audit log shows older entries after the newer ones, and roles, states and apps in words', async () => {
    const item = { at: '2026-12-25T10:00:00Z', action: 'user.update', fields: ['role'], detail: 'employee > admin', entity: 'user', entityId: 3, projectId: null, automatic: false, actorName: 'Aino', targetName: 'Sofia' };
    start('/audit', admin, {
      'GET /api/audit': { body: { items: [{ ...item, id: 9 }, { ...item, id: 8, action: 'task.update', fields: ['status'], detail: 'done', projectId: 5, targetName: 'Club room', actorName: null, automatic: true }], next: 8 } },
      'GET /api/audit?before=8': { body: { items: [{ ...item, id: 7, action: 'task.send', fields: [], detail: 'business-checklists' }], next: null } },
    });
    expect(await screen.findByText('Employee → Administrator')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('The application')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Club room' })).toHaveAttribute('href', '/projects/5');
    await userEvent.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Business Checklists')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
  });
});

describe('data', () => {
  it('a backup replaces the projects only when it is chosen and confirmed', async () => {
    const { sent } = start('/settings', admin, { 'POST /api/backup/restore': { body: { imported: { projects: 1 } } } });
    const backup = await card('Backup');
    const file = backup.getByLabelText('Restore from a backup file');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.upload(file, new File(['{"app":'], 'broken.json', { type: 'application/json' }));
    await userEvent.click(backup.getByRole('button', { name: 'Restore' }));
    expect(await backup.findByRole('alert')).toHaveTextContent('Nothing was changed');
    expect(confirm).not.toHaveBeenCalled();
    await userEvent.upload(file, new File(['{"app":"x"}'], 'backup.json', { type: 'application/json' }));
    await userEvent.click(backup.getByRole('checkbox'));
    await userEvent.click(backup.getByRole('button', { name: 'Restore' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent('POST', '/api/backup/restore')).toEqual([]);
    confirm.mockReturnValue(true);
    await userEvent.click(backup.getByRole('button', { name: 'Restore' }));
    expect(await backup.findByText(/Restored 1 project\./)).toBeInTheDocument();
    expect(sent('POST', '/api/backup/restore')).toEqual([{ document: { app: 'x' }, replace: true }]);
  });

  it('only a closed account can be deleted', async () => {
    const account = { id: 8, email: 'x@example.com', name: 'Open One', role: 'employee', disabled: false, hasPassword: true, singleSignOn: false };
    const { calls } = start('/users', admin, { 'GET /api/users': [account, { ...account, id: 9, name: 'Closed One', disabled: true }], 'DELETE /api/users/9': { status: 204 } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete: Closed One' }));
    expect(screen.queryByRole('button', { name: 'Delete: Open One' })).not.toBeInTheDocument();
    await waitFor(() => expect(calls.map((c) => `${c.init.method} ${c.url}`)).toContain('DELETE /api/users/9'));
  });
});
