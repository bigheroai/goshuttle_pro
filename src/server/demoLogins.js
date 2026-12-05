import 'server-only';
import { db } from './db';

/*
 * The "Demo Credentials" quick-login cards on the sign-in pages.
 *
 * Stored in app_settings under a key containing "secret", so the generic data
 * API never returns it. The login pages read it through /api/demo-logins,
 * which returns nothing while demo mode is switched off.
 */
export const DEMO_LOGINS_KEY = 'demo_logins_secret';

export const DEMO_LOGIN_PAGES = ['customer', 'admin'];

export const DEFAULT_DEMO_LOGINS = {
  enabled: true,
  accounts: [
    { id: 'manager', page: 'customer', label: 'Corporate Manager', description: 'Company fleet management', email: 'manager@techcorp.com', password: 'manager123' },
    { id: 'customer', page: 'customer', label: 'Customer', description: 'Regular user access', email: 'customer@email.com', password: 'customer123' },
    { id: 'admin', page: 'admin', label: 'Admin', description: 'Full system access', email: 'admin@goshuttlepro.com', password: 'admin123' },
  ],
};

const MAX_ACCOUNTS = 12;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

/** Normalises and validates admin input. Returns { value } or { error }. */
export function normaliseDemoLogins(input = {}) {
  if (!Array.isArray(input.accounts)) return { error: 'accounts must be a list' };
  if (input.accounts.length > MAX_ACCOUNTS) return { error: `At most ${MAX_ACCOUNTS} quick logins are allowed` };
  const accounts = [];
  for (const [i, raw] of input.accounts.entries()) {
    const account = {
      id: clean(raw?.id, 40) || `login-${Date.now().toString(36)}-${i}`,
      page: DEMO_LOGIN_PAGES.includes(raw?.page) ? raw.page : 'customer',
      label: clean(raw?.label, 60),
      description: clean(raw?.description, 120),
      email: clean(raw?.email, 320).toLowerCase(),
      password: String(raw?.password ?? '').slice(0, 200),
    };
    const n = i + 1;
    if (!account.label) return { error: `Quick login ${n}: a name is required` };
    if (!EMAIL_RE.test(account.email)) return { error: `Quick login ${n}: enter a valid email address` };
    if (!account.password) return { error: `Quick login ${n}: a password is required` };
    accounts.push(account);
  }
  return { value: { enabled: input.enabled === true, accounts } };
}

export async function getDemoLogins() {
  const { rows } = await db().pool.query(
    'SELECT setting_value FROM public.app_settings WHERE setting_key = $1 LIMIT 1',
    [DEMO_LOGINS_KEY],
  );
  const stored = rows[0]?.setting_value;
  if (!stored || typeof stored !== 'object') return DEFAULT_DEMO_LOGINS;
  return {
    enabled: stored.enabled !== false,
    accounts: Array.isArray(stored.accounts) ? stored.accounts : DEFAULT_DEMO_LOGINS.accounts,
  };
}

export async function saveDemoLogins(settings, updatedBy) {
  const value = JSON.stringify({ ...settings, updated_at: new Date().toISOString() });
  await db().pool.query(
    `INSERT INTO public.app_settings (setting_key, setting_value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (setting_key) DO UPDATE
       SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [DEMO_LOGINS_KEY, value, updatedBy || null],
  );
}
