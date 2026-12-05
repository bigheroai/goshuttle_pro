import 'server-only';

/*
 * Row access rules for the data API, replacing Supabase row-level security.
 *
 * Admins (admin / super_admin) can read and write every table. For everyone
 * else each table lists SQL conditions per operation; `{t}` is the table's
 * alias and auth.uid() is the caller's profile id (set per transaction).
 * A missing entry means "not allowed".
 *
 *   select/update/delete : row filter applied to the statement
 *   insert               : check every inserted row must pass
 *   updateCheck          : check every updated row must still pass (defaults to `update`)
 *   anon                 : same keys, for signed-out visitors
 *   anonRequireEq        : signed-out reads must filter one of these columns with eq
 *   protect              : columns only admins may set
 *   always               : extra row filter applied to everyone, admins included
 */

const ME = 'auth.uid()';
const MY_EMAIL = `(SELECT lower(email) FROM public.user_profiles WHERE id = ${ME})`;
const MY_COMPANY = `(SELECT company_id FROM public.user_profiles WHERE id = ${ME})`;
const IS_MANAGER = `EXISTS (SELECT 1 FROM public.user_profiles WHERE id = ${ME} AND role = 'corporate_manager')`;
const IS_STAFF = `EXISTS (SELECT 1 FROM public.user_profiles WHERE id = ${ME} AND role::text IN ('staff'))`;
const MY_PARTNERS = `(SELECT id FROM public.partners WHERE created_by = ${ME})`;
const MY_DRIVER_PROFILES = `(SELECT id FROM public.driver_profiles WHERE user_id = ${ME})`;
const MY_BOOKINGS = `(SELECT id FROM public.bookings WHERE user_id = ${ME})`;

const own = (col) => `{t}.${col} = ${ME}`;
const sameCompany = `{t}.company_id IS NOT NULL AND {t}.company_id = ${MY_COMPANY}`;
const managerOfCompany = `${IS_MANAGER} AND ${sameCompany}`;
const partnerOwned = `{t}.partner_id IN ${MY_PARTNERS}`;
const rw = (cond) => ({ select: cond, insert: cond, update: cond, delete: cond });
const read = (cond) => ({ select: cond });
const or = (...conds) => conds.map((c) => `(${c})`).join(' OR ');

const SECRET_SETTINGS = `{t}.setting_key NOT ILIKE '%paymongo%' AND {t}.setting_key NOT ILIKE '%payment_processor%' AND {t}.setting_key NOT ILIKE '%secret%' AND {t}.setting_key NOT ILIKE '%api_key%'`;

const SERVER_ONLY_SETTINGS = `{t}.setting_key <> 'smtp_mailbox_secret'`;

export const POLICIES = {
  // Staff read the log only with the audit.view privilege (see STAFF_GRANTS).
  admin_audit_logs: { insert: or(own('actor_id'), IS_STAFF) },

  app_settings: {
    select: SECRET_SETTINGS,
    anon: { select: SECRET_SETTINGS },
    // The outgoing mailbox password is only ever read on the server (see src/server/mailer.js).
    always: { select: SERVER_ONLY_SETTINGS, update: SERVER_ONLY_SETTINGS, delete: SERVER_ONLY_SETTINGS },
  },

  booking_approvals: {
    ...rw(or(own('maker_id'), own('approver_id'), managerOfCompany)),
    insert: or(own('maker_id'), managerOfCompany),
  },

  bookings: {
    select: or(
      own('user_id'),
      own('approver_id'),
      `${IS_MANAGER} AND {t}.user_id IN (SELECT id FROM public.user_profiles WHERE company_id = ${MY_COMPANY})`,
      `{t}.id IN (SELECT booking_id FROM public.driver_assignments WHERE driver_id IN ${MY_DRIVER_PROFILES})`,
      `{t}.vehicle_id IN (SELECT vehicle_id FROM public.partner_vehicles WHERE partner_id IN ${MY_PARTNERS})`,
    ),
    insert: or(own('user_id'), '{t}.user_id IS NULL'),
    update: or(
      own('user_id'),
      own('approver_id'),
      `${IS_MANAGER} AND {t}.user_id IN (SELECT id FROM public.user_profiles WHERE company_id = ${MY_COMPANY})`,
    ),
    anon: {
      select: '{t}.is_guest_booking = true',
      insert: '{t}.is_guest_booking = true AND {t}.user_id IS NULL AND {t}.guest_email IS NOT NULL',
    },
    anonRequireEq: ['booking_code', 'id'],
  },

  bulk_bookings: rw(sameCompany),

  cms_pages: { select: '{t}.is_published = true', anon: { select: '{t}.is_published = true' } },

  communications: {
    ...rw(or(own('sender_id'), own('recipient_id'))),
    insert: own('sender_id'),
  },

  companies: { select: 'true', update: `${IS_MANAGER} AND {t}.id = ${MY_COMPANY}` },

  company_employees: {
    ...rw(managerOfCompany),
    select: or(managerOfCompany, `lower({t}.employee_email) = ${MY_EMAIL}`),
  },

  corporate_billing_accounts: read(sameCompany),
  corporate_billing_ledger: read(sameCompany),
  corporate_statements: read(sameCompany),
  corporate_pricing: read(or('{t}.is_active = true', sameCompany)),
  corporate_vehicle_assignments: read(or('{t}.is_active = true', sameCompany)),

  dispute_communications: {
    select: `{t}.dispute_id IN (SELECT id FROM public.payment_disputes WHERE booking_id IN ${MY_BOOKINGS} OR lower(customer_email) = ${MY_EMAIL})`,
    insert: `${own('author_id')} AND {t}.dispute_id IN (SELECT id FROM public.payment_disputes WHERE booking_id IN ${MY_BOOKINGS} OR lower(customer_email) = ${MY_EMAIL})`,
  },

  domain_allowlist: read('true'),

  driver_applications: {
    ...rw(own('user_id')),
    select: or(own('user_id'), `{t}.partner_id IS NOT NULL AND ${partnerOwned}`),
    insert: or(own('user_id'), '{t}.user_id IS NULL'),
    delete: undefined,
    anon: { insert: '{t}.user_id IS NULL' },
  },

  driver_assignments: {
    select: or(
      `{t}.driver_id IN ${MY_DRIVER_PROFILES}`,
      `{t}.driver_id IN (SELECT id FROM public.driver_profiles WHERE partner_id IN ${MY_PARTNERS})`,
      `{t}.booking_id IN ${MY_BOOKINGS}`,
    ),
    update: `{t}.driver_id IN ${MY_DRIVER_PROFILES}`,
  },

  driver_performance: read(`{t}.driver_id IN ${MY_DRIVER_PROFILES}`),

  driver_profiles: {
    ...rw(or(own('user_id'), partnerOwned)),
    delete: partnerOwned,
    protect: ['status'],
  },

  driver_schedules: rw(or(own('driver_id'), `{t}.driver_id IN ${MY_DRIVER_PROFILES}`, partnerOwned)),

  driver_signup_requests: {
    select: or(`lower({t}.email) = ${MY_EMAIL}`, partnerOwned),
    insert: 'true',
    update: or(`lower({t}.email) = ${MY_EMAIL}`, partnerOwned),
    anon: { insert: 'true' },
  },

  email_templates: read('true'),

  favorite_bookings: rw(own('user_id')),

  guest_account_invitations: {
    anon: { select: '{t}.expires_at > now() AND {t}.used_at IS NULL' },
    anonRequireEq: ['invitation_token'],
    select: `lower({t}.guest_email) = ${MY_EMAIL}`,
  },

  identity_links: {},

  membership_benefits: { select: 'true', anon: { select: 'true' } },

  partner_payable_accounts: read(or(own('driver_id'), partnerOwned)),
  partner_payable_ledger: read(
    `{t}.payable_account_id IN (SELECT id FROM public.partner_payable_accounts WHERE driver_id = ${ME} OR partner_id IN ${MY_PARTNERS})`,
  ),

  partner_vehicles: {
    ...rw(partnerOwned),
    select: or(own('assigned_driver_id'), partnerOwned),
  },

  partners: {
    select: or('{t}.is_active = true', own('created_by')),
    insert: own('created_by'),
    update: own('created_by'),
    protect: ['is_active', 'partnership_type', 'commission_rate'],
  },

  payment_disputes: {
    select: or(`{t}.booking_id IN ${MY_BOOKINGS}`, `lower({t}.customer_email) = ${MY_EMAIL}`),
    insert: or(`{t}.booking_id IN ${MY_BOOKINGS}`, `lower({t}.customer_email) = ${MY_EMAIL}`),
    protect: ['status', 'resolved_by', 'resolution_notes', 'resolved_at'],
  },

  points_transactions: read(own('user_id')),

  rate_sheets: { select: '{t}.is_active = true', anon: { select: '{t}.is_active = true' } },
  routes: { select: '{t}.is_active = true', anon: { select: '{t}.is_active = true' } },

  staff_roles: read('true'),

  support_messages: {
    select: `{t}.ticket_id IN (SELECT id FROM public.support_tickets WHERE user_id = ${ME})`,
    insert: `${own('sender_id')} AND {t}.ticket_id IN (SELECT id FROM public.support_tickets WHERE user_id = ${ME})`,
  },

  support_tickets: { select: own('user_id'), insert: own('user_id'), update: own('user_id'), protect: ['assigned_to'] },

  trip_extensions: {
    select: own('user_id'),
    insert: own('user_id'),
    update: `${own('user_id')} AND {t}.payment_status = 'pending'`,
    updateCheck: own('user_id'),
    protect: ['approved_by', 'approved_at', 'status'],
  },

  user_kyc: { ...rw(own('user_id')), protect: ['status', 'reviewed_by', 'reviewed_at', 'review_notes', 'rejection_reason'] },

  user_preferences: rw(own('user_id')),

  user_profiles: {
    select: or(
      `{t}.id = ${ME}`,
      `${IS_MANAGER} AND ${sameCompany}`,
      `{t}.role::text IN ('driver', 'admin', 'super_admin', 'staff')`,
    ),
    insert: `{t}.id = ${ME}`,
    update: `{t}.id = ${ME}`,
    protect: [
      'role', 'company_id', 'is_active', 'is_suspended', 'loyalty_points', 'points_lifetime',
      'membership_tier', 'tier_updated_at', 'staff_role_id', 'created_by_admin', 'notes', 'kyc_status',
      'ai_flagged', 'ai_flag_label', 'ai_flag_reasons', 'ai_flag_confidence', 'ai_flagged_at',
      'is_trusted', 'trusted_note', 'account_status', 'account_status_note', 'account_status_updated_at',
      'account_status_updated_by', 'email', 'ban_status', 'banned_at', 'suspended_until',
    ],
  },

  vehicles: {
    select: 'true',
    insert: own('created_by'),
    update: own('created_by'),
    anon: { select: "{t}.status = 'active'" },
  },
};

/**
 * Database functions callable through the RPC endpoint, and who may call them:
 * 'public', 'authenticated', 'admin', or { staff: [privileges] } meaning admins
 * plus staff holding any of the listed privileges.
 */
export const RPC_POLICIES = {
  get_company_contact_details: 'public',
  get_applicable_rate: 'public',
  get_enabled_payment_methods: 'public',
  submit_driver_application: 'public',
  lookup_driver_application_by_email: 'public',
  is_admin_from_auth: 'public',
  is_admin_from_profile: 'public',
  is_admin_user: 'public',
  get_conversation_id: 'authenticated',
  generate_conversation_id: 'authenticated',
  send_in_app_message: 'authenticated',
  send_communication_message: 'authenticated',
  mark_messages_as_read: 'authenticated',
  redeem_points: 'authenticated',
  get_user_managed_entities: 'authenticated',
  get_booking_with_relations: { staff: ['bookings.view', 'bookings.assign'] },
  admin_create_user_profile: 'admin',
  increment_partner_total_paid: 'admin',
  calculate_membership_tier: 'public',
  generate_booking_code: 'public',
};

/** Arguments that must equal the caller's own profile id unless the caller is an admin. */
export const RPC_SELF_ARGS = {
  send_in_app_message: 'p_sender_id',
  send_communication_message: 'p_sender_id',
  mark_messages_as_read: 'p_user_id',
  redeem_points: 'redeem_user_id',
  get_user_managed_entities: 'user_uuid',
  submit_driver_application: 'p_user_id',
};

// ---------------------------------------------------------------------------
// Staff role privileges
// ---------------------------------------------------------------------------

/*
 * What each staff privilege ("module.action", see src/lib/staffPrivileges.js)
 * unlocks in the data API, on top of the ordinary rules above.
 *
 * Each operation lists grant entries. An entry is either a privilege string or
 *   { any: [privileges], columns?: [...], values?: { column: [allowed] }, cond?: sql }
 *   - any     : the staff role needs at least one of these privileges
 *   - columns : only these columns may be written through this entry (default: all)
 *   - values  : allowed values for specific columns written through this entry
 *   - cond    : rows this entry applies to (default: every row)
 * A write is only allowed through grants if every column it sets is covered by
 * a matching entry; otherwise the ordinary rules (and `protect`) apply.
 */

const NOT_ADMIN_TARGET = `{t}.role::text NOT IN ('admin', 'super_admin', 'superadmin')`;
const NOT_SELF = `{t}.id <> ${ME}`;
const MY_STAFF_ROLE = `(SELECT staff_role_id FROM public.user_profiles WHERE id = ${ME})`;
const ASSIGNABLE_ROLES = ['customer', 'employee', 'staff', 'driver', 'corporate_manager', 'partner', 'partner_fleet', 'partner_fleet_manager'];

const SETTINGS_TABLE = {
  select: ['settings.view'],
  insert: ['settings.create'],
  update: ['settings.edit', { any: ['settings.deactivate'], columns: ['is_active', 'is_published'] }],
  delete: ['settings.deactivate'],
};

export const STAFF_GRANTS = {
  admin_audit_logs: { select: ['audit.view'] },

  app_settings: {
    select: [{ any: ['settings.view'], cond: SECRET_SETTINGS }],
    insert: [{ any: ['settings.create'], cond: SECRET_SETTINGS }],
    update: [{ any: ['settings.edit'], cond: SECRET_SETTINGS }],
  },

  booking_approvals: { select: ['bookings.view'] },

  bookings: {
    select: ['bookings.view', 'bookings.assign', 'reports.view', 'payments.view'],
    insert: ['bookings.create'],
    update: [
      // Edit changes anything except cancelling, which needs the Cancel privilege.
      { any: ['bookings.edit'], values: { status: ['pending', 'confirmed', 'in_progress', 'completed'] } },
      {
        any: ['bookings.cancel'],
        columns: ['status', 'cancel_reason', 'cancelled_at', 'cancelled_by'],
        values: { status: ['cancelled'] },
      },
      {
        any: ['bookings.assign'],
        columns: ['vehicle_id', 'status', 'ops_intervention_note', 'ops_intervened_at'],
        values: { status: ['pending', 'confirmed', 'in_progress', 'completed'] },
      },
      {
        any: ['payments.edit', 'payments.refund'],
        columns: ['payment_status', 'payment_reference', 'payment_method'],
      },
    ],
  },

  bulk_bookings: { select: ['bookings.view'], insert: ['bookings.create'], update: ['bookings.edit'] },

  cms_pages: SETTINGS_TABLE,

  corporate_billing_accounts: { select: ['payments.view', 'reports.view'] },
  corporate_billing_ledger: { select: ['payments.view', 'reports.view'] },
  corporate_statements: { select: ['payments.view', 'reports.view'] },
  corporate_pricing: SETTINGS_TABLE,

  corporate_vehicle_assignments: {
    select: ['fleet.view'],
    insert: ['fleet.assign'],
    update: ['fleet.assign'],
    delete: ['fleet.assign'],
  },

  company_employees: { select: ['users.view'] },

  dispute_communications: { select: ['payments.view'], insert: ['payments.dispute'] },

  domain_allowlist: SETTINGS_TABLE,

  driver_applications: {
    select: ['drivers.view'],
    insert: ['drivers.add'],
    update: [
      'drivers.edit',
      {
        any: ['drivers.approve'],
        columns: [
          'application_status', 'background_check_status', 'approved_at', 'approved_by', 'kyc_status', 'kyc_notes',
          'kyc_verified_at', 'kyc_verified_by', 'document_verification_notes', 'rejection_reason', 'doc_review_statuses',
          'admin_feedback', 'next_action', 'signup_email_sent', 'pending_email_sent', 'doc_request_email_sent',
        ],
      },
    ],
  },

  driver_assignments: {
    select: ['bookings.view', 'bookings.assign', 'drivers.view', 'drivers.assign'],
    insert: ['bookings.assign', 'drivers.assign'],
    update: ['bookings.assign', 'drivers.assign'],
    delete: ['bookings.assign', 'drivers.assign'],
  },

  driver_performance: { select: ['drivers.view', 'reports.view'] },

  driver_profiles: {
    select: ['drivers.view', 'drivers.assign', 'bookings.assign', 'fleet.view'],
    insert: ['drivers.add'],
    update: [
      'drivers.edit',
      { any: ['drivers.approve'], columns: ['is_verified', 'current_status'] },
      { any: ['drivers.deactivate'], columns: ['current_status', 'is_verified'] },
      { any: ['drivers.assign', 'fleet.assign'], columns: ['vehicle_id', 'current_status', 'availability_schedule'] },
    ],
    delete: ['drivers.deactivate'],
  },

  driver_schedules: {
    select: ['drivers.view', 'drivers.assign', 'bookings.assign'],
    insert: ['drivers.edit', 'drivers.assign', 'bookings.assign'],
    update: ['drivers.edit', 'drivers.assign', 'bookings.assign'],
    delete: ['drivers.edit', 'drivers.assign', 'bookings.assign'],
  },

  driver_signup_requests: {
    select: ['drivers.view'],
    update: [
      'drivers.edit',
      { any: ['drivers.approve'], columns: ['status', 'reviewed_by', 'reviewed_at', 'notes'] },
    ],
  },

  email_templates: SETTINGS_TABLE,
  membership_benefits: SETTINGS_TABLE,

  partner_payable_accounts: { select: ['partners.view', 'payments.view'], update: ['payments.edit'] },
  partner_payable_ledger: { select: ['partners.view', 'payments.view'], insert: ['payments.edit'] },

  partner_vehicles: {
    select: ['fleet.view', 'partners.view'],
    insert: ['fleet.add', 'fleet.assign', 'partners.edit'],
    update: ['fleet.edit', 'fleet.assign', 'partners.edit'],
    delete: ['fleet.deactivate', 'partners.edit'],
  },

  partners: {
    select: ['partners.view', 'fleet.view'],
    insert: ['partners.add'],
    update: [
      'partners.edit',
      { any: ['partners.approve'], columns: ['is_active', 'partnership_type', 'commission_rate'] },
      { any: ['partners.deactivate'], columns: ['is_active'] },
    ],
    delete: ['partners.deactivate'],
  },

  payment_disputes: {
    select: ['payments.view'],
    insert: ['payments.dispute'],
    update: ['payments.dispute', 'payments.edit'],
  },

  points_transactions: { select: ['users.view'] },

  rate_sheets: SETTINGS_TABLE,
  routes: SETTINGS_TABLE,

  // Staff can never change the role they hold themselves, or system roles.
  staff_roles: {
    insert: [{ any: ['roles.create'], cond: '{t}.is_system_role IS NOT TRUE' }],
    update: [{ any: ['roles.edit'], cond: `{t}.is_system_role IS NOT TRUE AND {t}.id IS DISTINCT FROM ${MY_STAFF_ROLE}` }],
    delete: [{ any: ['roles.deactivate'], cond: `{t}.is_system_role IS NOT TRUE AND {t}.id IS DISTINCT FROM ${MY_STAFF_ROLE}` }],
  },

  trip_extensions: {
    select: ['bookings.view', 'payments.view'],
    update: ['bookings.edit', 'payments.edit'],
  },

  user_kyc: {
    select: ['users.view', 'drivers.view'],
    update: [
      {
        any: ['drivers.approve', 'users.edit'],
        columns: ['kyc_status', 'reviewed_at', 'reviewed_by', 'rejection_reason', 'notes'],
      },
    ],
  },

  // Staff never edit admin accounts, and never change their own role.
  user_profiles: {
    select: ['users.view', 'drivers.view', 'bookings.view', 'bookings.assign', 'payments.view', 'reports.view', 'audit.view'],
    update: [
      {
        any: ['users.edit'],
        cond: NOT_ADMIN_TARGET,
        columns: [
          'full_name', 'username', 'phone', 'department', 'company_id', 'avatar_url', 'notes', 'kyc_status',
          'ai_flagged', 'ai_flag_label', 'ai_flag_reasons', 'ai_flag_confidence', 'ai_flagged_at', 'is_trusted',
          'trusted_note', 'verification_requested_at',
        ],
      },
      {
        any: ['users.deactivate'],
        cond: `${NOT_ADMIN_TARGET} AND ${NOT_SELF}`,
        columns: [
          'is_active', 'is_suspended', 'account_status', 'account_status_note', 'account_status_updated_at',
          'account_status_updated_by',
        ],
      },
      {
        any: ['users.assign_role'],
        cond: `${NOT_ADMIN_TARGET} AND ${NOT_SELF}`,
        columns: ['role', 'staff_role_id'],
        values: { role: ASSIGNABLE_ROLES },
      },
      { any: ['drivers.approve'], cond: `{t}.role::text = 'driver'`, columns: ['kyc_status'] },
    ],
  },

  vehicles: {
    insert: ['fleet.add'],
    update: ['fleet.edit', { any: ['fleet.deactivate', 'fleet.assign'], columns: ['status'] }],
    delete: ['fleet.deactivate'],
  },
};

/** Columns any granted write may also set. */
export const STAFF_ALWAYS_WRITABLE = ['updated_at', 'updated_by'];
