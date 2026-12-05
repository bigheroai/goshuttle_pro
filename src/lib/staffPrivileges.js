/*
 * Staff privilege model, shared by the browser (Role Management, Staff
 * Dashboard, admin screens) and the server (data API enforcement).
 *
 * A staff role stores privileges as { module: { action: boolean } }, e.g.
 * { bookings: { view: true, assign: true } }. Admins and super admins always
 * have every privilege; other non-staff accounts have none.
 */

export const PRIVILEGE_DEFINITIONS = [
  {
    key: 'users',
    label: 'Manage Users',
    icon: 'Users',
    description: 'User account management',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'add', label: 'Add' },
      { key: 'edit', label: 'Edit' },
      { key: 'deactivate', label: 'Deactivate' },
      { key: 'assign_role', label: 'Assign Role' },
    ],
  },
  {
    key: 'drivers',
    label: 'Manage Drivers',
    icon: 'UserCheck',
    description: 'Driver KYC and applications',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'add', label: 'Add' },
      { key: 'edit', label: 'Edit' },
      { key: 'approve', label: 'Approve' },
      { key: 'deactivate', label: 'Deactivate' },
      { key: 'assign', label: 'Assign' },
    ],
  },
  {
    key: 'bookings',
    label: 'Manage Bookings',
    icon: 'Calendar',
    description: 'Booking operations',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Create' },
      { key: 'edit', label: 'Edit' },
      { key: 'cancel', label: 'Cancel' },
      { key: 'assign', label: 'Assign' },
    ],
  },
  {
    key: 'fleet',
    label: 'Manage Fleet',
    icon: 'Car',
    description: 'Vehicle management',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'add', label: 'Add' },
      { key: 'edit', label: 'Edit' },
      { key: 'deactivate', label: 'Deactivate' },
      { key: 'assign', label: 'Assign' },
    ],
  },
  {
    key: 'partners',
    label: 'Manage Partners',
    icon: 'Handshake',
    description: 'Fleet partner management',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'add', label: 'Add' },
      { key: 'edit', label: 'Edit' },
      { key: 'deactivate', label: 'Deactivate' },
      { key: 'approve', label: 'Approve' },
    ],
  },
  {
    key: 'payments',
    label: 'Manage Payments',
    icon: 'CreditCard',
    description: 'Transactions and disputes',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'edit', label: 'Edit' },
      { key: 'refund', label: 'Refund' },
      { key: 'dispute', label: 'Dispute' },
    ],
  },
  {
    key: 'settings',
    label: 'Manage Settings',
    icon: 'Settings',
    description: 'App settings, rates, routes',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'edit', label: 'Edit' },
      { key: 'create', label: 'Create' },
      { key: 'deactivate', label: 'Deactivate' },
    ],
  },
  {
    key: 'reports',
    label: 'View Reports',
    icon: 'BarChart2',
    description: 'Revenue charts and analytics',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'export', label: 'Export' },
    ],
  },
  {
    key: 'roles',
    label: 'Manage Roles',
    icon: 'Shield',
    description: 'Staff roles and privileges',
    actions: [
      { key: 'view', label: 'View' },
      { key: 'create', label: 'Create' },
      { key: 'edit', label: 'Edit' },
      { key: 'deactivate', label: 'Delete' },
    ],
  },
  {
    key: 'audit',
    label: 'Audit Panel',
    icon: 'ScrollText',
    description: 'Admin and staff activity log',
    actions: [{ key: 'view', label: 'View' }],
  },
];

const LEGACY_KEYS = {
  manage_users: 'users',
  manage_drivers: 'drivers',
  manage_bookings: 'bookings',
  manage_fleet: 'fleet',
  manage_partners: 'partners',
  manage_payments: 'payments',
  manage_settings: 'settings',
  view_reports: 'reports',
  manage_roles: 'roles',
  view_audit: 'audit',
};

export const defaultPrivileges = () =>
  Object.fromEntries(
    PRIVILEGE_DEFINITIONS.map((p) => [p.key, Object.fromEntries(p.actions.map((a) => [a.key, false]))]),
  );

const allActions = (moduleKey) =>
  Object.fromEntries((PRIVILEGE_DEFINITIONS.find((p) => p.key === moduleKey)?.actions || []).map((a) => [a.key, true]));

/**
 * Converts whatever is stored in staff_roles.privileges (nested object,
 * legacy flat booleans, or a JSON string) into the full nested shape with
 * every module and action present.
 */
export function normalizePrivileges(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  const result = defaultPrivileges();
  if (!value || typeof value !== 'object') return result;

  for (const def of PRIVILEGE_DEFINITIONS) {
    const stored = value[def.key];
    if (stored === true) result[def.key] = allActions(def.key);
    else if (stored && typeof stored === 'object') {
      for (const action of def.actions) result[def.key][action.key] = stored[action.key] === true;
    }
  }
  for (const [legacy, moduleKey] of Object.entries(LEGACY_KEYS)) {
    if (value[legacy] === true) result[moduleKey] = allActions(moduleKey);
  }
  return result;
}

/** Flattens privileges into a Set of "module.action" strings. */
export function privilegeSet(raw) {
  const normalized = normalizePrivileges(raw);
  const set = new Set();
  for (const [moduleKey, actions] of Object.entries(normalized)) {
    for (const [action, on] of Object.entries(actions)) if (on) set.add(`${moduleKey}.${action}`);
  }
  return set;
}

export function countPrivileges(raw) {
  return privilegeSet(raw).size;
}

export const TOTAL_ACTIONS = PRIVILEGE_DEFINITIONS.reduce((t, p) => t + p.actions.length, 0);

/** True when the normalized privileges allow module.action. */
export function hasPrivilege(privileges, moduleKey, action = 'view') {
  return !!privileges?.[moduleKey]?.[action];
}

/** Turns a free-form role name into the stored snake_case form. */
export const formatRoleName = (name) =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
