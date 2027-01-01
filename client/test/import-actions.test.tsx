import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../src/App.tsx';
import type { FileAction, Locale } from '../src/api/types.ts';
import { managed, manager, mockFetch, renderWithProviders, user } from './helpers.tsx';

const RISK_URL = 'https://audit.example.com/o/1/risks/12';
const action = (id: string, title: string, more: Partial<FileAction> = {}): FileAction => ({ id, title, instructions: '', dueOn: null, severity: 'high', risk: `R-1 Risk of ${id}`, url: null, imported: null, ...more });
const ACTIONS = [
  action('a', 'Move the backups', { instructions: 'Choose the place.', dueOn: '2027-03-15', severity: 'critical', risk: 'R-12 Same room', url: RISK_URL }),
  action('b', 'Divide the network'),
  action('c', 'List the keys', { imported: { project: { id: 8, name: 'Earlier work' } } }),
  action('d', 'Lock the door', { imported: { project: null } }),
];
const FILE = { format: 'business-suite/corrective-actions', version: 1 };
const file = (content = JSON.stringify(FILE)) => new File([content], 'actions.json', { type: 'application/json' });
const PREVIEW = '/api/corrective-actions/preview';
const IMPORT = '/api/corrective-actions/import';
type Answer = { status?: number; body: unknown };

function start(answers: Record<string, Answer | (() => Answer)>, { locale = 'en' as Locale, who = manager as object } = {}) {
  const calls = mockFetch((url) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...who, locale }, organizationName: '', localLogin: true, sso: null, suiteUrl: null, hasPassword: true } };
    if (url === '/api/projects?status=open') {
      return { body: { items: [{ id: 5, code: 'P-5', name: 'Club room', relation: 'owner' }, { id: 6, code: 'P-6', name: 'Of someone else', relation: 'member' }], more: false } };
    }
    if (url === '/api/projects/5') return { body: managed };
    const answer = answers[url];
    return typeof answer === 'function' ? answer() : (answer ?? { body: { items: [], next: null } });
  });
  renderWithProviders(<AppRoutes />, { path: '/projects/import', locale });
  return (url: string) => calls.filter((c) => c.url === url).map((c) => JSON.parse(String(c.init.body)) as Record<string, unknown>);
}
const shown = (actions = ACTIONS): Answer => ({ body: { exportedAt: '2027-01-01T10:00:00.000Z', actions } });

describe('importing corrective actions', () => {
  it('shows the actions first, and makes the chosen ones as corrected only after the button', async () => {
    const sent = start({ [PREVIEW]: shown(), [IMPORT]: { status: 201, body: { id: 5 } } });
    await userEvent.upload(await screen.findByLabelText('File of corrective actions'), file());
    expect(await screen.findByText(/^4 actions in the file/)).toBeInTheDocument();
    expect(sent(PREVIEW)).toEqual([{ file: FILE }]);

    const earlier = within(screen.getByRole('region', { name: 'Tasks already' }));
    expect(earlier.getByRole('link', { name: 'Earlier work' })).toHaveAttribute('href', '/projects/8');
    expect(earlier.getByText('In a project that you cannot open')).toBeInTheDocument();
    expect(earlier.queryByRole('checkbox')).toBeNull();

    const tasks = within(screen.getByRole('region', { name: 'New tasks' }));
    expect(tasks.getByText('Severity: critical')).toBeInTheDocument();
    expect(tasks.getByText(/^Due 15 Mar 2027$/)).toBeInTheDocument();
    const risk = tasks.getByRole('link', { name: 'Risk R-12 Same room (opens in a new tab)' });
    expect(risk).toHaveAttribute('href', RISK_URL);
    expect(risk).toHaveAttribute('rel', 'noopener noreferrer');
    // Without an address the risk is only a text.
    expect(tasks.getByText('Risk R-1 Risk of b')).toBeInTheDocument();
    expect(tasks.getAllByRole('link')).toHaveLength(1);

    expect(tasks.getByLabelText(/^Description of task 1/)).toHaveValue('Choose the place.\n\nSeverity: critical');
    await userEvent.click(tasks.getByRole('checkbox', { name: 'Divide the network' }));
    expect(tasks.queryByLabelText('Title of task 2')).toBeNull();
    await userEvent.type(tasks.getByLabelText('Title of task 1'), ' now');
    const name = screen.getByLabelText('Name');
    expect(name).toHaveValue('Corrective actions of a security review');
    await userEvent.clear(name);
    await userEvent.type(name, 'Backups');
    expect(screen.getByText('1 task in the new project “Backups”.')).toBeInTheDocument();
    expect(sent(IMPORT)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Club room' })).toBeInTheDocument();
    expect(sent(IMPORT)).toEqual([
      { file: FILE, projectId: null, name: 'Backups', tasks: [{ id: 'a', title: 'Move the backups now', description: 'Choose the place.\n\nSeverity: critical', dueDate: '2027-03-15' }] },
    ]);
  });

  it('adds to an open project that the person manages, in Finnish', async () => {
    const sent = start({ [PREVIEW]: shown(), [IMPORT]: { status: 201, body: { id: 5 } } }, { locale: 'fi' });
    await userEvent.upload(await screen.findByLabelText('Korjaavien toimenpiteiden tiedosto'), file());
    const project = await screen.findByLabelText('Projekti');
    expect(within(project).getAllByRole('option').map((o) => o.textContent)).toEqual(['Uusi projekti', 'P-5 Club room']);
    await userEvent.selectOptions(project, 'P-5 Club room');
    expect(screen.queryByLabelText('Nimi')).toBeNull();
    expect(screen.getByLabelText(/^Tehtävän 1 kuvaus/)).toHaveValue('Choose the place.\n\nVakavuus: kriittinen');
    expect(screen.getByText('Projektiin ”Club room” tulee lisää 2 tehtävää.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Lisää projektiin' }));
    await waitFor(() => expect(sent(IMPORT)).toMatchObject([{ projectId: 5, name: '', tasks: [{ id: 'a' }, { id: 'b', dueDate: null }] }]));
  });

  it('shortens only what does not fit in a task, and says so', async () => {
    const title = 'T'.repeat(300);
    start({ [PREVIEW]: shown([action('a', title, { instructions: 'i'.repeat(8000) })]) });
    await userEvent.upload(await screen.findByLabelText('File of corrective actions'), file());
    expect(await screen.findByLabelText('Title of task 1')).toHaveValue(`${'T'.repeat(199)}…`);
    const description = screen.getByLabelText<HTMLTextAreaElement>(/^Description of task 1/);
    expect(description.value).toHaveLength(4000);
    expect(description.value.startsWith(`${title}\n\niii`)).toBe(true);
    expect(description.value.endsWith('i…\n\nSeverity: high')).toBe(true);
    expect(description).toHaveAccessibleDescription(/has been shortened/);
  });

  it('keeps the texts when someone else was faster, and shows what is a task now', async () => {
    let again = false;
    start({
      [PREVIEW]: () => shown(again ? ACTIONS.map((a) => (a.id === 'b' ? { ...a, imported: { project: null } } : a)) : ACTIONS),
      [IMPORT]: () => {
        again = true;
        return { status: 409, body: { error: 'already_imported' } };
      },
    });
    await userEvent.upload(await screen.findByLabelText('File of corrective actions'), file());
    await userEvent.type(await screen.findByLabelText('Title of task 1'), ' now');
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('so nothing was made');
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Divide the network' })).toBeNull());
    expect(screen.getByLabelText('Title of task 1')).toHaveValue('Move the backups now');
  });

  it('puts a fault at the task that has it', async () => {
    start({ [PREVIEW]: shown(), [IMPORT]: { status: 400, body: { error: 'validation', issues: [{ path: 'tasks.0.title', message: 'required' }] } } });
    await userEvent.upload(await screen.findByLabelText('File of corrective actions'), file());
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Move the backups' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(screen.getByLabelText('Title of task 2')).toHaveAccessibleDescription('Fill in this field.'));
  });

  it.each([
    ['en', 'The file cannot be used. Action 2: the due date must be a real date, such as 2027-02-01.', 'newer version of Security Audit Toolkit'],
    ['fi', 'Tiedostoa ei voi käyttää. Toimenpide 2: määräpäivän pitää olla oikea päivä, esimerkiksi 2027-02-01.', 'uudemmalla versiolla'],
  ] as const)('says what is wrong with a file, and sends nothing that cannot be one (%s)', async (locale, problem, newer) => {
    let answer: Answer = { status: 400, body: { error: 'invalid_action_file', issues: [{ path: 'actions.1', message: 'dueOn' }] } };
    const sent = start({ [PREVIEW]: () => answer }, { locale });
    const input = await screen.findByLabelText(locale === 'en' ? 'File of corrective actions' : 'Korjaavien toimenpiteiden tiedosto');
    await userEvent.upload(input, file('Title;Due'));
    expect(await screen.findByRole('alert')).toHaveTextContent(locale === 'en' ? 'This is not a file of corrective actions' : 'Tämä ei ole');
    await userEvent.upload(input, file(`"${'x'.repeat(1024 * 1024)}"`));
    expect(await screen.findByText(locale === 'en' ? 'The file is too large.' : 'Tiedosto on liian suuri.')).toBeInTheDocument();
    expect(sent(PREVIEW)).toEqual([]);
    await userEvent.upload(input, file());
    expect(await screen.findByText(problem)).toBeInTheDocument();
    answer = { status: 400, body: { error: 'newer_action_file' } };
    await userEvent.upload(input, file());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(newer));
    expect(screen.queryByRole('region', { name: /tasks|tehtävät/i })).toBeNull();
  });

  it('is not for an employee', async () => {
    start({}, { who: user });
    expect(await screen.findByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Import corrective actions' })).toBeNull();
  });
});

describe('a task that was made from a corrective action', () => {
  it('has a link to the risk', async () => {
    const source = { app: 'security-audit-toolkit', title: 'R-12 Same room', url: RISK_URL };
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: manager, organizationName: '', localLogin: true, sso: null, suiteUrl: null, hasPassword: true } };
      if (url === '/api/projects/5') return { body: { ...managed, tasks: [{ ...managed.tasks[0], source }] } };
      return { body: { items: [], next: null } };
    });
    renderWithProviders(<AppRoutes />, { path: '/projects/5' });
    expect(await screen.findByRole('link', { name: 'Security Audit Toolkit: R-12 Same room (opens in a new tab)' })).toHaveAttribute('href', RISK_URL);
  });
});
