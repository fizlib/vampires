-- Vampyrų laivas: a separate place for game logs in the protus Supabase database.
-- Run once in the Supabase SQL editor, after replacing CHANGE-ME with a long random password.
--
-- The login vampires_app owns only the schema "vampires". It is given no rights on any protus
-- table, and the schema is not exposed through the Supabase API (only "public" is).
-- The game server creates its tables in that schema on start.

create role vampires_app with login password 'CHANGE-ME' connection limit 5;
grant vampires_app to postgres; -- so the dashboard user can look at and manage what it owns
create schema if not exists vampires authorization vampires_app;
alter role vampires_app set search_path = vampires;
alter role vampires_app set statement_timeout = '15s';
alter role vampires_app set idle_in_transaction_session_timeout = '30s';

-- Check: should list no protus tables.
select n.nspname as schema, c.relname as table_it_can_touch
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'v', 'm')
  and n.nspname not in ('pg_catalog', 'information_schema', 'vampires')
  and has_table_privilege('vampires_app', c.oid, 'select, insert, update, delete');
