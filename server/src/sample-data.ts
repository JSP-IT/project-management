import { audit, type AuditEntry } from './audit.ts';
import { hashPassword } from './auth/password.ts';
import { addDays, startOfDay, todayIn } from './dates.ts';
import type { Db } from './db/database.ts';
import type { Role } from './policy.ts';
import { saveSettings } from './settings.ts';

/** Public, so never for real use. */
export const SAMPLE_PASSWORD = 'sample-password';

type Text = Record<'fi' | 'en', string>;
type Person = 'aino' | 'eero' | 'helmi' | 'onni' | 'sofia';
/** Invented people of an invented company. */
const PEOPLE: Record<Person, { name: string; role: Role }> = {
  aino: { name: 'Aino Esimerkki', role: 'admin' },
  eero: { name: 'Eero Malli', role: 'manager' },
  helmi: { name: 'Helmi Kokeilu', role: 'employee' },
  onni: { name: 'Onni Näyte', role: 'employee' },
  sofia: { name: 'Sofia Demola', role: 'employee' },
};

interface Task {
  title: Text;
  hours?: number;
  /** Days from today. */
  due?: number;
  who?: Person;
  state?: 'doing' | 'done';
  milestone?: number;
  description?: Text;
  subtasks?: Task[];
}
interface Project {
  code: string;
  name: Text;
  description: Text;
  status: 'planned' | 'active' | 'on_hold' | 'completed';
  owner: Person;
  customer?: { name: Text; businessId?: string; contact?: string; email?: string; phone?: string; address?: string };
  start: number;
  end: number;
  rate?: number;
  budget?: number;
  members: [Person, Text][];
  /** People without an account, with their responsibilities. */
  others?: [string, Text][];
  milestones?: [name: Text, day: number, done?: true][];
  tasks: Task[];
  costs?: [Text, number, number][];
  notes?: [Person, number, Text][];
  links?: [Text, string][];
}

const PROJECTS: Project[] = [
  {
    code: 'P-001',
    name: { fi: 'Kerhohuoneen remontti', en: 'Club room renovation' },
    description: {
      fi: 'Maalaus, uusi lattia ja akustiikkapaneelit.\nTilaa käytetään iltaisin, joten työt tehdään arkisin klo 8–16.',
      en: 'Painting, a new floor and acoustic panels.\nThe room is used in the evenings, so the work is done on weekdays from 8 to 16.',
    },
    status: 'active',
    owner: 'eero',
    customer: {
      name: { fi: 'Taloyhtiö Kuvitteellinen', en: 'Imaginary Housing Company' },
      businessId: '1234567-8',
      contact: 'Iida Esimerkki',
      email: 'isannoitsija@example.com',
      phone: '050 555 0123',
      address: 'Esimerkkikatu 4\n00100 Helsinki',
    },
    start: -18,
    end: 26,
    rate: 58,
    budget: 7460,
    members: [
      ['helmi', { fi: 'Maalaus ja lattia', en: 'Painting and flooring' }],
      ['onni', { fi: 'Purku ja paneelit', en: 'Demolition and panels' }],
    ],
    others: [['Väinö Keksitty', { fi: 'Sähkötyöt (alihankkija)', en: 'Electrical work (subcontractor)' }]],
    milestones: [
      [{ fi: 'Purku valmis', en: 'Demolition done' }, -9, true],
      [{ fi: 'Seinät ja lattia valmiit', en: 'Walls and floor done' }, 9],
      [{ fi: 'Luovutus', en: 'Handover' }, 25],
    ],
    tasks: [
      { title: { fi: 'Vanhan lattian purku', en: 'Remove the old floor' }, hours: 12, due: -10, who: 'onni', state: 'done', milestone: 0 },
      { title: { fi: 'Jätteiden vienti', en: 'Take away the waste' }, hours: 3, due: -9, who: 'onni', state: 'done', milestone: 0 },
      {
        title: { fi: 'Seinien maalaus', en: 'Paint the walls' },
        description: { fi: 'Sävy S 0502-Y, puolihimmeä.', en: 'Shade S 0502-Y, semi-matt.' },
        due: 4,
        who: 'helmi',
        state: 'doing',
        milestone: 1,
        subtasks: [
          { title: { fi: 'Tasoitus ja hionta', en: 'Filling and sanding' }, hours: 10, due: -3, who: 'helmi', state: 'done' },
          { title: { fi: 'Pohjamaali', en: 'Primer' }, hours: 6, due: 0, who: 'helmi', state: 'doing' },
          { title: { fi: 'Pintamaali kahteen kertaan', en: 'Two coats of paint' }, hours: 8, due: 4, who: 'helmi' },
        ],
      },
      { title: { fi: 'Vinyylilankun asennus', en: 'Install the vinyl floor' }, hours: 18, due: 8, who: 'helmi', milestone: 1 },
      { title: { fi: 'Tilaa akustiikkapaneelit', en: 'Order the acoustic panels' }, hours: 1, due: -2, who: 'onni', milestone: 2 },
      { title: { fi: 'Paneelien asennus', en: 'Install the panels' }, hours: 8, due: 16, who: 'onni', milestone: 2 },
      { title: { fi: 'Loppusiivous ja tarkastus', en: 'Final cleaning and inspection' }, hours: 5, due: 24, milestone: 2 },
    ],
    costs: [
      [{ fi: 'Maalit ja tasoitteet', en: 'Paint and fillers' }, -8, 486.5],
      [{ fi: 'Vinyylilankku 62 m²', en: 'Vinyl flooring, 62 m²' }, -5, 1519],
      [{ fi: 'Jätemaksu', en: 'Waste fee' }, -9, 140],
    ],
    notes: [
      ['eero', -17, { fi: 'Avain haetaan huoltoyhtiöltä aamuisin. Oven eteen ei saa pysäköidä.', en: 'The key is at the maintenance company in the mornings. No parking in front of the door.' }],
      ['helmi', -2, { fi: 'Ikkunaseinä tarvitsee toisen tasoituskerran.', en: 'The wall with the windows needs a second round of filling.' }],
    ],
    links: [[{ fi: 'Materiaalien hinnasto', en: 'Price list of the materials' }, 'https://example.com/prices']],
  },
  {
    code: 'P-002',
    name: { fi: 'Varaston uusi järjestys', en: 'New layout for the warehouse' },
    description: { fi: 'Hyllyt siirretään niin, että keräilyreitti lyhenee.', en: 'The shelves are moved so that the picking route becomes shorter.' },
    status: 'active',
    owner: 'aino',
    start: -10,
    end: 14,
    members: [
      ['eero', { fi: 'Pohjakuva', en: 'Floor plan' }],
      ['onni', { fi: 'Hyllyjen siirto', en: 'Moving the shelves' }],
    ],
    milestones: [[{ fi: 'Uusi järjestys käytössä', en: 'New layout in use' }, 14]],
    tasks: [
      { title: { fi: 'Mittaa käytävät', en: 'Measure the aisles' }, hours: 2, due: -6, who: 'onni', state: 'done' },
      { title: { fi: 'Piirrä uusi pohjakuva', en: 'Draw the new floor plan' }, hours: 4, due: 1, who: 'eero', state: 'doing', milestone: 0 },
      { title: { fi: 'Siirrä hyllyt', en: 'Move the shelves' }, hours: 24, due: 11, who: 'onni', milestone: 0 },
    ],
  },
  {
    code: 'P-003',
    name: { fi: 'Kevään huoltokierros', en: 'Spring maintenance round' },
    description: { fi: 'Tarkastus ja pienet korjaukset sopimuksen mukaan.', en: 'Inspection and small repairs under the contract.' },
    status: 'planned',
    owner: 'eero',
    customer: { name: { fi: 'Esimerkkikiinteistöt Oy', en: 'Example Properties Ltd' }, contact: 'Leo Testinen', email: 'huolto@example.com' },
    start: 30,
    end: 44,
    rate: 52,
    budget: 1800,
    members: [['helmi', { fi: 'Tarkastukset', en: 'Inspections' }]],
    tasks: [
      { title: { fi: 'Sovi ajat', en: 'Agree on the dates' }, hours: 1, due: 12, who: 'eero' },
      { title: { fi: 'Tarkastuskierros', en: 'Inspection round' }, hours: 8, due: 35, who: 'helmi' },
      { title: { fi: 'Korjaukset', en: 'Repairs' }, hours: 14, due: 43 },
    ],
  },
  {
    code: 'P-004',
    name: { fi: 'Asiakaspalvelun ohjeet', en: 'Customer service guide' },
    description: { fi: 'Yhteiset vastaukset yleisimpiin kysymyksiin.', en: 'Shared answers to the most common questions.' },
    status: 'on_hold',
    owner: 'aino',
    start: -40,
    end: 60,
    members: [['sofia', { fi: 'Kirjoittaminen', en: 'Writing' }]],
    tasks: [
      { title: { fi: 'Kerää kysymykset', en: 'Collect the questions' }, hours: 5, who: 'sofia', state: 'done', due: -25 },
      { title: { fi: 'Kirjoita vastaukset', en: 'Write the answers' }, hours: 12, who: 'sofia' },
    ],
  },
  {
    code: 'P-005',
    name: { fi: 'Verkkosivujen uudistus', en: 'Website renewal' },
    description: { fi: 'Uudet palvelusivut ja yhteydenottolomake.', en: 'New service pages and a contact form.' },
    status: 'completed',
    owner: 'aino',
    start: -90,
    end: -30,
    members: [['sofia', { fi: 'Sisältö', en: 'Content' }]],
    milestones: [[{ fi: 'Julkaisu', en: 'Launch' }, -31, true]],
    tasks: [
      { title: { fi: 'Kirjoita palvelusivut', en: 'Write the service pages' }, hours: 15, due: -45, who: 'sofia', state: 'done' },
      { title: { fi: 'Tarkista lomake', en: 'Check the form' }, hours: 2, due: -33, who: 'sofia', state: 'done' },
    ],
  },
];

/** Adds a fictitious company, but only to a database without accounts and projects. Tells whether it did. */
export async function addSampleData(db: Db, now: Date, timeZone: string, locale: 'fi' | 'en'): Promise<boolean> {
  const hash = await hashPassword(SAMPLE_PASSWORD);
  const today = todayIn(timeZone, now);
  const day = (days: number) => addDays(today, days);
  /** At nine in the morning of a day, or now for a time that has not been yet. */
  const at = (days: number) => new Date(Math.min(startOfDay(day(days), timeZone).getTime() + 9 * 3_600_000, now.getTime()));

  return db.transaction(async (tx) => {
    await tx.query('LOCK TABLE users, projects IN EXCLUSIVE MODE');
    const { rows } = await tx.query('SELECT 1 FROM users UNION ALL SELECT 1 FROM projects LIMIT 1');
    if (rows.length > 0) return false;

    const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;
    await saveSettings(tx, { organizationName: locale === 'fi' ? 'Esimerkkiasennus Oy' : 'Example Installations Ltd' });
    const users = {} as Record<Person, number>;
    for (const [key, { name, role }] of Object.entries(PEOPLE) as [Person, { name: string; role: Role }][]) {
      users[key] = await insert('INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)', [`${key}@example.com`, name, hash, role, locale, at(-100)]);
    }

    /** What the log would have if people had done all this. In the order of time in the end. */
    const log: { at: Date; entry: AuditEntry }[] = [];
    for (const p of PROJECTS) {
      const owner = users[p.owner];
      const made = at(Math.min(p.start, 0) - 4);
      const c = p.customer;
      const projectId = await insert(
        `INSERT INTO projects (code, name, description, status, owner_id, start_date, end_date, billable, hourly_rate, budget, customer_name, customer_business_id,
                               customer_contact, customer_email, customer_phone, customer_address, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)`,
        [
          p.code.replace('P-', `P-${today.slice(0, 4)}-`),
          p.name[locale],
          p.description[locale],
          p.status,
          owner,
          day(p.start),
          day(p.end),
          c !== undefined,
          p.rate ?? null,
          p.budget ?? null,
          c?.name[locale] ?? null,
          c?.businessId ?? '',
          c?.contact ?? '',
          c?.email ?? '',
          c?.phone ?? '',
          c?.address ?? '',
          made,
        ],
      );
      const did = (when: Date, actorId: number, action: string, entity: AuditEntry['entity'], entityId: number, more: Partial<AuditEntry> = {}) =>
        log.push({ at: when, entry: { actorId, action, entity, entityId, projectId, ...more } });
      did(made, owner, 'project.create', 'project', projectId);

      const members = {} as Partial<Record<Person, number>>;
      for (const [key, responsibility] of p.members) {
        members[key] = await insert('INSERT INTO members (project_id, user_id, name, email, responsibility, added_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
          projectId,
          users[key],
          PEOPLE[key].name,
          `${key}@example.com`,
          responsibility[locale],
          owner,
          made,
        ]);
        did(made, owner, 'member.add', 'member', members[key]);
      }
      for (const [name, responsibility] of p.others ?? []) {
        await insert('INSERT INTO members (project_id, name, responsibility, added_by, created_at) VALUES ($1, $2, $3, $4, $5)', [projectId, name, responsibility[locale], owner, made]);
      }
      const milestones: number[] = [];
      for (const [name, due, done] of p.milestones ?? []) {
        const id = await insert('INSERT INTO milestones (project_id, name, due_date, done_at, done_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)', [
          projectId,
          name[locale],
          day(due),
          done ? at(due) : null,
          done ? owner : null,
          made,
        ]);
        milestones.push(id);
        if (done) did(at(due), owner, 'milestone.done', 'milestone', id, { fields: ['done'] });
      }
      let position = 0;
      const addTask = async (t: Task, parentId: number | null): Promise<void> => {
        const who = t.who && users[t.who];
        const done = t.state === 'done' ? at(t.due!) : null;
        const id = await insert(
          `INSERT INTO tasks (project_id, parent_id, milestone_id, assignee_id, position, title, description, status, due_date, estimated_hours, assigned_at, assigned_by,
                              done_at, done_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)`,
          [
            projectId,
            parentId,
            t.milestone === undefined ? null : milestones[t.milestone],
            t.who === undefined ? null : members[t.who],
            ++position,
            t.title[locale],
            t.description?.[locale] ?? '',
            t.state ?? 'todo',
            t.due === undefined ? null : day(t.due),
            t.hours ?? null,
            who ? made : null,
            who ? owner : null,
            done,
            done ? who : null,
            made,
          ],
        );
        did(made, owner, 'task.create', 'task', id);
        if (t.state) did(done ?? at(Math.min(t.due ?? 0, 0) - 1), who!, 'task.update', 'task', id, { fields: ['status'], detail: t.state });
        for (const sub of t.subtasks ?? []) await addTask(sub, id);
      };
      for (const t of p.tasks) {
        // The owner has no membership, but can have tasks: then they are a member too.
        if (t.who && members[t.who] === undefined) {
          members[t.who] = await insert('INSERT INTO members (project_id, user_id, name, email, created_at) VALUES ($1, $2, $3, $4, $5)', [projectId, users[t.who], PEOPLE[t.who].name, `${t.who}@example.com`, made]);
        }
        await addTask(t, null);
      }
      for (const [description, date, amount] of p.costs ?? []) {
        did(at(date), owner, 'cost.add', 'cost', await insert('INSERT INTO costs (project_id, date, description, amount, created_at) VALUES ($1, $2, $3, $4, $5)', [projectId, day(date), description[locale], amount, at(date)]));
      }
      for (const [author, date, text] of p.notes ?? []) {
        did(at(date), users[author], 'note.add', 'note', await insert('INSERT INTO notes (project_id, author_id, text, created_at) VALUES ($1, $2, $3, $4)', [projectId, users[author], text[locale], at(date)]));
      }
      for (const [title, url] of p.links ?? []) await insert('INSERT INTO links (project_id, title, url, created_at) VALUES ($1, $2, $3, $4)', [projectId, title[locale], url, made]);
    }
    for (const l of log.sort((a, b) => a.at.getTime() - b.at.getTime())) await audit(tx, l.at, l.entry);
    return true;
  });
}
