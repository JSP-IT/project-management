-- Accounts, projects with their members, tasks, milestones, notes, links and costs, and the audit log.
--
-- Working hours are never stored here: Timesheet owns them, and only their sums are asked for when a page is opened.

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text        NOT NULL CHECK (email = lower(email)),
  name          text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- An account that came with single sign-on has no password.
  password_hash text,
  role          text        NOT NULL CHECK (role IN ('employee', 'manager', 'admin')),
  locale        text        NOT NULL DEFAULT 'fi' CHECK (locale IN ('fi', 'en')),
  disabled      boolean     NOT NULL DEFAULT false,
  oidc_subject  text,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  CONSTRAINT users_email_unique UNIQUE (email),
  CONSTRAINT users_subject_unique UNIQUE (oidc_subject)
);

CREATE TABLE sessions (
  token_hash   text PRIMARY KEY,
  user_id      bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL,
  -- The person's tokens from the provider, encrypted with a key that only the session cookie gives.
  provider     text,
  -- The id of the provider's session, so that signing out there ends this session too.
  sid          text
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_sid ON sessions (sid);

CREATE TABLE settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE projects (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             text          NOT NULL CHECK (length(code) BETWEEN 1 AND 30),
  name             text          NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description      text          NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  status           text          NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'on_hold', 'completed')),
  owner_id         bigint        REFERENCES users (id) ON DELETE SET NULL,
  start_date       date,
  end_date         date,
  -- Null: the sum of the estimates of the tasks.
  planned_hours    numeric(8, 2) CHECK (planned_hours BETWEEN 0 AND 100000),
  billable         boolean       NOT NULL DEFAULT false,
  hourly_rate      numeric(10, 2) CHECK (hourly_rate >= 0),
  budget           numeric(14, 2) CHECK (budget >= 0),
  currency         text          NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  -- The customer as it was when chosen, and where it came from. No name: internal work. No app: typed here.
  customer_name    text          CHECK (length(customer_name) BETWEEN 1 AND 200),
  customer_business_id text      NOT NULL DEFAULT '' CHECK (length(customer_business_id) <= 50),
  customer_contact text          NOT NULL DEFAULT '' CHECK (length(customer_contact) <= 150),
  customer_email   text          NOT NULL DEFAULT '' CHECK (length(customer_email) <= 255),
  customer_phone   text          NOT NULL DEFAULT '' CHECK (length(customer_phone) <= 50),
  customer_address text          NOT NULL DEFAULT '' CHECK (length(customer_address) <= 500),
  customer_app     text,
  customer_ref     text,
  customer_url     text          NOT NULL DEFAULT '',
  -- The record of another app that the project was made from, such as an accepted quotation.
  source_app       text,
  source_ref       text,
  source_title     text,
  source_url       text,
  archived_at      timestamptz,
  demo             boolean       NOT NULL DEFAULT false,
  -- Counts up on every change, so that two people do not overwrite each other's edits.
  version          integer       NOT NULL DEFAULT 1,
  created_at       timestamptz   NOT NULL,
  updated_at       timestamptz   NOT NULL,
  CONSTRAINT projects_dates CHECK (end_date >= start_date),
  CONSTRAINT projects_customer CHECK (customer_name IS NOT NULL OR customer_app IS NULL),
  CONSTRAINT projects_customer_ref CHECK ((customer_app IS NULL) = (customer_ref IS NULL)),
  CONSTRAINT projects_source CHECK (num_nulls(source_app, source_ref, source_title, source_url) IN (0, 4))
);
CREATE UNIQUE INDEX projects_code_unique ON projects (lower(code));
CREATE INDEX projects_owner ON projects (owner_id);
CREATE INDEX projects_source_ref ON projects (source_app, source_ref);

-- People of a project. A member does not need an account: one who has it sees the project.
CREATE TABLE members (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id     bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  user_id        bigint      REFERENCES users (id) ON DELETE SET NULL,
  name           text        NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  email          text        NOT NULL DEFAULT '' CHECK (length(email) <= 254 AND email = lower(email)),
  responsibility text        NOT NULL DEFAULT '' CHECK (length(responsibility) <= 120),
  -- The person in Staff Manager, when chosen from there.
  person_app     text,
  person_ref     text,
  person_url     text        NOT NULL DEFAULT '',
  added_by       bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL,
  CONSTRAINT members_user_unique UNIQUE (project_id, user_id),
  CONSTRAINT members_same_project UNIQUE (project_id, id),
  CONSTRAINT members_person CHECK ((person_app IS NULL) = (person_ref IS NULL))
);
CREATE UNIQUE INDEX members_email_unique ON members (project_id, email) WHERE email <> '';
CREATE INDEX members_user ON members (user_id);

CREATE TABLE milestones (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name       text        NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  due_date   date        NOT NULL,
  done_at    timestamptz,
  done_by    bigint      REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT milestones_same_project UNIQUE (project_id, id)
);

-- Tasks, and their subtasks on one level. The keys with the project keep everything of a task in the same project.
CREATE TABLE tasks (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      bigint        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  parent_id       bigint,
  milestone_id    bigint,
  assignee_id     bigint,
  position        integer       NOT NULL,
  title           text          NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description     text          NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  status          text          NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  due_date        date,
  estimated_hours numeric(8, 2) CHECK (estimated_hours BETWEEN 0 AND 100000),
  -- When and by whom the task was given to its assignee, for the notification.
  assigned_at     timestamptz,
  assigned_by     bigint        REFERENCES users (id) ON DELETE SET NULL,
  done_at         timestamptz,
  done_by         bigint        REFERENCES users (id) ON DELETE SET NULL,
  version         integer       NOT NULL DEFAULT 1,
  created_at      timestamptz   NOT NULL,
  updated_at      timestamptz   NOT NULL,
  CONSTRAINT tasks_same_project UNIQUE (project_id, id),
  CONSTRAINT tasks_parent_fk FOREIGN KEY (project_id, parent_id) REFERENCES tasks (project_id, id) ON DELETE CASCADE,
  CONSTRAINT tasks_milestone_fk FOREIGN KEY (project_id, milestone_id) REFERENCES milestones (project_id, id) ON DELETE SET NULL (milestone_id),
  CONSTRAINT tasks_assignee_fk FOREIGN KEY (project_id, assignee_id) REFERENCES members (project_id, id) ON DELETE SET NULL (assignee_id),
  CONSTRAINT tasks_not_own_parent CHECK (parent_id <> id),
  CONSTRAINT tasks_done CHECK ((status = 'done') = (done_at IS NOT NULL))
);
CREATE INDEX tasks_project ON tasks (project_id, position);
CREATE INDEX tasks_assignee ON tasks (assignee_id);
CREATE INDEX tasks_due ON tasks (due_date) WHERE status <> 'done';
CREATE INDEX milestones_due ON milestones (due_date) WHERE done_at IS NULL;

-- Tasks that were sent to another app, such as Business Checklists.
CREATE TABLE sent_tasks (
  task_id      bigint      NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  app          text        NOT NULL,
  remote_id    text        NOT NULL,
  url          text        NOT NULL DEFAULT '',
  status       text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  sent_by      bigint      REFERENCES users (id) ON DELETE SET NULL,
  sent_at      timestamptz NOT NULL,
  checked_at   timestamptz,
  -- A task that is done there finishes the one here once. Someone may open it again.
  done_applied boolean     NOT NULL DEFAULT false,
  PRIMARY KEY (task_id, app)
);

CREATE TABLE notes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  author_id  bigint      REFERENCES users (id) ON DELETE SET NULL,
  text       text        NOT NULL CHECK (length(text) BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL
);
CREATE INDEX notes_project ON notes (project_id);

CREATE TABLE links (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  title      text        NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  url        text        NOT NULL CHECK (url ~* '^https?://' AND length(url) <= 500),
  created_at timestamptz NOT NULL
);
CREATE INDEX links_project ON links (project_id);

CREATE TABLE costs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  bigint         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  date        date           NOT NULL,
  description text           NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  -- Without VAT, in the currency of the project. Negative for a refund.
  amount      numeric(14, 2) NOT NULL CHECK (amount <> 0),
  created_at  timestamptz    NOT NULL
);
CREATE INDEX costs_project ON costs (project_id);

-- Projects that other apps have asked for, so that the same request again gives the same project.
CREATE TABLE draft_requests (
  user_id     bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key         text        NOT NULL,
  fingerprint text        NOT NULL,
  project_id  bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Who did what and when. The log names the changed fields but never their values, except a role or a status. The ids
-- have no foreign keys: the log outlives the records, and a deleted person's name does not stay in it.
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         timestamptz NOT NULL,
  actor_id   bigint,
  action     text        NOT NULL,
  entity     text        NOT NULL,
  entity_id  bigint,
  project_id bigint,
  fields     text[]      NOT NULL DEFAULT '{}',
  detail     text        NOT NULL DEFAULT ''
);
CREATE INDEX audit_log_project ON audit_log (project_id, id);

CREATE FUNCTION refuse_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the audit log cannot be changed';
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_audit_change();

-- Everything with a date that still waits for someone, in the projects that are going on. The pages, the numbers on the
-- dashboard of Business Suite and its calendars all read this one view, so that they cannot tell different things.
-- `person_id` is the account that it waits for: the assignee of a task, and the owner of the project for the rest.
CREATE VIEW open_items AS
  SELECT 'task' AS kind, t.id, t.project_id, t.title, t.due_date, m.user_id AS person_id
    FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN members m ON m.id = t.assignee_id
   WHERE t.status <> 'done' AND t.due_date IS NOT NULL AND p.archived_at IS NULL AND p.status IN ('planned', 'active')
  UNION ALL
  SELECT 'milestone', s.id, s.project_id, s.name, s.due_date, p.owner_id
    FROM milestones s JOIN projects p ON p.id = s.project_id
   WHERE s.done_at IS NULL AND p.archived_at IS NULL AND p.status IN ('planned', 'active')
  UNION ALL
  SELECT 'project_end', p.id, p.id, p.name, p.end_date, p.owner_id
    FROM projects p
   WHERE p.end_date IS NOT NULL AND p.archived_at IS NULL AND p.status IN ('planned', 'active');
