import { getRequestAuth, json } from '@/server/auth';
import {
  explainSmtpError,
  getSmtpSettings,
  normaliseSmtpSettings,
  sendMail,
  validateSmtpSettings,
} from '@/server/mailer';

export const dynamic = 'force-dynamic';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Admin-only: sends a test email using the settings in the form (saved or not).
 * A blank password falls back to the saved one.
 * Body: { to, settings: { provider, host, port, username, password?, from_name, from_email, reply_to } }
 */
export async function POST(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ success: false, error: 'Unauthorized' }, 401);
  if (!auth.isAdmin) return json({ success: false, error: 'Forbidden: insufficient permissions' }, 403);

  const body = await request.json().catch(() => null);
  const to = String(body?.to || '').trim();
  if (!/^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/.test(to)) {
    return json({ success: false, error: 'Enter one valid recipient email address' }, 400);
  }

  const existing = await getSmtpSettings();
  const settings = body?.settings ? normaliseSmtpSettings(body.settings) : existing;
  if (!settings) return json({ success: false, error: 'No mailbox settings to test yet' }, 400);
  const typed = typeof body?.settings?.password === 'string' ? body.settings.password.replace(/\s+/g, '') : '';
  settings.password = typed || existing?.password || '';

  const invalid = validateSmtpSettings(settings);
  if (invalid) return json({ success: false, error: invalid }, 400);

  const sentAt = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' });
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f9fafb">
      <div style="background:#fff;padding:28px;border-radius:8px;border:1px solid #e5e7eb">
        <h1 style="color:#059669;font-size:20px;margin:0 0 12px">Your mailbox is connected</h1>
        <p style="color:#374151;margin:0 0 16px">This test email from GoShuttle Pro was sent through your own mailbox, so booking emails can be sent the same way.</p>
        <table style="font-size:14px;color:#1f2937;border-collapse:collapse">
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Server</td><td>${esc(settings.host)}:${settings.port}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Signed in as</td><td>${esc(settings.username)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">From</td><td>${esc(settings.from_email || settings.username)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Sent</td><td>${esc(sentAt)}</td></tr>
        </table>
      </div>
    </div>`;

  try {
    const result = await sendMail(
      {
        to,
        subject: 'GoShuttle Pro test email: mailbox connected',
        html,
        text: `Your mailbox is connected. Sent through ${settings.host}:${settings.port} as ${settings.username} at ${sentAt}.`,
      },
      settings,
    );
    return json({ success: true, ...result });
  } catch (err) {
    return json({ success: false, error: explainSmtpError(err) }, 502);
  }
}
