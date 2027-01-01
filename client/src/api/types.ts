export type Locale = 'fi' | 'en';
export type Role = 'employee' | 'manager' | 'admin';
export const ROLES: Role[] = ['employee', 'manager', 'admin'];

export interface User {
  userId: number;
  email: string;
  name: string;
  role: Role;
  locale: Locale;
}

export interface AuthStatus {
  setupRequired: boolean;
  user: User | null;
  organizationName?: string;
  /** Making a new administrator needs the code from the server log. */
  setupCode?: boolean;
  /** Whether people can sign in with a password. */
  localLogin: boolean;
  /** Single sign-on, or null when it is off. */
  sso: { providerName: string | null } | null;
  /** The page goes to single sign-on by itself. */
  ssoAuto?: boolean;
  signedOut?: boolean;
  /** Address of the Business Suite dashboard. */
  suiteUrl: string | null;
  suiteBar?: boolean;
  /** Which other apps of Business Suite the pages can ask about. */
  connections?: Record<'customers' | 'people' | 'hours' | 'invoices' | 'tasks', boolean>;
  /** Whether the person can change a password here. */
  hasPassword?: boolean;
  /** No outbound connections. Only administrators are told. */
  isolated?: boolean;
}

export interface SuiteBarMessage {
  id: number;
  severity: 'info' | 'warning';
  text: string;
  link: string | null;
}

export interface SuiteBarState {
  unread: number;
  unreadText: string;
  complete: boolean;
  panelUrl: string;
  messages: SuiteBarMessage[];
  /** The language the person has chosen in the suite; missing when there is none. */
  language?: Locale;
}

export interface Account {
  id: number;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  hasPassword: boolean;
  singleSignOn: boolean;
}

/** An open account, for choosing an owner or a member. */
export type AccountChoice = Pick<Account, 'id' | 'email' | 'name' | 'role'>;

export interface LogEntry {
  id: number;
  at: string;
  action: string;
  fields: string[];
  detail: string;
  /** Done by the application itself. */
  automatic: boolean;
  actorName: string | null;
  targetName: string | null;
}
export interface AuditItem extends LogEntry {
  entity: string;
  entityId: number | null;
  projectId: number | null;
}
export interface LogPage<T> {
  items: T[];
  next: number | null;
}

export const STATUSES = ['planned', 'active', 'on_hold', 'completed'] as const;
export type Status = (typeof STATUSES)[number];
export const TASK_STATES = ['todo', 'doing', 'done'] as const;
export type TaskState = (typeof TASK_STATES)[number];

export interface ProjectListItem {
  id: number;
  code: string;
  name: string;
  status: Status;
  archived: boolean;
  customerName: string | null;
  ownerName: string | null;
  startDate: string | null;
  endDate: string | null;
  relation: 'admin' | 'owner' | 'member';
  tasks: number;
  tasksDone: number;
  overdue: number;
}

export interface MyTask {
  id: number;
  title: string;
  status: TaskState;
  dueDate: string | null;
  projectId: number;
  projectName: string;
  version: number;
}

export interface Deadline {
  kind: 'task' | 'milestone' | 'project_end';
  id: number;
  title: string;
  dueDate: string;
  projectId: number;
  projectName: string;
  personName: string | null;
  mine: boolean;
}

export interface CustomerDetails {
  name: string;
  businessId: string;
  contactPerson: string;
  email: string;
  phone: string;
  address: string;
}
/** `app` and `id`: the record of another app that the details were copied from. */
export interface Customer extends CustomerDetails {
  app: string | null;
  id: string | null;
  url: string;
}

export interface SentTask {
  app: string;
  url: string;
  status: 'open' | 'done' | 'cancelled';
}
export interface Task {
  id: number;
  parentId: number | null;
  title: string;
  description: string;
  status: TaskState;
  assigneeId: number | null;
  assigneeName: string | null;
  milestoneId: number | null;
  dueDate: string | null;
  estimatedHours: number | null;
  doneAt: string | null;
  version: number;
  sent: SentTask[];
  /** The record of another app that the task was made from, such as the risk of a corrective action. */
  source: { app: string; title: string; url: string | null } | null;
}
export interface Milestone {
  id: number;
  name: string;
  dueDate: string;
  doneAt: string | null;
}
export interface Member {
  id: number;
  userId: number | null;
  name: string;
  email: string;
  responsibility: string;
  personApp: string | null;
  personUrl: string | null;
}
export interface Cost {
  id: number;
  date: string;
  description: string;
  amount: number;
}
export interface Money {
  hourlyRate: number | null;
  budget: number | null;
  currency: string;
  costs: Cost[];
}
export interface Note {
  id: number;
  text: string;
  authorName: string | null;
  createdAt: string;
  canRemove: boolean;
}

export interface Project {
  id: number;
  code: string;
  name: string;
  description: string;
  status: Status;
  archived: boolean;
  ownerId: number | null;
  ownerName: string | null;
  startDate: string | null;
  endDate: string | null;
  plannedHours: number | null;
  billable: boolean;
  customer: Customer | null;
  source: { app: string; id: string; title: string; url: string } | null;
  version: number;
  relation: 'admin' | 'owner' | 'member';
  /** The viewer as a member of the project. */
  memberId: number | null;
  /** Not when the project is archived. */
  canManage: boolean;
  /** Null for those who do not see the money. */
  money: Money | null;
  members: Member[];
  milestones: Milestone[];
  tasks: Task[];
  notes: Note[];
  links: { id: number; title: string; url: string }[];
}

/** A corrective action of a file from Security Audit Toolkit. */
export interface FileAction {
  id: string;
  title: string;
  instructions: string;
  dueOn: string | null;
  severity: 'critical' | 'high' | 'medium' | 'low';
  risk: string;
  url: string | null;
  /** Where it is a task already. The project is null when the person may not open it. */
  imported: { project: { id: number; name: string } | null } | null;
}
export interface ActionFilePreview {
  exportedAt: string;
  actions: FileAction[];
}

/** How a question to another app of Business Suite went. */
export type ConnectionState = 'ok' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';
export interface Source<T> {
  app: string | null;
  name: string;
  state: ConnectionState;
  items: T[];
}
export interface FoundCustomer extends CustomerDetails {
  id: string;
  url: string;
}
/** The record that the customer of a project was copied from, as it is now. Null when it is not there. */
export interface CustomerNow {
  state: ConnectionState | 'not_connected';
  name: string;
  record: FoundCustomer | null;
}
export interface FoundPerson {
  id: string;
  name: string;
  email: string;
  team: string;
  url: string;
}
export interface TaskTarget {
  id: string;
  title: string;
  detail: string;
}
export interface ProjectHours {
  state: ConnectionState;
  name: string;
  scope: 'all' | 'team' | 'own';
  sums: { minutes: number; approvedMinutes: number; billableMinutes: number } | null;
}
export interface ProjectInvoices {
  state: ConnectionState;
  name: string;
  currency: string;
  sums: { count: number; invoiced: number; outstanding: number; drafts: number } | null;
}
