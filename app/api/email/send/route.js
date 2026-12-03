import { getRequestAuth, json } from '@/server/auth';
import { explainSmtpError, sendMail } from '@/server/mailer';

export const dynamic = 'force-dynamic';

/**
 * Sends an email through the mailbox configured in Settings → Email (SMTP).
 * Requires a signed-in user so it can't be used as an open mail relay; the
 * sender address always comes from the saved settings.
 * Body: { to, subject, html, text?, fromName? }
 */
export async function POST(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ success: false, error: 'Not authenticated' }, 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, 400);
  }

  const recipients = (Array.isArray(body?.to) ? body.to : [body?.to]).filter(Boolean).map(String);
  if (recipients.length === 0 || recipients.length > 10 || !body?.subject || !body?.html) {
    return json({ success: false, error: 'to (max 10), subject and html are required' }, 400);
  }

  try {
    const result = await sendMail({
      to: recipients,
      subject: String(body.subject).slice(0, 300),
      html: String(body.html),
      text: body?.text ? String(body.text) : undefined,
      fromName: body?.fromName ? String(body.fromName) : undefined,
    });
    return json({ success: true, ...result });
  } catch (err) {
    return json({ success: false, error: explainSmtpError(err) }, 502);
  }
}
