import 'server-only';
import nodemailer from 'nodemailer';
import { db } from './db';

/*
 * Outgoing email through the business's own mailbox (SMTP).
 *
 * Settings live in app_settings under a key containing "secret", which the
 * data API never returns to non-admin users. The password is never sent back
 * to the browser; admins only see whether one is saved.
 */
export const SMTP_SETTINGS_KEY = 'smtp_mailbox_secret';

export const SMTP_PRESETS = {
  google: { label: 'Google Workspace / Gmail', host: 'smtp.gmail.com', port: 465 },
  outlook: { label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587 },
  zoho: { label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465 },
  custom: { label: 'Other SMTP server', host: '', port: 587 },
};

const DEFAULTS = {
  enabled: true,
  provider: 'google',
  host: SMTP_PRESETS.google.host,
  port: SMTP_PRESETS.google.port,
  username: '',
  password: '',
  from_name: 'GoShuttle Pro',
  from_email: '',
  reply_to: '',
};

const clean = (v, max = 320) => String(v ?? '').trim().slice(0, max);

/** Normalises user input into a settings object (password handled separately). */
export function normaliseSmtpSettings(input = {}) {
  const provider = SMTP_PRESETS[input.provider] ? input.provider : 'custom';
  const port = Number.parseInt(input.port, 10);
  return {
    enabled: input.enabled !== false,
    provider,
    host: clean(input.host, 255).toLowerCase(),
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 587,
    username: clean(input.username),
    from_name: clean(input.from_name, 80).replace(/[<>"\r\n]/g, ''),
    from_email: clean(input.from_email),
    reply_to: clean(input.reply_to),
  };
}

export function validateSmtpSettings(s) {
  if (!s.host || !/^[a-z0-9.-]+$/.test(s.host)) return 'SMTP host is required';
  if (!s.username) return 'Username (your full email address) is required';
  if (!s.password) return 'Password / App Password is required';
  const from = s.from_email || s.username;
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)) return 'From address must be a valid email';
  if (s.reply_to && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s.reply_to)) return 'Reply-to must be a valid email';
  return null;
}

export async function getSmtpSettings() {
  const { rows } = await db().pool.query(
    'SELECT setting_value FROM public.app_settings WHERE setting_key = $1 LIMIT 1',
    [SMTP_SETTINGS_KEY],
  );
  const stored = rows[0]?.setting_value;
  return stored ? { ...DEFAULTS, ...stored } : null;
}

export async function saveSmtpSettings(settings, updatedBy) {
  const { pool } = db();
  const value = JSON.stringify({ ...settings, updated_at: new Date().toISOString() });
  const updated = await pool.query(
    'UPDATE public.app_settings SET setting_value = $2::jsonb, updated_by = $3, updated_at = now() WHERE setting_key = $1',
    [SMTP_SETTINGS_KEY, value, updatedBy || null],
  );
  if (updated.rowCount === 0) {
    await pool.query(
      'INSERT INTO public.app_settings (setting_key, setting_value, updated_by) VALUES ($1, $2::jsonb, $3)',
      [SMTP_SETTINGS_KEY, value, updatedBy || null],
    );
  }
}

/** Settings safe to return to the admin UI. */
export function publicSmtpSettings(s) {
  if (!s) return null;
  const { password, ...rest } = s;
  return { ...rest, has_password: Boolean(password) };
}

function transportFor(s) {
  // Port 465 uses TLS from the start; 587 and others upgrade with STARTTLS.
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465,
    requireTLS: s.port !== 465,
    auth: { user: s.username, pass: s.password },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

/** Turns raw SMTP errors into something an admin can act on. */
export function explainSmtpError(err) {
  const msg = String(err?.message || err || 'Unknown error');
  if (err?.code === 'EAUTH' || /535|Invalid login|Username and Password not accepted|authentication/i.test(msg)) {
    return `The mailbox rejected the username or password. Use your full email address and an App Password (not your normal password). Server said: ${msg}`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ESOCKET|ECONNECTION/i.test(`${err?.code} ${msg}`)) {
    return `Could not connect to the SMTP server. Check the host and port. Server said: ${msg}`;
  }
  if (/SmtpClientAuthentication is disabled/i.test(msg)) {
    return 'SMTP sending is turned off for this Microsoft 365 mailbox. An administrator must enable "Authenticated SMTP" for it in the Microsoft 365 admin center.';
  }
  if (/Sender address rejected|not owned by user|5\.7\.60|SendAsDenied/i.test(msg)) {
    return `The server refused the From address. Use the mailbox address itself, or an alias the mailbox is allowed to send as. Server said: ${msg}`;
  }
  return msg;
}

/**
 * Sends one email. Pass `settings` to use unsaved settings (admin test);
 * otherwise the saved mailbox is used.
 */
export async function sendMail({ to, subject, html, text, fromName, replyTo }, settings) {
  const s = settings || (await getSmtpSettings());
  if (!s || !s.password) throw new Error('Outgoing email is not set up. An admin must add a mailbox in Settings → Email.');
  if (!settings && s.enabled === false) throw new Error('Outgoing email is turned off in Settings → Email.');

  const fromEmail = s.from_email || s.username;
  const name = String(fromName || s.from_name || 'GoShuttle Pro').replace(/[<>"\r\n]/g, '').slice(0, 80);
  const info = await transportFor(s).sendMail({
    from: { name, address: fromEmail },
    to,
    subject,
    html,
    ...(text ? { text } : {}),
    ...(replyTo || s.reply_to ? { replyTo: replyTo || s.reply_to } : {}),
  });
  return { id: info.messageId, from: fromEmail, accepted: info.accepted, rejected: info.rejected };
}
