import { getRequestAuth, json } from '@/server/auth';
import { exportStream, logBackupEvent } from '@/server/backup';

export const dynamic = 'force-dynamic';

/** Super Admin only: downloads a full JSON backup of the database. */
export async function GET(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ error: 'Not authenticated' }, 401);
  if (!auth.isSuperAdmin) return json({ error: 'Only a Super Admin can export database backups' }, 403);

  await logBackupEvent(auth, 'Exported a full database backup');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return new Response(exportStream({ createdBy: auth.email }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="goshuttle-backup-${stamp}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
