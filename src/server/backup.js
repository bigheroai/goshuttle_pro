import 'server-only';
import { db } from './db';

export const BACKUP_FORMAT = 'goshuttle-db-backup';
export const BACKUP_VERSION = 1;
const EXPORT_BATCH = 1000;
const SAFE_NAME = /^[a-z_][a-z0-9_]*$/i;

const q = (name) => `"${String(name).replaceAll('"', '""')}"`;

/**
 * Public tables with their columns, foreign keys and load order. Tables are
 * ordered so that required (NOT NULL) foreign keys point at tables restored
 * earlier; optional foreign keys are filled in a second pass ("links") so
 * circular references never block a restore.
 */
export async function backupCatalog() {
  const { pool } = db();
  const [cols, fks] = await Promise.all([
    pool.query(`
      SELECT c.table_name, c.column_name, c.is_nullable = 'YES' AS nullable
      FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
      WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        AND c.is_generated <> 'ALWAYS' AND c.identity_generation IS DISTINCT FROM 'ALWAYS'
      ORDER BY c.table_name, c.ordinal_position`),
    pool.query(`
      SELECT src.relname AS table_name, tgt.relname AS ref_table, a.attname AS column_name
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      JOIN pg_namespace n ON n.oid = src.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
      WHERE con.contype = 'f'`),
  ]);

  const tables = {};
  for (const c of cols.rows) {
    if (!SAFE_NAME.test(c.table_name) || !SAFE_NAME.test(c.column_name)) continue;
    tables[c.table_name] ??= { name: c.table_name, columns: [], nullable: {}, links: new Set(), requires: new Set() };
    tables[c.table_name].columns.push(c.column_name);
    tables[c.table_name].nullable[c.column_name] = c.nullable;
  }
  for (const fk of fks.rows) {
    const t = tables[fk.table_name];
    if (!t || !t.columns.includes(fk.column_name)) continue;
    if (t.nullable[fk.column_name]) t.links.add(fk.column_name);
    else if (fk.ref_table !== fk.table_name) t.requires.add(fk.ref_table);
  }

  const order = [];
  const seen = new Set();
  const visit = (name, stack = new Set()) => {
    if (seen.has(name) || stack.has(name) || !tables[name]) return;
    stack.add(name);
    for (const ref of tables[name].requires) visit(ref, stack);
    seen.add(name);
    order.push(name);
  };
  Object.keys(tables).sort().forEach((name) => visit(name));

  for (const t of Object.values(tables)) t.hasId = t.columns.includes('id');
  return { tables, order };
}

/** Streams a JSON backup of every public table: { format, version, created_at, tables: { name: [rows] } }. */
export function exportStream({ createdBy } = {}) {
  const encoder = new TextEncoder();
  const { pool } = db();
  return new ReadableStream({
    async start(controller) {
      const push = (text) => controller.enqueue(encoder.encode(text));
      try {
        const { order, tables } = await backupCatalog();
        const header = {
          format: BACKUP_FORMAT,
          version: BACKUP_VERSION,
          created_at: new Date().toISOString(),
          created_by: createdBy || null,
          table_order: order,
        };
        push(`${JSON.stringify(header).slice(0, -1)},"tables":{`);
        let firstTable = true;
        for (const name of order) {
          push(`${firstTable ? '' : ','}${JSON.stringify(name)}:[`);
          firstTable = false;
          const orderBy = tables[name].hasId ? 'ORDER BY t."id"' : 'ORDER BY ctid';
          let firstRow = true;
          for (let offset = 0; ; offset += EXPORT_BATCH) {
            const res = await pool.query(
              `SELECT to_jsonb(t) AS r FROM public.${q(name)} t ${orderBy} LIMIT ${EXPORT_BATCH} OFFSET ${offset}`,
            );
            for (const row of res.rows) {
              push(`${firstRow ? '' : ','}${JSON.stringify(row.r)}`);
              firstRow = false;
            }
            if (res.rows.length < EXPORT_BATCH) break;
          }
          push(']');
        }
        push('}}');
        controller.close();
      } catch (error) {
        console.error('Backup export failed:', error);
        controller.error(error);
      }
    },
  });
}

/**
 * Restores one chunk of rows into a table.
 *   pass "rows"  : inserts missing rows and updates existing ones (matched by id),
 *                  leaving optional foreign keys for the links pass.
 *   pass "links" : sets the optional foreign keys once every table is restored.
 * Each row is applied on its own, so one bad row never stops the rest.
 */
export async function restoreChunk(catalog, tableName, rows, pass) {
  const meta = catalog.tables[tableName];
  if (!meta) return { skipped: rows.length, failed: 0, inserted: 0, updated: 0, errors: ['Table does not exist in this database'] };

  const client = await db().pool.connect();
  const result = { inserted: 0, updated: 0, linked: 0, skipped: 0, failed: 0, errors: [] };
  const note = (msg) => {
    if (result.errors.length < 5 && !result.errors.includes(msg)) result.errors.push(msg);
  };
  try {
    await client.query('BEGIN');
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        result.skipped += 1;
        continue;
      }
      const present = meta.columns.filter((c) => Object.prototype.hasOwnProperty.call(row, c));
      await client.query('SAVEPOINT r');
      try {
        if (pass === 'links') {
          const cols = [...meta.links].filter((c) => present.includes(c));
          if (!meta.hasId || cols.length === 0 || row.id == null) {
            await client.query('RELEASE SAVEPOINT r');
            continue;
          }
          const res = await client.query(
            `UPDATE public.${q(tableName)} AS t0 SET ${cols.map((c) => `${q(c)} = s.${q(c)}`).join(', ')}
               FROM jsonb_populate_record(NULL::public.${q(tableName)}, $1::jsonb) AS s
              WHERE t0."id" = s."id"`,
            [JSON.stringify(row)],
          );
          result.linked += res.rowCount;
        } else {
          if (present.length === 0) {
            result.skipped += 1;
            await client.query('RELEASE SAVEPOINT r');
            continue;
          }
          const select = present.map((c) => (meta.links.has(c) ? `NULL AS ${q(c)}` : `s.${q(c)}`)).join(', ');
          let sql = `INSERT INTO public.${q(tableName)} AS t0 (${present.map(q).join(', ')})
                     SELECT ${select} FROM jsonb_populate_record(NULL::public.${q(tableName)}, $1::jsonb) AS s`;
          if (meta.hasId && present.includes('id')) {
            const updates = present.filter((c) => c !== 'id' && !meta.links.has(c));
            sql += updates.length
              ? ` ON CONFLICT ("id") DO UPDATE SET ${updates.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}`
              : ' ON CONFLICT ("id") DO NOTHING';
          }
          sql += ' RETURNING (xmax = 0) AS inserted';
          const res = await client.query(sql, [JSON.stringify(row)]);
          if (res.rows[0]?.inserted) result.inserted += 1;
          else if (res.rowCount) result.updated += 1;
          else result.skipped += 1;
        }
        await client.query('RELEASE SAVEPOINT r');
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT r');
        if (error?.code === '23505') {
          // Same record already exists under a different id (e.g. a setting key or role name).
          result.skipped += 1;
          note(`Kept existing record: ${error.detail || error.message}`);
        } else {
          result.failed += 1;
          note(error.message);
        }
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return result;
}

export async function logBackupEvent(auth, description, metadata = {}) {
  try {
    await db().pool.query(
      `INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_name, actor_role, target_type, target_name, description, metadata)
       VALUES ('other', $1, $2, $3, 'database', 'Database backup', $4, $5::jsonb)`,
      [auth.uid, auth.profile?.full_name || auth.email, auth.role, description, JSON.stringify(metadata)],
    );
  } catch (error) {
    console.warn('Could not write backup audit log:', error?.message || error);
  }
}
