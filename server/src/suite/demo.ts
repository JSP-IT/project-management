// Example data that the suite's administrator adds and removes: projects of the suite's example company, with the same people
// and customer as in the other apps. Only the projects are marked, because everything else belongs to one and goes with it.
import { addDays, startOfDay } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import type { Lang } from '../auth/sso-messages.ts';

/** Serialises adding, removing and importing. */
const DEMO_LOCK = 4_215_084;
export const lockDemo = (tx: Queryable) => tx.query('SELECT pg_advisory_xact_lock($1)', [DEMO_LOCK]);

type Text = Record<Lang, string>;
/** The person who adds the data, so that they have something of their own to see. */
const ME = 'me';

interface Task {
  title: Text;
  hours?: number;
  /** Days from today. */
  due?: number;
  who?: string;
  state?: 'doing' | 'done';
  milestone?: number;
  subtasks?: Task[];
}
interface Project {
  name: Text;
  description: Text;
  status: 'planned' | 'active' | 'completed';
  customer: boolean;
  start: number;
  end: number;
  rate?: number;
  budget?: number;
  members: [name: string, responsibility: Text][];
  milestones: [name: Text, day: number, done: boolean][];
  tasks: Task[];
  costs?: [description: Text, day: number, amount: number][];
  note?: Text;
}

const PROJECTS: Project[] = [
  {
    name: { fi: 'Kerhohuoneen remontti', en: 'Club room renovation' },
    description: {
      fi: 'Taloyhtiön kerhohuoneen maalaus, uusi lattia ja akustiikkapaneelit. Tilaa käytetään iltaisin, joten työt tehdään arkisin klo 8–16.',
      en: 'Painting, a new floor and acoustic panels for the club room of the housing company. The room is used in the evenings, so the work is done on weekdays from 8 to 16.',
    },
    status: 'active',
    customer: true,
    start: -21,
    end: 24,
    rate: 58,
    budget: 7460,
    members: [
      ['Mikko Rantanen', { fi: 'Työnjohto', en: 'Site lead' }],
      ['Oskari Heikkinen', { fi: 'Asennus', en: 'Installation' }],
      ['Kerttu Laakso', { fi: 'Avustavat työt', en: 'Assistant' }],
    ],
    milestones: [
      [{ fi: 'Purku valmis', en: 'Demolition done' }, -9, true],
      [{ fi: 'Seinät ja lattia valmiit', en: 'Walls and floor done' }, 9, false],
      [{ fi: 'Luovutus taloyhtiölle', en: 'Handover to the housing company' }, 23, false],
    ],
    tasks: [
      { title: { fi: 'Vanhan lattian purku', en: 'Remove the old floor' }, hours: 12, due: -10, who: 'Oskari Heikkinen', state: 'done', milestone: 0 },
      { title: { fi: 'Jätteiden vienti', en: 'Take away the waste' }, hours: 3, due: -9, who: 'Kerttu Laakso', state: 'done', milestone: 0 },
      {
        title: { fi: 'Seinien maalaus', en: 'Paint the walls' },
        due: 3,
        who: 'Oskari Heikkinen',
        state: 'doing',
        milestone: 1,
        subtasks: [
          { title: { fi: 'Tasoitus ja hionta', en: 'Filling and sanding' }, hours: 10, due: -3, who: 'Oskari Heikkinen', state: 'done' },
          { title: { fi: 'Pohjamaali', en: 'Primer' }, hours: 6, due: 0, who: 'Oskari Heikkinen', state: 'doing' },
          { title: { fi: 'Pintamaali kahteen kertaan', en: 'Two coats of paint' }, hours: 8, due: 3, who: 'Kerttu Laakso' },
        ],
      },
      { title: { fi: 'Vinyylilankun asennus', en: 'Install the vinyl floor' }, hours: 18, due: 8, who: 'Mikko Rantanen', milestone: 1 },
      { title: { fi: 'Tilaa akustiikkapaneelit', en: 'Order the acoustic panels' }, hours: 1, due: -2, who: ME, milestone: 2 },
      { title: { fi: 'Paneelien asennus', en: 'Install the panels' }, hours: 8, due: 16, who: 'Oskari Heikkinen', milestone: 2 },
      { title: { fi: 'Loppusiivous ja tarkastus', en: 'Final cleaning and inspection' }, hours: 5, due: 22, who: 'Mikko Rantanen', milestone: 2 },
    ],
    costs: [
      [{ fi: 'Maalit ja tasoitteet', en: 'Paint and fillers' }, -8, 486.5],
      [{ fi: 'Vinyylilankku 62 m²', en: 'Vinyl flooring, 62 m²' }, -5, 1519],
      [{ fi: 'Jätemaksu', en: 'Waste fee' }, -9, 140],
    ],
    note: {
      fi: 'Isännöitsijä pyysi, että pihalla ei pysäköidä oven eteen. Avain haetaan huoltoyhtiöltä aamuisin.',
      en: 'The property manager asked us not to park in front of the door. The key is at the maintenance company in the mornings.',
    },
  },
  {
    name: { fi: 'Varaston uusi järjestys', en: 'New layout for the warehouse' },
    description: { fi: 'Hyllyt siirretään niin, että keräilyreitti lyhenee.', en: 'The shelves are moved so that the picking route becomes shorter.' },
    status: 'active',
    customer: false,
    start: -10,
    end: 14,
    members: [
      ['Sanna Koivisto', { fi: 'Varaston suunnitelma', en: 'Warehouse plan' }],
      ['Pekka Heinonen', { fi: 'Hyllyjen siirto', en: 'Moving the shelves' }],
    ],
    milestones: [[{ fi: 'Uusi järjestys käytössä', en: 'New layout in use' }, 14, false]],
    tasks: [
      { title: { fi: 'Mittaa käytävät', en: 'Measure the aisles' }, hours: 2, due: -6, who: 'Pekka Heinonen', state: 'done' },
      { title: { fi: 'Piirrä uusi pohjakuva', en: 'Draw the new floor plan' }, hours: 4, due: -1, who: 'Sanna Koivisto', state: 'doing' },
      { title: { fi: 'Hyväksy pohjakuva', en: 'Approve the floor plan' }, hours: 1, due: 0, who: ME },
      { title: { fi: 'Siirrä hyllyt', en: 'Move the shelves' }, hours: 24, due: 11, who: 'Pekka Heinonen' },
    ],
  },
  {
    name: { fi: 'Kevään huoltokierros', en: 'Spring maintenance round' },
    description: { fi: 'Huoltosopimuksen mukainen tarkastus ja pienet korjaukset.', en: 'Inspection and small repairs under the maintenance contract.' },
    status: 'planned',
    customer: true,
    start: 30,
    end: 44,
    rate: 52,
    budget: 1800,
    members: [['Mikko Rantanen', { fi: 'Työnjohto', en: 'Site lead' }]],
    milestones: [],
    tasks: [
      { title: { fi: 'Sovi ajat taloyhtiön kanssa', en: 'Agree on the dates with the housing company' }, hours: 1, due: 12, who: 'Mikko Rantanen' },
      { title: { fi: 'Tarkastuskierros', en: 'Inspection round' }, hours: 8, due: 35, who: 'Mikko Rantanen' },
      { title: { fi: 'Korjaukset', en: 'Repairs' }, hours: 14, due: 43 },
    ],
  },
  {
    name: { fi: 'Verkkosivujen uudistus', en: 'Website renewal' },
    description: { fi: 'Uudet palvelusivut ja yhteydenottolomake.', en: 'New service pages and a contact form.' },
    status: 'completed',
    customer: false,
    start: -90,
    end: -30,
    members: [['Juha Nieminen', { fi: 'Sisältö', en: 'Content' }]],
    milestones: [[{ fi: 'Julkaisu', en: 'Launch' }, -31, true]],
    tasks: [
      { title: { fi: 'Kirjoita palvelusivut', en: 'Write the service pages' }, hours: 15, due: -45, who: 'Juha Nieminen', state: 'done' },
      { title: { fi: 'Tarkista lomake', en: 'Check the form' }, hours: 2, due: -33, who: 'Juha Nieminen', state: 'done' },
    ],
  },
];
const CUSTOMER = {
  name: { fi: 'Asunto Oy Koivurinne', en: 'Koivurinne Housing Company' },
  contact: 'Anna Laine',
  email: 'anna.laine@demo.invalid',
  address: 'Koivurinteentie 4\n02100 Espoo',
};
/** Never one that the application gives, and easy to tell from the organisation's own. */
const CODE: Text = { fi: 'ESIM', en: 'DEMO' };

/** "laura.hamalainen@demo.invalid": nobody's address, the same as the person's in the other apps. */
const address = (name: string) => `${name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll(' ', '.')}@demo.invalid`;

export interface DemoState {
  present: boolean;
  items: number;
}

export async function demoState(db: Queryable): Promise<DemoState> {
  const { rows } = await db.query<{ items: number }>(
    `WITH demo AS (SELECT id FROM projects WHERE demo)
     SELECT ${['members', 'milestones', 'tasks', 'notes', 'links', 'costs'].map((table) => `(SELECT count(*) FROM ${table} WHERE project_id IN (SELECT id FROM demo))`).join(' + ')}
            + (SELECT count(*) FROM demo) AS items`,
  );
  return { present: rows[0]!.items > 0, items: rows[0]!.items };
}

/** Removes the marked projects with everything in them. */
export async function removeDemo(tx: Queryable): Promise<void> {
  await tx.query('DELETE FROM projects WHERE demo');
}

/** Adds the set in the place of an earlier one, with days counted from `today`. The first project goes to a real manager, if there is one. */
export async function addDemo(tx: Queryable, me: number, lang: Lang, today: string, now: Date, timeZone: string): Promise<void> {
  await removeDemo(tx);
  const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;
  const day = (days: number) => addDays(today, days);
  /** At ten in the morning of a day, or now for a time that has not been yet. */
  const at = (days: number) => new Date(Math.min(startOfDay(day(days), timeZone).getTime() + 10 * 3_600_000, now.getTime()));

  const { rows: managers } = await tx.query<{ id: number }>("SELECT id FROM users WHERE role = 'manager' AND NOT disabled ORDER BY id LIMIT 1");
  const { rows: taken } = await tx.query<{ code: string }>('SELECT lower(code) AS code FROM projects');
  const codes = new Set(taken.map((p) => p.code));
  let number = 0;
  const nextCode = () => {
    let code: string;
    do code = `${CODE[lang]}-${String(++number).padStart(3, '0')}`;
    while (codes.has(code.toLowerCase()));
    return code;
  };

  for (const [index, p] of PROJECTS.entries()) {
    const customer = p.customer ? CUSTOMER : null;
    const projectId = await insert(
      `INSERT INTO projects (code, name, description, status, owner_id, start_date, end_date, billable, hourly_rate, budget, customer_name, customer_contact,
                             customer_email, customer_address, demo, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, true, $15, $15)`,
      [
        nextCode(),
        p.name[lang],
        p.description[lang],
        p.status,
        index === 0 ? (managers[0]?.id ?? me) : me,
        day(p.start),
        day(p.end),
        customer !== null,
        p.rate ?? null,
        p.budget ?? null,
        customer?.name[lang] ?? null,
        customer?.contact ?? '',
        customer?.email ?? '',
        customer?.address ?? '',
        at(p.start - 3),
      ],
    );
    const members = new Map<string, number>();
    const addMember = async (name: string, responsibility: string) =>
      insert('INSERT INTO members (project_id, name, email, responsibility, created_at) VALUES ($1, $2, $3, $4, $5)', [projectId, name, address(name), responsibility, at(p.start - 3)]);
    for (const [name, responsibility] of p.members) members.set(name, await addMember(name, responsibility[lang]));
    if (p.tasks.some((t) => t.who === ME)) {
      members.set(ME, await insert('INSERT INTO members (project_id, user_id, name, email, created_at) SELECT $1, id, name, email, $3 FROM users WHERE id = $2', [projectId, me, at(p.start - 3)]));
    }
    const milestones: number[] = [];
    for (const [name, due, done] of p.milestones) {
      milestones.push(await insert('INSERT INTO milestones (project_id, name, due_date, done_at, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)', [projectId, name[lang], day(due), done ? at(due) : null, at(p.start - 3)]));
    }
    let position = 0;
    const addTask = async (t: Task, parentId: number | null): Promise<void> => {
      const id = await insert(
        `INSERT INTO tasks (project_id, parent_id, milestone_id, assignee_id, position, title, status, due_date, estimated_hours, assigned_at, done_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
        [
          projectId,
          parentId,
          t.milestone === undefined ? null : milestones[t.milestone],
          t.who === undefined ? null : members.get(t.who),
          ++position,
          t.title[lang],
          t.state ?? 'todo',
          t.due === undefined ? null : day(t.due),
          t.hours ?? null,
          t.who === undefined ? null : at(p.start),
          t.state === 'done' ? at(t.due!) : null,
          at(p.start - 2),
        ],
      );
      for (const sub of t.subtasks ?? []) await addTask(sub, id);
    };
    for (const t of p.tasks) await addTask(t, null);
    for (const [description, date, amount] of p.costs ?? []) {
      await tx.query('INSERT INTO costs (project_id, date, description, amount, created_at) VALUES ($1, $2, $3, $4, $5)', [projectId, day(date), description[lang], amount, at(date)]);
    }
    if (p.note) await tx.query('INSERT INTO notes (project_id, author_id, text, created_at) VALUES ($1, $2, $3, $4)', [projectId, me, p.note[lang], at(p.start + 1)]);
  }
}
