import { Db } from './db';

const NAME = /^[a-z][a-z0-9_]{2,40}$/;
const qi = (s: string) => `"${s.replace(/"/g, '""')}"`;
const ql = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Creates (or updates) the database role the running server uses.
 *
 * The OWNER of the tables is only used to migrate. The running server connects as this role, which can read and write rows
 * but is not the owner: it cannot drop or disable the triggers that make financial and audit records append-only, cannot
 * truncate, cannot create or alter tables, and cannot change who may do what. If the application were ever attacked,
 * the records that protect money and accountability would still hold.
 *
 * Safe to run again: it only (re)sets the password and (re)grants. Tables created by later migrations are covered by default privileges.
 */
export async function ensureRuntimeRole(db: Db, o: { role: string; password: string; owner?: string; schema?: string }) {
  if (!NAME.test(o.role)) throw new Error('role name must be lower-case letters, digits and underscores (3 to 41 characters)');
  if (o.password.length < 16) throw new Error('the runtime role password must be at least 16 characters');
  const schema = o.schema ?? 'public';
  const owner = o.owner ?? (await db.query<{ u: string }>('select current_user as u')).rows[0].u;
  const exists = (await db.query('select 1 from pg_roles where rolname=$1', [o.role])).rowCount > 0;
  await db.exec(`${exists ? 'alter' : 'create'} role ${qi(o.role)} login nosuperuser nocreatedb nocreaterole noinherit nobypassrls password ${ql(o.password)}`);
  const db_ = (await db.query<{ d: string }>('select current_database() as d')).rows[0].d;
  await db.exec(`
    grant connect on database ${qi(db_)} to ${qi(o.role)};
    revoke all on schema ${qi(schema)} from ${qi(o.role)};
    grant usage on schema ${qi(schema)} to ${qi(o.role)};
    revoke all on all tables in schema ${qi(schema)} from ${qi(o.role)};
    revoke all on all sequences in schema ${qi(schema)} from ${qi(o.role)};
    grant select, insert, update, delete on all tables in schema ${qi(schema)} to ${qi(o.role)};
    grant usage, select on all sequences in schema ${qi(schema)} to ${qi(o.role)};
    alter default privileges for role ${qi(owner)} in schema ${qi(schema)} revoke all on tables from ${qi(o.role)};
    alter default privileges for role ${qi(owner)} in schema ${qi(schema)} grant select, insert, update, delete on tables to ${qi(o.role)};
    alter default privileges for role ${qi(owner)} in schema ${qi(schema)} grant usage, select on sequences to ${qi(o.role)};
  `);
  return { role: o.role, created: !exists };
}
