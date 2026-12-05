-- Ready-made staff roles for security guards and dispatchers. Admins can still
-- adjust their privileges in Admin Dashboard -> Role Management.
INSERT INTO public.staff_roles (name, description, privileges, is_system_role)
VALUES
  (
    'guard',
    'Security guards: trained professionals employed to protect people, property, and assets. Can look up bookings, drivers and vehicles to verify passengers and drivers at pickup points and depots.',
    '{
      "users":    {"view": false, "add": false, "edit": false, "deactivate": false, "assign_role": false},
      "drivers":  {"view": true,  "add": false, "edit": false, "approve": false, "deactivate": false, "assign": false},
      "bookings": {"view": true,  "create": false, "edit": false, "cancel": false, "assign": false},
      "fleet":    {"view": true,  "add": false, "edit": false, "deactivate": false, "assign": false},
      "partners": {"view": false, "add": false, "edit": false, "deactivate": false, "approve": false},
      "payments": {"view": false, "edit": false, "refund": false, "dispute": false},
      "settings": {"view": false, "edit": false, "create": false, "deactivate": false},
      "reports":  {"view": false, "export": false},
      "roles":    {"view": false, "create": false, "edit": false, "deactivate": false},
      "audit":    {"view": false}
    }'::jsonb,
    false
  ),
  (
    'dispatcher',
    'Dispatchers: coordinate drivers, schedule rides, and ensure timely service. Can create and update bookings, assign drivers and vehicles, and view operational reports.',
    '{
      "users":    {"view": false, "add": false, "edit": false, "deactivate": false, "assign_role": false},
      "drivers":  {"view": true,  "add": false, "edit": false, "approve": false, "deactivate": false, "assign": true},
      "bookings": {"view": true,  "create": true,  "edit": true,  "cancel": false, "assign": true},
      "fleet":    {"view": true,  "add": false, "edit": false, "deactivate": false, "assign": true},
      "partners": {"view": false, "add": false, "edit": false, "deactivate": false, "approve": false},
      "payments": {"view": false, "edit": false, "refund": false, "dispute": false},
      "settings": {"view": false, "edit": false, "create": false, "deactivate": false},
      "reports":  {"view": true,  "export": false},
      "roles":    {"view": false, "create": false, "edit": false, "deactivate": false},
      "audit":    {"view": false}
    }'::jsonb,
    false
  )
ON CONFLICT (name) DO NOTHING;

-- A custom staff role named "admin" is easily confused with real Admin
-- accounts (which bypass staff roles entirely). Give it a clearer name.
UPDATE public.staff_roles
SET name = 'operations_manager', updated_at = now()
WHERE name = 'admin'
  AND is_system_role IS NOT TRUE
  AND NOT EXISTS (SELECT 1 FROM public.staff_roles WHERE name = 'operations_manager');
