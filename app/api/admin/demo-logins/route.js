import { getRequestAuth, json } from '@/server/auth';
import { getDemoLogins, normaliseDemoLogins, saveDemoLogins } from '@/server/demoLogins';

export const dynamic = 'force-dynamic';

async function requireAdmin(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return { error: json({ success: false, error: 'Unauthorized' }, 401) };
  if (!auth.isAdmin) return { error: json({ success: false, error: 'Forbidden: insufficient permissions' }, 403) };
  return { auth };
}

/** Admin / Super Admin: the demo-mode switch and every quick-login card. */
export async function GET(request) {
  const { error } = await requireAdmin(request);
  if (error) return error;
  return json({ success: true, settings: await getDemoLogins() });
}

/** Admin / Super Admin: saves the switch and cards. Body: { enabled, accounts: [{ id, page, label, description, email, password }] } */
export async function PUT(request) {
  const { auth, error } = await requireAdmin(request);
  if (error) return error;
  const body = await request.json().catch(() => null);
  if (!body) return json({ success: false, error: 'Invalid JSON body' }, 400);
  const result = normaliseDemoLogins(body);
  if (result.error) return json({ success: false, error: result.error }, 400);
  await saveDemoLogins(result.value, auth.uid);
  return json({ success: true, settings: result.value });
}
