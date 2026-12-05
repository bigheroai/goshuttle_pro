import { getRequestAuth, json } from '@/server/auth';
import { backupCatalog, logBackupEvent, restoreChunk } from '@/server/backup';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 500;

async function requireSuperAdmin(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return { error: json({ error: 'Not authenticated' }, 401) };
  if (!auth.isSuperAdmin) return { error: json({ error: 'Only a Super Admin can restore database backups' }, 403) };
  return { auth };
}

/** Super Admin only: the order tables must be restored in. */
export async function GET(request) {
  const { error } = await requireSuperAdmin(request);
  if (error) return error;
  const { order } = await backupCatalog();
  return json({ order });
}

/**
 * Super Admin only: restores one chunk of a backup.
 * Body: { table, rows, pass: 'rows' | 'links' }  or  { event: 'start' | 'finish', summary? }
 */
export async function POST(request) {
  const { auth, error } = await requireSuperAdmin(request);
  if (error) return error;
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: 'Invalid request body' }, 400);

  if (body.event === 'start' || body.event === 'finish') {
    await logBackupEvent(
      auth,
      body.event === 'start' ? 'Started restoring a database backup' : 'Finished restoring a database backup',
      { file: String(body.file || '').slice(0, 200), backup_created_at: body.backup_created_at || null, summary: body.summary || null },
    );
    return json({ ok: true });
  }

  const table = String(body.table || '');
  const pass = body.pass === 'links' ? 'links' : 'rows';
  if (!Array.isArray(body.rows)) return json({ error: 'rows must be an array' }, 400);
  if (body.rows.length > MAX_ROWS_PER_CHUNK) return json({ error: `Send at most ${MAX_ROWS_PER_CHUNK} rows at a time` }, 400);

  const catalog = await backupCatalog();
  if (!catalog.tables[table]) return json({ table, pass, skipped: body.rows.length, missingTable: true });
  try {
    const result = await restoreChunk(catalog, table, body.rows, pass);
    return json({ table, pass, ...result });
  } catch (err) {
    return json({ error: err?.message || 'Restore failed' }, 500);
  }
}
