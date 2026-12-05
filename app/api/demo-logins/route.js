import { json } from '@/server/auth';
import { DEMO_LOGIN_PAGES, getDemoLogins } from '@/server/demoLogins';

export const dynamic = 'force-dynamic';

/**
 * Public: the quick-login cards for one sign-in page (?page=customer|admin).
 * Returns an empty list while demo mode is switched off.
 */
export async function GET(request) {
  const page = new URL(request.url).searchParams.get('page');
  try {
    const settings = await getDemoLogins();
    const accounts = settings.enabled
      ? settings.accounts
          .filter((a) => !DEMO_LOGIN_PAGES.includes(page) || a.page === page)
          .map(({ label, description, email, password }) => ({ label, description, email, password }))
      : [];
    return Response.json({ enabled: settings.enabled, accounts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Failed to load demo logins:', error);
    return json({ enabled: false, accounts: [] }, 200);
  }
}
