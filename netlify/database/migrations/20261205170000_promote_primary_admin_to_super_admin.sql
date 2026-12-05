-- The primary admin account becomes the Super Admin: the highest role, above
-- Admin. Only Super Admins can grant or remove the Super Admin role, change or
-- delete Super Admin accounts, and back up or restore the database.
UPDATE public.user_profiles
SET role = 'super_admin'::public.user_role, is_active = true, updated_at = now()
WHERE lower(email) = 'admin@goshuttlepro.com'
  AND role::text <> 'super_admin';
