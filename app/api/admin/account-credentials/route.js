import { admin } from '@netlify/identity';
import { clearTokenCache, getRequestAuth, json, SUPER_ADMIN_ROLES, verifyPassword } from '@/server/auth';
import { db } from '@/server/db';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

/**
 * Changes an account's sign-in email, password and display name, in Netlify
 * Identity (where logins live) and in the database together.
 *
 * - Any Admin or Super Admin may change their own account, after confirming
 *   their current password.
 * - Only a Super Admin may change someone else's account.
 *
 * Body: { user_id?, email?, password?, full_name?, current_password? }
 * Without user_id the caller's own account is changed.
 */
export async function PUT(request) {
  const auth = await getRequestAuth(request);
  if (!auth) return json({ success: false, error: 'Unauthorized' }, 401);
  if (!auth.isAdmin) return json({ success: false, error: 'Forbidden: insufficient permissions' }, 403);

  const body = await request.json().catch(() => null);
  if (!body) return json({ success: false, error: 'Invalid JSON body' }, 400);

  const targetId = String(body.user_id || auth.uid);
  const isSelf = targetId === auth.uid;
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ success: false, error: 'user_id is invalid' }, 400);
  if (!isSelf && !auth.isSuperAdmin) {
    return json({ success: false, error: "Only a Super Admin can change another account's email or password" }, 403);
  }

  const email = body.email == null ? null : String(body.email).trim().toLowerCase();
  const password = body.password == null || body.password === '' ? null : String(body.password);
  const fullName = body.full_name == null ? null : String(body.full_name).trim().slice(0, 120);

  if (email !== null && !EMAIL_RE.test(email)) return json({ success: false, error: 'Enter a valid email address' }, 400);
  if (password !== null && password.length < MIN_PASSWORD) {
    return json({ success: false, error: `The password must be at least ${MIN_PASSWORD} characters` }, 400);
  }
  if (fullName !== null && !fullName) return json({ success: false, error: 'The name cannot be empty' }, 400);

  const { pool } = db();
  const target = (await pool.query('SELECT id, email, full_name, role FROM public.user_profiles WHERE id = $1', [targetId])).rows[0];
  if (!target) return json({ success: false, error: 'Account not found' }, 404);

  const emailChanged = email !== null && email !== String(target.email || '').toLowerCase();
  const nameChanged = fullName !== null && fullName !== target.full_name;
  if (!emailChanged && password === null && !nameChanged) return json({ success: true, unchanged: true });

  // Changing your own login needs your current password, so an unattended
  // signed-in browser can't be used to take the account over.
  if (isSelf && (emailChanged || password !== null)) {
    const current = String(body.current_password || '');
    if (!current) return json({ success: false, error: 'Enter your current password to confirm' }, 400);
    let ok;
    try {
      ok = await verifyPassword(auth.identityUser.email, current, request);
    } catch (error) {
      return json({ success: false, error: error.message }, 503);
    }
    if (!ok) return json({ success: false, error: 'Your current password is incorrect' }, 403);
  }

  if (emailChanged) {
    const taken = await pool.query('SELECT 1 FROM public.user_profiles WHERE lower(email) = $1 AND id <> $2 LIMIT 1', [email, targetId]);
    if (taken.rows[0]) return json({ success: false, error: 'Another account already uses that email' }, 409);
  }

  const identityIds = (await pool.query('SELECT identity_id FROM public.identity_links WHERE profile_id = $1', [targetId])).rows.map(
    (r) => r.identity_id,
  );
  if ((emailChanged || password !== null) && identityIds.length === 0) {
    return json(
      { success: false, error: 'This account has never signed in, so it has no login to change yet. Ask them to sign up with this email first.' },
      409,
    );
  }

  // Update the login first: if Identity rejects it, nothing in the database changes.
  const updates = {};
  if (emailChanged) Object.assign(updates, { email, confirm: true });
  if (password !== null) updates.password = password;
  if (nameChanged) updates.user_metadata = { full_name: fullName };
  if (Object.keys(updates).length) {
    for (const identityId of identityIds) {
      try {
        await admin.updateUser(identityId, updates);
      } catch (error) {
        const message = String(error?.message || error);
        const status = /already|exists|registered|taken/i.test(message) ? 409 : 502;
        return json(
          { success: false, error: status === 409 ? 'Another login already uses that email' : `Could not update the login: ${message}` },
          status,
        );
      }
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE public.user_profiles
       SET email = COALESCE($2, email), full_name = COALESCE($3, full_name), updated_at = now()
       WHERE id = $1`,
      [targetId, emailChanged ? email : null, nameChanged ? fullName : null],
    );
    if (emailChanged) await client.query('UPDATE public.identity_links SET email = $2 WHERE profile_id = $1', [targetId, email]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Login updated in Identity but the profile update failed:', error);
    return json({ success: false, error: 'The login was updated, but saving the profile failed. Try again.' }, 500);
  } finally {
    client.release();
  }

  clearTokenCache();
  const changed = [emailChanged && 'email', password !== null && 'password', nameChanged && 'name'].filter(Boolean);
  await pool.query(
    `INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_name, actor_role, target_type, target_id, target_name, description, metadata)
     VALUES ('other', $1, $2, $3, 'user', $4, $5, $6, $7::jsonb)`,
    [
      auth.uid,
      auth.profile?.full_name || auth.email,
      auth.role,
      targetId,
      nameChanged ? fullName : target.full_name || target.email,
      `Changed ${changed.join(', ')} for ${isSelf ? 'own account' : target.full_name || target.email}`,
      JSON.stringify({ changed, old_email: emailChanged ? target.email : undefined, new_email: emailChanged ? email : undefined }),
    ],
  ).catch(() => {});
  return json({
    success: true,
    profile: { id: targetId, email: emailChanged ? email : target.email, full_name: nameChanged ? fullName : target.full_name },
    isSuperAdmin: SUPER_ADMIN_ROLES.has(String(target.role)),
  });
}
