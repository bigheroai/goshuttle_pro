-- The Super Admin account was still named "GoShuttle Admin", so the Users list
-- and the top menu read as a plain Admin. Rename it (only if the name was never
-- changed) and make sure the account holds the Super Admin role.
UPDATE public.user_profiles
SET full_name = CASE WHEN full_name IS NULL OR full_name = 'GoShuttle Admin' THEN 'GoShuttle Super Admin' ELSE full_name END,
    role = 'super_admin'::public.user_role,
    updated_at = now()
WHERE lower(email) = 'admin@goshuttlepro.com'
  AND (role::text NOT IN ('super_admin', 'superadmin') OR full_name IS NULL OR full_name = 'GoShuttle Admin');
