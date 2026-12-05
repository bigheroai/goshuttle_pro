import React, { useRef, useState } from 'react';

function authHeaders(extra = {}) {
  const token = typeof document !== 'undefined'
    ? document.cookie.split('; ').find((c) => c.startsWith('nf_jwt='))?.slice(7)
    : null;
  return token ? { ...extra, Authorization: `Bearer ${decodeURIComponent(token)}` } : extra;
}

function friendlyError(err) {
  const message = String(err?.message || err || '');
  if (err instanceof TypeError || /networkerror|failed to fetch|load failed/i.test(message)) {
    return 'The connection to the server was interrupted. Please try again.';
  }
  return message;
}

const FORMAT = 'goshuttle-db-backup';
const MAX_ROWS = 200;
const MAX_CHUNK_BYTES = 1_500_000;

/** Splits rows into request-sized chunks (by row count and by size). */
function chunk(rows) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const row of rows) {
    const bytes = JSON.stringify(row).length;
    if (current.length && (current.length >= MAX_ROWS || size + bytes > MAX_CHUNK_BYTES)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += bytes;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

async function post(body) {
  const res = await fetch('/api/admin/backup/restore', {
    method: 'POST',
    credentials: 'same-origin',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

/** Super Admin tool: download a full database backup, or restore one. */
export default function DatabaseBackup() {
  const [exporting, setExporting] = useState(false);
  const [exportInfo, setExportInfo] = useState('');
  const [error, setError] = useState('');
  const [backup, setBackup] = useState(null); // { fileName, data, counts }
  const [confirmText, setConfirmText] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [progress, setProgress] = useState('');
  const [summary, setSummary] = useState(null);
  const fileInput = useRef(null);

  const download = async () => {
    setExporting(true);
    setError('');
    setExportInfo('');
    try {
      const res = await fetch('/api/admin/backup', { credentials: 'same-origin', headers: authHeaders() });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const name = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'goshuttle-backup.json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportInfo(`Downloaded ${name} (${(blob.size / 1024 / 1024).toFixed(2)} MB).`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setExporting(false);
    }
  };

  const pickFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setError('');
    setSummary(null);
    setBackup(null);
    setConfirmText('');
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.format !== FORMAT || typeof data?.tables !== 'object' || !data.tables) {
        throw new Error('This file is not a GoShuttle database backup.');
      }
      const counts = Object.fromEntries(
        Object.entries(data.tables).map(([name, rows]) => [name, Array.isArray(rows) ? rows.length : 0]),
      );
      setBackup({ fileName: file.name, data, counts });
    } catch (err) {
      setError(err instanceof SyntaxError ? 'This file could not be read as a backup (invalid JSON).' : err.message);
    }
  };

  const restore = async () => {
    if (!backup || confirmText !== 'RESTORE') return;
    setRestoring(true);
    setError('');
    setSummary(null);
    const results = {};
    try {
      const plan = await fetch('/api/admin/backup/restore', { credentials: 'same-origin', headers: authHeaders() });
      const planBody = await plan.json().catch(() => ({}));
      if (!plan.ok) throw new Error(planBody?.error || `Restore failed (${plan.status})`);

      const inBackup = Object.keys(backup.data.tables).filter((t) => Array.isArray(backup.data.tables[t]));
      const order = [...planBody.order.filter((t) => inBackup.includes(t)), ...inBackup.filter((t) => !planBody.order.includes(t))];

      await post({ event: 'start', file: backup.fileName, backup_created_at: backup.data.created_at });

      for (const pass of ['rows', 'links']) {
        for (const [i, table] of order.entries()) {
          const rows = backup.data.tables[table];
          if (!rows.length) continue;
          const entry = (results[table] ??= { inserted: 0, updated: 0, skipped: 0, failed: 0, errors: [], missing: false });
          if (entry.missing) continue;
          setProgress(`${pass === 'rows' ? 'Restoring records' : 'Reconnecting related records'} — ${table} (${i + 1}/${order.length})`);
          for (const part of chunk(rows)) {
            const r = await post({ table, rows: part, pass });
            if (r.missingTable) {
              entry.missing = true;
              entry.skipped += rows.length;
              break;
            }
            if (pass === 'rows') {
              entry.inserted += r.inserted || 0;
              entry.updated += r.updated || 0;
              entry.skipped += r.skipped || 0;
            }
            entry.failed += r.failed || 0;
            for (const e of r.errors || []) if (entry.errors.length < 3 && !entry.errors.includes(e)) entry.errors.push(e);
          }
        }
      }
      const totals = Object.values(results).reduce(
        (acc, t) => ({ inserted: acc.inserted + t.inserted, updated: acc.updated + t.updated, failed: acc.failed + t.failed }),
        { inserted: 0, updated: 0, failed: 0 },
      );
      await post({ event: 'finish', file: backup.fileName, backup_created_at: backup.data.created_at, summary: totals }).catch(() => {});
      setSummary({ tables: results, totals });
      setConfirmText('');
    } catch (err) {
      setError(`${friendlyError(err)} Records restored before the error were kept; you can run the restore again safely.`);
      if (Object.keys(results).length) setSummary({ tables: results, totals: null });
    } finally {
      setRestoring(false);
      setProgress('');
    }
  };

  const totalRows = backup ? Object.values(backup.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        Super Admin only. Backups contain every record in the database, including personal details and payment settings.
        Store downloaded files somewhere private.
      </div>

      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900">Export backup</h2>
        <p className="mt-2 text-sm text-gray-600">
          Downloads every table in the database as a single JSON file. Uploaded files (documents, photos) and sign-in passwords are not part of the backup.
        </p>
        <button
          type="button"
          onClick={download}
          disabled={exporting || restoring}
          className="mt-4 inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {exporting ? 'Preparing backup…' : 'Download backup'}
        </button>
        {exportInfo && <p className="mt-3 text-sm text-green-700">{exportInfo}</p>}
      </div>

      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900">Import / restore backup</h2>
        <p className="mt-2 text-sm text-gray-600">
          Restores a backup file into the database. Records in the backup are added back, and records that still exist are reset to the
          values in the backup. Records created after the backup are kept. Download a fresh backup first so you can undo the restore.
        </p>
        <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={pickFile} />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={restoring}
          className="mt-4 inline-flex items-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
        >
          Choose backup file
        </button>

        {backup && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-gray-700">
              <span className="font-medium">{backup.fileName}</span>
              {backup.data.created_at && <> · created {new Date(backup.data.created_at).toLocaleString()}</>}
              {backup.data.created_by && <> by {backup.data.created_by}</>} · {Object.keys(backup.counts).length} tables, {totalRows} records
            </p>
            <label className="block text-sm text-gray-700" htmlFor="restore-confirm">
              Type <span className="font-mono font-semibold">RESTORE</span> to confirm
            </label>
            <input
              id="restore-confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              disabled={restoring}
              className="w-48 rounded-md border border-gray-300 px-3 py-2 text-sm"
              autoComplete="off"
            />
            <div>
              <button
                type="button"
                onClick={restore}
                disabled={restoring || confirmText !== 'RESTORE'}
                className="inline-flex items-center rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {restoring ? 'Restoring…' : 'Restore backup'}
              </button>
            </div>
            {progress && <p className="text-sm text-gray-600">{progress}</p>}
          </div>
        )}
      </div>

      {summary && (
        <div className="bg-white rounded-lg border border-gray-200 p-6">
          <h3 className="text-base font-semibold text-gray-900">Restore result</h3>
          {summary.totals && (
            <p className="mt-1 text-sm text-gray-600">
              {summary.totals.inserted} added, {summary.totals.updated} updated, {summary.totals.failed} failed.
            </p>
          )}
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-1">Table</th>
                <th className="py-1">Added</th>
                <th className="py-1">Updated</th>
                <th className="py-1">Failed</th>
                <th className="py-1">Note</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(summary.tables).map(([name, t]) => (
                <tr key={name} className="border-t border-gray-100 align-top">
                  <td className="py-1 font-mono text-xs">{name}</td>
                  <td className="py-1">{t.inserted}</td>
                  <td className="py-1">{t.updated}</td>
                  <td className="py-1">{t.failed}</td>
                  <td className="py-1 text-xs text-gray-500">{t.missing ? 'Table not in this database; skipped' : t.errors.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
