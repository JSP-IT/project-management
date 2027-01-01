import { readFileSync } from 'node:fs';
import { expect, test as base, type Page } from '@playwright/test';

const PASSWORD = 'sample-password';

/** A page that fails the test when the browser reports an error, such as something that the security headers block. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    // An answer of the server that is an error is in the console too, and the tests ask for some of them on purpose.
    page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(m.text()));
    await use(page);
    expect(errors).toEqual([]);
  },
});

/** Signs in without the form, which has a test of its own. */
async function signIn(page: Page, who: string, path = '/') {
  const res = await page.request.post('/api/auth/login', { headers: { 'X-Requested-With': 'project-management' }, data: { email: `${who}@example.com`, password: PASSWORD } });
  expect(res.ok()).toBe(true);
  await page.goto(path);
}
const openProject = async (page: Page, name: string) => {
  await page.getByRole('link', { name, exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
};
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('a person signs in, makes a project with tasks and moves one on the board', async ({ page }) => {
  await page.goto('/projects');
  await page.getByLabel('Email').fill('eero@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'New project' }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Fill in this field.')).toBeVisible();
  await card(page, 'Project').getByLabel('Name').fill('Office move');
  await page.getByRole('button', { name: 'Customer project' }).click();
  await card(page, 'Customer').getByLabel('Name').fill('Test Customer Ltd');
  await page.getByLabel(/^Budget/).fill('1200,50');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Office move' })).toBeVisible();
  await expect(card(page, 'Budget and costs').getByText('€1,200.50').first()).toBeVisible();

  await card(page, 'Members').getByRole('button', { name: 'Add member' }).click();
  await page.getByLabel('Person').selectOption({ label: 'Sofia Demola (sofia@example.com)' });
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  await expect(card(page, 'Members').getByText('Sofia Demola')).toBeVisible();

  await page.getByRole('button', { name: 'Add task' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await dialog.getByLabel('Title').fill('Pack the archive');
  await dialog.getByLabel(/Assignee/).selectOption('Sofia Demola');
  await dialog.getByLabel(/Estimated hours/).fill('2,5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('0 of 1 tasks done')).toBeVisible();

  await page.getByRole('button', { name: 'Board' }).click();
  const done = page.getByRole('region', { name: /^Done/ });
  await page.getByRole('listitem').filter({ hasText: 'Pack the archive' }).first().dragTo(done);
  await expect(done.getByText('Pack the archive')).toBeVisible();
  await expect(page.getByText('1 of 1 tasks done')).toBeVisible();
});

test('a member sees their projects without the money, and changes only their own tasks', async ({ page }) => {
  await signIn(page, 'helmi', '/projects');
  await expect(page.getByRole('link', { name: 'Spring maintenance round' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New layout for the warehouse' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'New project' })).toHaveCount(0);
  await openProject(page, 'Club room renovation');
  await expect(page.getByText('Budget and costs')).toHaveCount(0);
  await expect(page.getByLabel('State: Order the acoustic panels')).toHaveCount(0);
  await page.getByLabel('State: Primer').selectOption('Done');
  await expect(page.getByText('4 of 9 tasks done')).toBeVisible();
  // The address of a project of others does not tell that it exists.
  const others = await page.request.get('/api/projects/2');
  expect(others.status()).toBe(404);
  await page.goto('/projects/2');
  await expect(page.getByRole('alert')).toHaveText('Not found.');
});

test('a form works with the keyboard alone, and the focus returns to where it was', async ({ page }) => {
  await signIn(page, 'eero', '/projects');
  await openProject(page, 'Spring maintenance round');
  const add = page.getByRole('button', { name: 'Add milestone' });
  await add.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add milestone' });
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Round done');
  await dialog.getByLabel('Due date').fill('2099-05-01');
  await page.keyboard.press('Enter');
  await expect(card(page, 'Milestones').getByText('Round done')).toBeVisible();
});

test('the pages fit a phone in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, 'aino');
  for (const language of ['English', 'Suomi']) {
    await page.goto('/settings');
    await page.getByRole('main').getByRole('button', { name: language }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', language === 'English' ? 'en' : 'fi');
    for (const path of ['/', '/projects?status=all', '/projects/1', '/projects/1?view=board', '/projects/1/edit', '/projects/import', '/deadlines', '/users', '/audit', '/settings']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect([path, await page.evaluate(() => document.documentElement.scrollWidth)]).toEqual([path, 360]);
    }
  }
  await page.getByRole('main').getByRole('button', { name: 'English' }).click();
});

test('corrective actions of a security review become a project only once', async ({ page }) => {
  const file = 'docs/examples/security-audit-toolkit-corrective-actions.json';
  await signIn(page, 'eero', '/projects');
  await page.getByRole('link', { name: 'Import corrective actions' }).click();
  await page.getByLabel('File of corrective actions').setInputFiles(file);
  await expect(page.getByText(/^3 actions in the file/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Write down who may open the server room' }).uncheck();
  await page.getByLabel('Title of task 2').fill('Divide the network');
  await expect(page.getByText('2 tasks in the new project “Corrective actions of a security review”.')).toBeVisible();
  // Also with texts in every field the page fits a phone.
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Corrective actions of a security review' })).toBeVisible();
  await expect(page.getByText('0 of 2 tasks done')).toBeVisible();
  await expect(page.getByText('Divide the network', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Security Audit Toolkit: R-12 The backups/ })).toHaveAttribute('href', 'https://audit.example.com/o/1/risks/12');

  // The same file again, in Finnish: only the action that was left out is new, and it goes to the same project.
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'Suomi' }).click();
  await page.goto('/projects/import');
  await page.getByLabel('Korjaavien toimenpiteiden tiedosto').setInputFiles(file);
  await expect(card(page, 'Jo tehtävinä').getByRole('link', { name: 'Corrective actions of a security review' })).toHaveCount(2);
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  const option = page.getByRole('option', { name: /Corrective actions of a security review$/ });
  await page.getByLabel('Projekti', { exact: true }).selectOption((await option.getAttribute('value'))!);
  await page.getByRole('button', { name: 'Lisää projektiin' }).click();
  await expect(page.getByText('0/3 tehtävää valmiina')).toBeVisible();
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'English' }).click();
});

test('the project page prints without its buttons', async ({ page }) => {
  await signIn(page, 'eero', '/projects');
  await openProject(page, 'Club room renovation');
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('Vinyl flooring, 62 m²')).toBeVisible();
  await expect(page.getByRole('navigation')).toBeHidden();
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('a project is archived, and a backup brings back what was there', async ({ page }) => {
  await signIn(page, 'aino', '/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^projectmanagement-backup-\d{4}-\d\d-\d\d\.json$/);
  const file = await download.path();
  expect(readFileSync(file, 'utf8')).not.toContain('scrypt');

  page.on('dialog', (d) => void d.accept());
  await page.goto('/projects?status=completed');
  await openProject(page, 'Website renewal');
  await page.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  await page.goto('/projects?status=all');
  await expect(page.getByRole('link', { name: 'Club room renovation' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Website renewal' })).toHaveCount(0);

  await page.goto('/settings');
  await page.getByLabel('Restore from a backup file').setInputFiles(file);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Nothing was changed');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByText(/^Restored \d projects/)).toBeVisible();
  await page.goto('/projects?status=all');
  await expect(page.getByRole('link', { name: 'Website renewal' })).toBeVisible();
});
