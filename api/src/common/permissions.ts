/** Permission catalog for the foundation. Later modules append their own codes. */
export const PERMISSIONS: Record<string, string> = {
  'org.branches.read': 'View branches',
  'org.branches.manage': 'Create/edit branches',
  'org.departments.read': 'View departments',
  'org.departments.manage': 'Create/edit departments',
  'identity.users.read': 'View users',
  'identity.users.create': 'Create users',
  'identity.users.suspend': 'Suspend/reactivate users',
  'identity.roles.request': 'Request a role assignment (needs approval)',
  'identity.roles.approve': 'Approve role assignments',
  'identity.mfa.reset': 'Reset two-step verification for a user who lost their device',
  'settings.read': 'View company settings',
  'settings.manage': 'Change company settings',
  'merchants.read': 'View merchants',
  'merchants.decide': 'Approve, reject or suspend merchants',
  'catalog.categories.manage': 'Manage marketplace categories',
  'orders.read': 'View all orders',
  'orders.manage': 'Cancel/intervene on orders (reason required)',
  'audit.read': 'Read audit log',
  'approvals.read': 'View approval requests',
  'approvals.approve.l1': 'Approve at level 1',
  'approvals.approve.l2': 'Approve at level 2',
};

/** Default roles. Numbers/limits are proposals to be confirmed by management. */
export const DEFAULT_ROLES: Record<string, { name: string; permissions: string[] }> = {
  ceo: { name: 'CEO', permissions: Object.keys(PERMISSIONS) },
  branch_manager: {
    name: 'Branch manager',
    permissions: ['org.branches.read', 'org.departments.read', 'org.departments.manage', 'identity.users.read', 'identity.roles.request', 'approvals.read', 'approvals.approve.l1'],
  },
  hr: { name: 'HR', permissions: ['org.branches.read', 'org.departments.read', 'identity.users.read', 'identity.users.create', 'identity.roles.request'] },
  operations: { name: 'Operations', permissions: ['merchants.read', 'merchants.decide', 'catalog.categories.manage', 'orders.read', 'orders.manage'] },
  internal_auditor: { name: 'Internal auditor', permissions: ['org.branches.read', 'org.departments.read', 'identity.users.read', 'audit.read', 'approvals.read', 'merchants.read', 'orders.read'] },
  it_admin: { name: 'IT administrator', permissions: ['identity.mfa.reset', 'identity.users.read', 'identity.users.create', 'identity.users.suspend', 'identity.roles.request'] },
};
