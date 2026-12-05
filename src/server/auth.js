import 'server-only';
import { db } from './db';
import { privilegeSet } from '@/lib/staffPrivileges';

export const ADMIN_ROLES = new Set(['admin', 'super_admin', 'superadmin']);
/** The highest role: everything an admin can do, plus managing super admins and database backups. */
export const SUPER_ADMIN_ROLES = new Set(['super_admin', 'superadmin']);

/** Roles a person may pick for themselves at signup. Everything else is granted by an admin. */
const SELF_SERVICE_ROLES = new Set(['customer', 'driver', 'partner', 'partner_fleet']);

/**
 * Accounts that receive a fixed role the first time they sign in, so the
 * demo/bootstrap accounts work without anyone editing the database. The
 * password is whatever the person chose at signup; it is never stored here.
 * Extra entries can be supplied as BOOTSTRAP_ROLE_EMAILS="a@x.com:admin,b@y.com:staff".
 */
const BOOTSTRAP_ROLES = {
  'admin@goshuttlepro.com': 'super_admin',
  'manager@techcorp.com': 'corporate_manager',
  'customer@email.com': 'customer',
};

function bootstrapRoleFor(email) {
  const extra = Object.fromEntries(
    String(process.env.BOOTSTRAP_ROLE_EMAILS || '')
      .split(',')
      .map((pair) => pair.trim().split(':').map((s) => s.trim().toLowerCase()))
      .filter(([e, r]) => e && r),
  );
  return extra[email] || BOOTSTRAP_ROLES[email] || null;
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export function bearerToken(request) {
  const header = request.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : readCookie(request, 'nf_jwt');
}

/**
 * Identity endpoints to verify tokens against, most direct first. Every
 * address of the site shares one Identity instance. The deploy's own
 * *.netlify.app address is tried first because the custom domain sits behind
 * an extra proxy (Cloudflare) that can reject server-to-server requests, which
 * made every signed-in request fail and sent people back to the login page.
 */
function identityEndpoints(request) {
  const bases = [process.env.DEPLOY_URL, process.env.DEPLOY_PRIME_URL];
  try {
    bases.push(new URL(request.url).origin);
  } catch {
    /* no usable request URL */
  }
  bases.push(globalThis.Netlify?.context?.url, process.env.URL);
  const seen = new Set();
  for (const base of bases) {
    if (!base) continue;
    try {
      const url = new URL(base);
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') continue;
      seen.add(new URL('/.netlify/identity', url.origin).href);
    } catch {
      /* ignore malformed values */
    }
  }
  return [...seen];
}

const tokenCache = new Map();
const TOKEN_CACHE_MS = 30 * 1000;

/** Verifies an Identity access token by asking the site's Identity service who it belongs to. */
async function verifyToken(token, request) {
  const hit = tokenCache.get(token);
  if (hit && hit.expires > Date.now()) return hit.user;
  for (const endpoint of identityEndpoints(request)) {
    let res;
    try {
      res = await fetch(`${endpoint}/user`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      console.warn(`Identity check via ${endpoint} failed:`, error?.message || error);
      continue;
    }
    // A JSON 401/403 is Identity's own verdict on the token: stop there.
    const isJson = /json/i.test(res.headers.get('content-type') || '');
    if ((res.status === 401 || res.status === 403) && isJson) return null;
    if (!res.ok || !isJson) {
      console.warn(`Identity check via ${endpoint} returned ${res.status}; trying the next address.`);
      continue;
    }
    const user = await res.json().catch(() => null);
    if (!user?.id || !user?.email || !user?.confirmed_at) return null;
    if (tokenCache.size > 500) tokenCache.clear();
    tokenCache.set(token, { user, expires: Date.now() + TOKEN_CACHE_MS });
    return user;
  }
  return null;
}

/** Checks an email and password against Netlify Identity without starting a session. */
export async function verifyPassword(email, password, request) {
  for (const endpoint of identityEndpoints(request)) {
    let res;
    try {
      res = await fetch(`${endpoint}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'password', username: email, password }).toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      continue;
    }
    const isJson = /json/i.test(res.headers.get('content-type') || '');
    if (!isJson) continue;
    if (res.ok) return true;
    if (res.status === 429) throw new Error('Too many attempts. Wait a few minutes and try again.');
    if (res.status >= 400 && res.status < 500) return false;
  }
  throw new Error('Could not reach Netlify Identity to check the password');
}

/** Drops cached token checks, e.g. after an account's email changes. */
export function clearTokenCache() {
  tokenCache.clear();
}

/**
 * Finds (or creates) the user_profiles row for an Identity user.
 * Profiles imported from Supabase are matched by email the first time that
 * person signs up again, and the link is remembered in identity_links.
 */
async function resolveProfile(identityUser) {
  const { pool } = db();
  const email = String(identityUser.email).trim().toLowerCase();

  const linked = await pool.query(
    `SELECT p.* FROM public.identity_links l JOIN public.user_profiles p ON p.id = l.profile_id
     WHERE l.identity_id = $1`,
    [identityUser.id],
  );
  if (linked.rows[0]) return linked.rows[0];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let profile = (
      await client.query(
        `SELECT * FROM public.user_profiles WHERE lower(email) = $1
         ORDER BY (id = $2) DESC, created_at ASC LIMIT 1`,
        [email, identityUser.id],
      )
    ).rows[0];

    let bootstrapRole = bootstrapRoleFor(email);
    // An email only grants Super Admin while no active Super Admin exists, so
    // once the Super Admin moves to a new email, signing up with the old
    // address does not hand out the role again.
    if (bootstrapRole && SUPER_ADMIN_ROLES.has(bootstrapRole)) {
      const existing = await client.query(
        `SELECT 1 FROM public.user_profiles
         WHERE role::text IN ('super_admin', 'superadmin') AND is_active IS NOT FALSE AND lower(email) <> $1 LIMIT 1`,
        [email],
      );
      if (existing.rows[0]) bootstrapRole = null;
    }
    if (!profile) {
      const meta = identityUser.user_metadata || {};
      const requested = String(meta.role || '').toLowerCase();
      const role = bootstrapRole || (SELF_SERVICE_ROLES.has(requested) ? requested : 'customer');
      profile = (
        await client.query(
          `INSERT INTO public.user_profiles (id, email, full_name, phone, role, is_active)
           VALUES ($1, $2, $3, $4, $5::public.user_role, true)
           ON CONFLICT (id) DO UPDATE SET updated_at = now()
           RETURNING *`,
          [identityUser.id, email, meta.full_name || meta.name || email.split('@')[0], meta.phone || null, role],
        )
      ).rows[0];
    } else if (
      bootstrapRole &&
      profile.role !== bootstrapRole &&
      (!ADMIN_ROLES.has(profile.role) || (SUPER_ADMIN_ROLES.has(bootstrapRole) && !SUPER_ADMIN_ROLES.has(profile.role)))
    ) {
      profile = (
        await client.query(
          `UPDATE public.user_profiles SET role = $2::public.user_role, updated_at = now() WHERE id = $1 RETURNING *`,
          [profile.id, bootstrapRole],
        )
      ).rows[0];
    }

    await client.query(
      `INSERT INTO public.identity_links (identity_id, profile_id, email) VALUES ($1, $2, $3)
       ON CONFLICT (identity_id) DO NOTHING`,
      [identityUser.id, profile.id, email],
    );
    await client.query('COMMIT');
    return profile;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Loads a staff role and its privileges (as a Set of "module.action"). */
async function loadStaffRole(staffRoleId) {
  if (!staffRoleId) return null;
  const res = await db().pool.query('SELECT id, name, privileges FROM public.staff_roles WHERE id = $1', [staffRoleId]);
  const row = res.rows[0];
  return row ? { role: { id: row.id, name: row.name }, privileges: privilegeSet(row.privileges) } : null;
}

/** True when the caller is an admin, or a staff member holding any of the privileges. */
export function canStaff(auth, ...privileges) {
  if (!auth) return false;
  if (auth.isAdmin) return true;
  return privileges.some((p) => auth.staffPrivileges?.has(p));
}

/**
 * Returns the caller's verified identity and profile, or null when the request
 * carries no valid Identity token. `uid` is the profile id used throughout the
 * database (for imported users it is their original Supabase id).
 */
export async function getRequestAuth(request) {
  const token = bearerToken(request);
  if (!token) return null;
  const identityUser = await verifyToken(token, request);
  if (!identityUser) return null;
  const profile = await resolveProfile(identityUser);
  if (!profile) return null;
  const role = String(profile.role || 'customer');
  const active = profile.is_active !== false && profile.is_suspended !== true;
  const staff = role === 'staff' && active ? await loadStaffRole(profile.staff_role_id) : null;
  return {
    staffRole: staff?.role || null,
    // Set of "module.action" strings for staff accounts; null for everyone else.
    staffPrivileges: role === 'staff' && active ? staff?.privileges || new Set() : null,
    token,
    identityUser,
    profile,
    uid: profile.id,
    email: profile.email,
    role,
    active,
    isAdmin: active && ADMIN_ROLES.has(role),
    isSuperAdmin: active && SUPER_ADMIN_ROLES.has(role),
  };
}

export function json(body, status = 200) {
  return Response.json(body, { status });
}
