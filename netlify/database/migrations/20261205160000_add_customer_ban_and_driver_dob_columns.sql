-- Columns the admin dashboard writes but that never existed in the schema
-- (in Supabase either), so these actions always failed:
--  * Customer Management -> Ban / Suspend / Lift restriction
--  * Driver Management -> Add Driver (date of birth)
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS ban_status text CHECK (ban_status IN ('banned', 'suspended')),
  ADD COLUMN IF NOT EXISTS banned_at timestamptz,
  ADD COLUMN IF NOT EXISTS suspended_until timestamptz;

ALTER TABLE public.driver_applications
  ADD COLUMN IF NOT EXISTS date_of_birth date;
