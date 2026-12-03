import { getRequestAuth, json } from '@/server/auth';
import {
  SMTP_PRESETS,
  getSmtpSettings,
  normaliseSmtpSettings,
  publicSmtpSettings,
  saveSmtpSettings,
  validateSmtpSettings,
} from '@/server/mailer';

export const dynamic = 'force-dynamic';

async function requireAdmin(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return { error: json({ success: false, error: 'Unauthorized' }, 401) };
  if (!auth.isAdmin) return { error: json({ success: false, error: 'Forbidden: insufficient permissions' }, 403) };
  return { auth };
}

/** Admin-only: returns the saved mailbox settings (never the password). */
export async function GET(request) {
  const { error } = await requireAdmin(request);
  if (error) return error;
  const settings = await getSmtpSettings();
  return json({ success: true, settings: publicSmtpSettings(settings), presets: SMTP_PRESETS });
}

/**
 * Admin-only: saves mailbox settings. Leave `password` blank to keep the
 * saved one. Body: { enabled, provider, host, port, username, password?, from_name, from_email, reply_to }
 */
export async function PUT(request) {
  const { auth, error } = await requireAdmin(request);
  if (error) return error;
  const body = await request.json().catch(() => null);
  if (!body) return json({ success: false, error: 'Invalid JSON body' }, 400);

  const existing = await getSmtpSettings();
  const next = normaliseSmtpSettings(body);
  const newPassword = typeof body.password === 'string' ? body.password.replace(/\s+/g, '') : '';
  next.password = newPassword || existing?.password || '';

  const invalid = validateSmtpSettings(next);
  if (invalid) return json({ success: false, error: invalid }, 400);

  await saveSmtpSettings(next, auth.uid);
  return json({ success: true, settings: publicSmtpSettings(next) });
}
