import { getRequestAuth, json } from '@/server/auth';
import { db } from '@/server/db';

export const dynamic = 'force-dynamic';

/** Admin-only: status of the most recent Supabase imports. */
export async function GET(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ error: 'Not authenticated' }, 401);
  if (!auth.isAdmin) return json({ error: 'Admin access required' }, 403);
  const { pool } = db();
  // A run that never left "queued" was never picked up by the background job
  // (for example when starting it failed); mark it failed so it stops
  // blocking new imports.
  await pool.query(
    `UPDATE public.data_import_runs
        SET status = 'failed', finished_at = now(),
            summary = summary || '{"error":"The import job never started. Please try again."}'::jsonb
      WHERE status = 'queued' AND started_at < now() - interval '2 minutes'`,
  );
  const { rows } = await pool.query(
    'SELECT id, status, started_at, finished_at, summary FROM public.data_import_runs ORDER BY started_at DESC LIMIT 5',
  );
  return json({ runs: rows });
}

/**
 * Admin-only: starts a one-time copy of all Supabase tables and files into
 * Netlify Database and Netlify Blobs. Existing rows are kept, so it is safe to
 * run again (for example right before switching over for good).
 */
export async function POST(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ error: 'Not authenticated' }, 401);
  if (!auth.isAdmin) return json({ error: 'Admin access required' }, 403);

  const { pool } = db();
  const running = await pool.query(
    `SELECT id FROM public.data_import_runs
      WHERE (status = 'running' AND started_at > now() - interval '20 minutes')
         OR (status = 'queued' AND started_at > now() - interval '2 minutes')
      LIMIT 1`,
  );
  if (running.rowCount) return json({ error: 'An import is already in progress', runId: running.rows[0].id }, 409);

  const { rows } = await pool.query(
    "INSERT INTO public.data_import_runs (started_by, status) VALUES ($1, 'queued') RETURNING id",
    [auth.uid],
  );
  const runId = rows[0].id;

  const started = await startBackgroundImport(request, runId);
  if (!started.ok) {
    await pool.query("UPDATE public.data_import_runs SET status = 'failed', finished_at = now(), summary = $2::jsonb WHERE id = $1", [
      runId,
      JSON.stringify({ error: started.error }),
    ]);
    return json({ error: started.error }, 502);
  }
  return json({ runId, status: 'queued' }, 202);
}

/**
 * Addresses to reach the background function on, most direct first. The
 * deploy's own *.netlify.app address comes first because the custom domain sits
 * behind Cloudflare, which can stall or reject server-to-server requests. A
 * stalled call used to hold the admin's request open until it was cut off,
 * which the browser reported as "NetworkError when attempting to fetch resource".
 */
function functionBases(request) {
  const bases = [process.env.DEPLOY_URL, process.env.DEPLOY_PRIME_URL];
  try {
    bases.push(new URL(request.url).origin);
  } catch {
    /* no usable request URL */
  }
  bases.push(process.env.URL);
  const seen = new Set();
  for (const base of bases) {
    if (!base) continue;
    try {
      seen.add(new URL(base).origin);
    } catch {
      /* ignore malformed values */
    }
  }
  return [...seen];
}

async function startBackgroundImport(request, runId) {
  let lastError = 'Could not reach the import job';
  for (const base of functionBases(request)) {
    try {
      const res = await fetch(`${base}/.netlify/functions/import-supabase-background`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 202 || res.ok) return { ok: true };
      lastError = `Could not start the import (${res.status})`;
      console.warn(`Starting import via ${base} returned ${res.status}; trying the next address.`);
    } catch (error) {
      lastError = `Could not start the import (${error?.message || error})`;
      console.warn(`Starting import via ${base} failed:`, error?.message || error);
    }
  }
  return { ok: false, error: lastError };
}
