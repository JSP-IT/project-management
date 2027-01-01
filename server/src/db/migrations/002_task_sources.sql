-- The record of another app that a task was made from, such as a corrective action of Security Audit Toolkit
-- (docs/corrective-actions.md). One record is a task only once. The title and the address are those of the page that
-- tells more about it, and there is not always an address.
ALTER TABLE tasks
  ADD COLUMN source_app   text,
  ADD COLUMN source_ref   text,
  ADD COLUMN source_title text CHECK (length(source_title) BETWEEN 1 AND 330),
  ADD COLUMN source_url   text CHECK (source_url ~* '^https?://' AND length(source_url) <= 500),
  ADD CONSTRAINT tasks_source CHECK (num_nulls(source_app, source_ref, source_title) IN (0, 3) AND (source_url IS NULL OR source_app IS NOT NULL)),
  ADD CONSTRAINT tasks_source_unique UNIQUE (source_app, source_ref);
