import { UserRole } from '../types';

/**
 * RBAC identifiers (stable IDs; not display labels).
 *
 * IMPORTANT:
 * - RBAC keys must stay stable. UI labels can be renamed freely.
 * - Use internal tab/sub-tab keys only (e.g. `staging`, not "Comp Out").
 */
export const ROLES = {
  ADMIN: 'ADMIN',
  FULFILMENT: 'FULFILMENT',
  MANUFACTURING_MANAGER: 'MANUFACTURING_MANAGER',
  QC: 'QC',
  INVENTORY_MANAGER: 'INVENTORY_MANAGER',
  WHOLE_VIEWER: 'WHOLE_VIEWER',
  PRODUCT_LEADER: 'PRODUCT_LEADER',
  INVENTORY_VIEWER: 'INVENTORY_VIEWER',
} as const;

export const ACTION_KEYS = {
  canReleaseQuarantine: 'canReleaseQuarantine',
} as const;

export type AppTabId = 'master' | 'inventory' | 'manufacturing' | 'bpr' | 'settings';
export type PermissionLevel = 'none' | 'view' | 'edit';
export type ActionKey = keyof typeof ACTION_KEYS;

type ActionPermissions = Record<ActionKey, boolean>;
type TabAccessConfig = Record<AppTabId, PermissionLevel>;
type SubTabAccessConfig = Record<AppTabId, Record<string, PermissionLevel>>;

export interface RoleAccessConfig {
  tabs: TabAccessConfig;
  subTabs: SubTabAccessConfig;
  actions: ActionPermissions;
}

export interface AccessPolicyRowInput {
  id?: string;
  email?: string;
  role?: string;
  tabs?: unknown;
  subTabs?: unknown;
  actions?: unknown;
  updatedBy?: string;
  updatedAt?: string;
}

export interface RuntimeAccessPolicyEntry {
  id: string;
  email: string;
  role: UserRole | null;
  tabs: Partial<Record<AppTabId, PermissionLevel>>;
  subTabs: Partial<Record<AppTabId, Record<string, PermissionLevel>>>;
  actions: Partial<ActionPermissions>;
  updatedBy?: string;
  updatedAt?: string;
}

/**
 * Stable sub-tab keys used by RBAC checks.
 * Note: these are internal IDs, not UI display names.
 */
export const SUBTAB_KEYS = {
  master: ['raw_components', 'finished_products'],
  inventory: ['overview', 'po_summary', 'history', 'goods_in', 'staging', 'product_in', 'dispatch'],
  manufacturing: ['alert_lines', 'safety_stock', 'budgeting', 'manufacturing_scheduling', 'costing'],
  bpr: ['main'],
  settings: ['main'],
} as const;

/**
 * Display labels for top-level tabs and sub-tabs shown in admin tooling.
 * Keep these aligned with the live navigation labels used by the app.
 */
export const APP_TAB_LABELS: Record<AppTabId, string> = {
  master: 'Master Data',
  inventory: 'Inventory Manager',
  manufacturing: 'Manufacturing Planning',
  bpr: 'Batch Records',
  settings: 'Settings',
};

export const SUBTAB_LABELS: Record<AppTabId, Record<string, string>> = {
  master: {
    raw_components: 'Raw Components',
    finished_products: 'Finished Products',
  },
  inventory: {
    overview: 'Overview',
    po_summary: 'PO Summary',
    history: 'History',
    goods_in: 'Comp In',
    staging: 'Comp Out',
    product_in: 'Product In',
    dispatch: 'Product Out',
  },
  manufacturing: {
    alert_lines: 'Alerting',
    safety_stock: 'Safety Stock',
    budgeting: 'Budgeting (Long term)',
    manufacturing_scheduling: 'Scheduling (Mid Term)',
    costing: 'Costing (Exploratory)',
  },
  bpr: {
    main: 'Batch Production Records',
  },
  settings: {
    main: 'General System Settings',
  },
};

/**
 * Safest default role for unmapped users.
 * Chosen role: INVENTORY_VIEWER (only overview + PO summary, view-only).
 */
export const DEFAULT_UNMAPPED_ROLE: UserRole = 'INVENTORY_VIEWER';

/**
 * Legacy static email -> role mapping.
 *
 * Intentionally left empty to avoid conflicts with backend-managed
 * `access_control_policy` rows. Role assignment should be managed by
 * the admin Access Control UI and persisted in the backend spreadsheet.
 */
export const USER_ROLES: Record<string, UserRole> = {};

/**
 * Single source of truth for RBAC behavior.
 *
 * How to add a role:
 * 1) Add the new role ID to `ROLES` + `UserRole` (in types.ts).
 * 2) Add one entry here in `ROLE_ACCESS_CONFIG` (tabs/subTabs/actions).
 * 3) Optionally map email(s) in `USER_ROLES`.
 */
export const ROLE_ACCESS_CONFIG: Record<UserRole, RoleAccessConfig> = {
  ADMIN: {
    tabs: {
      master: 'edit',
      inventory: 'edit',
      manufacturing: 'edit',
      bpr: 'edit',
      settings: 'edit',
    },
    subTabs: {
      master: {
        raw_components: 'edit',
        finished_products: 'edit',
      },
      inventory: {
        overview: 'edit',
        po_summary: 'edit',
        history: 'edit',
        goods_in: 'edit',
        staging: 'edit',
        product_in: 'edit',
        dispatch: 'edit',
      },
      manufacturing: {
        alert_lines: 'edit',
        safety_stock: 'edit',
        budgeting: 'edit',
        manufacturing_scheduling: 'edit',
        costing: 'edit',
      },
      bpr: {
        main: 'edit',
      },
      settings: {
        main: 'edit',
      },
    },
    actions: {
      canReleaseQuarantine: true,
    },
  },

  FULFILMENT: {
    tabs: {
      master: 'none',
      inventory: 'edit',
      manufacturing: 'none',
      bpr: 'none',
      settings: 'none',
    },
    subTabs: {
      master: {
        raw_components: 'none',
        finished_products: 'none',
      },
      inventory: {
        overview: 'none',
        po_summary: 'none',
        history: 'none',
        goods_in: 'none',
        staging: 'edit',
        product_in: 'none',
        dispatch: 'none',
      },
      manufacturing: {
        alert_lines: 'none',
        safety_stock: 'none',
        budgeting: 'none',
        manufacturing_scheduling: 'none',
        costing: 'none',
      },
      bpr: {
        main: 'none',
      },
      settings: {
        main: 'none',
      },
    },
    actions: {
      canReleaseQuarantine: false,
    },
  },

  MANUFACTURING_MANAGER: {
    tabs: {
      master: 'none',
      inventory: 'edit',
      manufacturing: 'none',
      bpr: 'view',
      settings: 'none',
    },
    subTabs: {
      master: {
        raw_components: 'none',
        finished_products: 'none',
      },
      inventory: {
        overview: 'none',
        po_summary: 'none',
        history: 'none',
        goods_in: 'none',
        staging: 'edit',
        product_in: 'none',
        dispatch: 'none',
      },
      manufacturing: {
        alert_lines: 'none',
        safety_stock: 'none',
        budgeting: 'none',
        manufacturing_scheduling: 'none',
        costing: 'none',
      },
      bpr: {
        main: 'view',
      },
      settings: {
        main: 'none',
      },
    },
    actions: {
      canReleaseQuarantine: false,
    },
  },

  QC: {
    tabs: {
      master: 'none',
      inventory: 'edit',
      manufacturing: 'none',
      bpr: 'none',
      settings: 'none',
    },
    subTabs: {
      master: {
        raw_components: 'none',
        finished_products: 'none',
      },
      inventory: {
        overview: 'view',
        po_summary: 'view',
        history: 'view',
        goods_in: 'edit',
        staging: 'view',
        product_in: 'edit',
        dispatch: 'view',
      },
      manufacturing: {
        alert_lines: 'none',
        safety_stock: 'none',
        budgeting: 'none',
        manufacturing_scheduling: 'none',
        costing: 'none',
      },
      bpr: {
        main: 'none',
      },
      settings: {
        main: 'none',
      },
    },
    actions: {
      canReleaseQuarantine: true,
    },
  },

  INVENTORY_MANAGER: {
    tabs: {
      master: 'none',
      inventory: 'edit',
      manufacturing: 'none',
      bpr: 'none',
      settings: 'none',
    },
    subTabs: {
      master: {
        raw_components: 'none',
        finished_products: 'none',
      },
      inventory: {
        overview: 'edit',
        po_summary: 'edit',
        history: 'edit',
        goods_in: 'edit',
        staging: 'edit',
        product_in: 'edit',
        dispatch: 'edit',
      },
      manufacturing: {
        alert_lines: 'none',
        safety_stock: 'none',
        budgeting: 'none',
        manufacturing_scheduling: 'none',
        costing: 'none',
      },
      bpr: {
        main: 'none',
      },
      settings: {
        main: 'none',
      },
    },
    actions: {
      canReleaseQuarantine: true,
    },
  },

  WHOLE_VIEWER: {
    tabs: {
      master: 'view',
      inventory: 'view',
      manufacturing: 'view',
      bpr: 'view',
      settings: 'view',
    },
    subTabs: {
      master: {
        raw_components: 'view',
        finished_products: 'view',
      },
      inventory: {
        overview: 'view',
        po_summary: 'view',
        history: 'view',
        goods_in: 'view',
        staging: 'view',
        product_in: 'view',
        dispatch: 'view',
      },
      manufacturing: {
        alert_lines: 'view',
        safety_stock: 'view',
        budgeting: 'view',
        manufacturing_scheduling: 'view',
        costing: 'view',
      },
      bpr: {
        main: 'view',
      },
      settings: {
        main: 'edit',
      },
    },
    actions: {
      canReleaseQuarantine: false,
    },
  },

  PRODUCT_LEADER: {
    tabs: {
      master: 'view',
      inventory: 'view',
      manufacturing: 'edit',
      bpr: 'view',
      settings: 'view',
    },
    subTabs: {
      master: {
        raw_components: 'view',
        finished_products: 'view',
      },
      inventory: {
        overview: 'view',
        po_summary: 'view',
        history: 'view',
        goods_in: 'view',
        staging: 'view',
        product_in: 'view',
        dispatch: 'view',
      },
      manufacturing: {
        alert_lines: 'edit',
        safety_stock: 'edit',
        budgeting: 'edit',
        manufacturing_scheduling: 'edit',
        costing: 'edit',
      },
      bpr: {
        main: 'view',
      },
      settings: {
        main: 'view',
      },
    },
    actions: {
      canReleaseQuarantine: false,
    },
  },

  INVENTORY_VIEWER: {
    tabs: {
      master: 'none',
      inventory: 'view',
      manufacturing: 'none',
      bpr: 'none',
      settings: 'edit',
    },
    subTabs: {
      master: {
        raw_components: 'none',
        finished_products: 'none',
      },
      inventory: {
        overview: 'view',
        po_summary: 'view',
        history: 'none',
        goods_in: 'none',
        staging: 'none',
        product_in: 'none',
        dispatch: 'none',
      },
      manufacturing: {
        alert_lines: 'none',
        safety_stock: 'none',
        budgeting: 'none',
        manufacturing_scheduling: 'none',
        costing: 'none',
      },
      bpr: {
        main: 'none',
      },
      settings: {
        main: 'edit',
      },
    },
    actions: {
      canReleaseQuarantine: false,
    },
  },
};

const DATA_SCOPE_TAB_RULES = {
  bom: [
    { tabId: 'master', subTabId: 'finished_products' },
    { tabId: 'manufacturing', subTabId: 'manufacturing_scheduling' },
    { tabId: 'manufacturing', subTabId: 'costing' },
    { tabId: 'manufacturing', subTabId: 'budgeting' },
    { tabId: 'bpr', subTabId: 'main' },
  ],
  transactions: [
    { tabId: 'inventory', subTabId: 'overview' },
    { tabId: 'inventory', subTabId: 'po_summary' },
    { tabId: 'inventory', subTabId: 'history' },
    { tabId: 'inventory', subTabId: 'goods_in' },
    { tabId: 'inventory', subTabId: 'staging' },
    { tabId: 'inventory', subTabId: 'product_in' },
    { tabId: 'inventory', subTabId: 'dispatch' },
    { tabId: 'manufacturing', subTabId: 'manufacturing_scheduling' },
    { tabId: 'manufacturing', subTabId: 'costing' },
    { tabId: 'manufacturing', subTabId: 'budgeting' },
    { tabId: 'manufacturing', subTabId: 'alert_lines' },
    { tabId: 'manufacturing', subTabId: 'safety_stock' },
    { tabId: 'bpr', subTabId: 'main' },
  ],
  rawPrices: [
    { tabId: 'inventory', subTabId: 'overview' },
    { tabId: 'inventory', subTabId: 'po_summary' },
    { tabId: 'inventory', subTabId: 'history' },
    { tabId: 'inventory', subTabId: 'goods_in' },
    { tabId: 'inventory', subTabId: 'staging' },
    { tabId: 'inventory', subTabId: 'product_in' },
    { tabId: 'inventory', subTabId: 'dispatch' },
    { tabId: 'manufacturing', subTabId: 'costing' },
    { tabId: 'manufacturing', subTabId: 'budgeting' },
    { tabId: 'bpr', subTabId: 'main' },
  ],
} as const;

export const APP_TAB_IDS: readonly AppTabId[] = ['master', 'inventory', 'manufacturing', 'bpr', 'settings'];

const normalizeEmail = (email: string | null | undefined): string => {
  return String(email || '').toLowerCase().trim();
};

const PERMISSION_VALUES: readonly PermissionLevel[] = ['none', 'view', 'edit'];

const normalizePermission = (value: unknown): PermissionLevel => {
  const normalized = String(value || '').toLowerCase().trim() as PermissionLevel;
  return PERMISSION_VALUES.includes(normalized) ? normalized : 'none';
};

const ensureObject = <T extends Record<string, unknown>>(value: unknown): T => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as T;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return {} as T;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
    } catch {
      return {} as T;
    }
  }
  return {} as T;
};

const deepCloneRoleAccessConfig = (config: RoleAccessConfig): RoleAccessConfig => {
  return {
    tabs: { ...config.tabs },
    subTabs: {
      master: { ...config.subTabs.master },
      inventory: { ...config.subTabs.inventory },
      manufacturing: { ...config.subTabs.manufacturing },
      bpr: { ...config.subTabs.bpr },
      settings: { ...config.subTabs.settings },
    },
    actions: { ...config.actions },
  };
};

const resolveEmailFromInput = (userEmailOrUserObj: string | { email?: string | null } | null | undefined): string => {
  if (typeof userEmailOrUserObj === 'string') return normalizeEmail(userEmailOrUserObj);
  if (!userEmailOrUserObj || typeof userEmailOrUserObj !== 'object') return '';
  return normalizeEmail(userEmailOrUserObj.email);
};

const isKnownTabId = (value: string): value is AppTabId => {
  return (APP_TAB_IDS as readonly string[]).includes(value);
};

const hasPermission = (permission: PermissionLevel): boolean => permission === 'view' || permission === 'edit';
const hasAnyViewSubTabPermission = (subTabs: Record<string, PermissionLevel> | undefined): boolean => {
  return Object.values(subTabs || {}).some((permission) => hasPermission(permission));
};
const hasAnyEditSubTabPermission = (subTabs: Record<string, PermissionLevel> | undefined): boolean => {
  return Object.values(subTabs || {}).some((permission) => permission === 'edit');
};

let runtimeAccessPolicyByEmail: Record<string, RuntimeAccessPolicyEntry> = {};

const getPolicyShape = () => {
  const roleIds = new Set<UserRole>(Object.keys(ROLE_ACCESS_CONFIG) as UserRole[]);
  const tabIds = new Set<AppTabId>(APP_TAB_IDS);
  const subTabsByTab: Record<AppTabId, Set<string>> = {
    master: new Set<string>(SUBTAB_KEYS.master),
    inventory: new Set<string>(SUBTAB_KEYS.inventory),
    manufacturing: new Set<string>(SUBTAB_KEYS.manufacturing),
    bpr: new Set<string>(SUBTAB_KEYS.bpr),
    settings: new Set<string>(SUBTAB_KEYS.settings),
  };
  const actionKeys = new Set<ActionKey>(Object.keys(ACTION_KEYS) as ActionKey[]);

  return { roleIds, tabIds, subTabsByTab, actionKeys };
};

const normalizeRuntimeEntry = (input: AccessPolicyRowInput): RuntimeAccessPolicyEntry | null => {
  const { roleIds, tabIds, subTabsByTab, actionKeys } = getPolicyShape();
  const email = normalizeEmail(input.email || input.id);
  if (!email) return null;

  const candidateRole = String(input.role || '').toUpperCase().trim() as UserRole;
  const role = roleIds.has(candidateRole) ? candidateRole : null;

  const tabsRaw = ensureObject<Record<string, unknown>>(input.tabs);
  const tabs: Partial<Record<AppTabId, PermissionLevel>> = {};
  Object.entries(tabsRaw).forEach(([tabId, value]) => {
    if (!isKnownTabId(tabId) || !tabIds.has(tabId)) return;
    tabs[tabId] = normalizePermission(value);
  });

  const subTabsRaw = ensureObject<Record<string, unknown>>(input.subTabs);
  const subTabs: Partial<Record<AppTabId, Record<string, PermissionLevel>>> = {};
  Object.entries(subTabsRaw).forEach(([tabId, rawSubTabConfig]) => {
    if (!isKnownTabId(tabId)) return;
    const allowedSubTabs = subTabsByTab[tabId];
    if (!allowedSubTabs) return;
    const rawSubTabs = ensureObject<Record<string, unknown>>(rawSubTabConfig);
    const nextSubTabs: Record<string, PermissionLevel> = {};
    Object.entries(rawSubTabs).forEach(([subTabId, permission]) => {
      if (!allowedSubTabs.has(subTabId)) return;
      nextSubTabs[subTabId] = normalizePermission(permission);
    });
    if (Object.keys(nextSubTabs).length > 0) {
      subTabs[tabId] = nextSubTabs;
    }
  });

  const actionsRaw = ensureObject<Record<string, unknown>>(input.actions);
  const actions: Partial<ActionPermissions> = {};
  Object.entries(actionsRaw).forEach(([actionKey, value]) => {
    if (!actionKeys.has(actionKey as ActionKey)) return;
    actions[actionKey as ActionKey] = Boolean(value);
  });

  return {
    id: String(input.id || email).trim() || email,
    email,
    role,
    tabs,
    subTabs,
    actions,
    updatedBy: String(input.updatedBy || '').trim() || undefined,
    updatedAt: String(input.updatedAt || '').trim() || undefined,
  };
};

export const setRuntimeAccessPolicyRows = (rows: AccessPolicyRowInput[] | null | undefined): RuntimeAccessPolicyEntry[] => {
  const nextPolicyByEmail: Record<string, RuntimeAccessPolicyEntry> = {};
  (rows || []).forEach((row) => {
    const normalized = normalizeRuntimeEntry(row || {});
    if (!normalized) return;
    nextPolicyByEmail[normalized.email] = normalized;
  });
  runtimeAccessPolicyByEmail = nextPolicyByEmail;
  return Object.values(runtimeAccessPolicyByEmail);
};

export const clearRuntimeAccessPolicyRows = (): void => {
  runtimeAccessPolicyByEmail = {};
};

export const getRuntimeAccessPolicyRows = (): RuntimeAccessPolicyEntry[] => {
  return Object.values(runtimeAccessPolicyByEmail).map((entry) => ({
    ...entry,
    tabs: { ...entry.tabs },
    subTabs: Object.fromEntries(
      Object.entries(entry.subTabs || {}).map(([tabId, value]) => [tabId, { ...(value || {}) }]),
    ) as Partial<Record<AppTabId, Record<string, PermissionLevel>>>,
    actions: { ...entry.actions },
  }));
};

const getRuntimeAccessEntry = (email?: string | null): RuntimeAccessPolicyEntry | null => {
  if (!email) return null;
  return runtimeAccessPolicyByEmail[normalizeEmail(email)] || null;
};

const mergeRuntimeOverrides = (baseConfig: RoleAccessConfig, entry: RuntimeAccessPolicyEntry | null): RoleAccessConfig => {
  if (!entry) return baseConfig;
  const merged = deepCloneRoleAccessConfig(baseConfig);

  Object.entries(entry.tabs || {}).forEach(([tabId, permission]) => {
    if (!isKnownTabId(tabId)) return;
    merged.tabs[tabId] = normalizePermission(permission);
  });

  Object.entries(entry.subTabs || {}).forEach(([tabId, subTabConfig]) => {
    if (!isKnownTabId(tabId)) return;
    const target = merged.subTabs[tabId];
    if (!target) return;
    Object.entries(subTabConfig || {}).forEach(([subTabId, permission]) => {
      if (!(subTabId in target)) return;
      target[subTabId] = normalizePermission(permission);
    });
  });

  Object.entries(entry.actions || {}).forEach(([actionKey, value]) => {
    if (!(actionKey in merged.actions)) return;
    merged.actions[actionKey as ActionKey] = Boolean(value);
  });

  return merged;
};

const getEffectiveRoleForEmail = (email: string): UserRole => {
  const runtimeEntry = getRuntimeAccessEntry(email);
  if (runtimeEntry?.role) return runtimeEntry.role;
  return USER_ROLES[email] || DEFAULT_UNMAPPED_ROLE;
};

export const getEffectiveRoleAccessConfig = (role: UserRole, userEmail?: string | null): RoleAccessConfig => {
  const runtimeEntry = getRuntimeAccessEntry(userEmail || null);
  const effectiveRole = runtimeEntry?.role || role;
  const baseConfig = ROLE_ACCESS_CONFIG[effectiveRole] || ROLE_ACCESS_CONFIG[role];
  return mergeRuntimeOverrides(baseConfig, runtimeEntry);
};

export const getRoleAccessTemplate = (role: UserRole): RoleAccessConfig => {
  return deepCloneRoleAccessConfig(ROLE_ACCESS_CONFIG[role]);
};

/**
 * Returns mapped role or safest default role for unmapped users.
 */
export const getUserRole = (userEmailOrUserObj: string | { email?: string | null } | null | undefined): UserRole => {
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  return getEffectiveRoleForEmail(cleanEmail);
};

/**
 * Any authenticated user with a non-empty email is allowed in.
 * Unmapped users receive DEFAULT_UNMAPPED_ROLE.
 */
export const isUserAllowed = (email: string): boolean => {
  return normalizeEmail(email).length > 0;
};

/**
 * Returns top-level tabs that are visible to a role.
 */
export const getAllowedTabs = (
  role: UserRole,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): string[] => {
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  const config = getEffectiveRoleAccessConfig(role, cleanEmail);
  if (!config) return [];
  return APP_TAB_IDS.filter((tabId) => {
    return hasPermission(config.tabs[tabId]) || hasAnyViewSubTabPermission(config.subTabs?.[tabId]);
  });
};

export const getAllowedTabsForUser = (
  role: UserRole,
  userEmailOrUserObj: string | { email?: string | null } | null | undefined,
): string[] => {
  return getAllowedTabs(role, userEmailOrUserObj);
};

export const canAccessTab = (
  role: UserRole | null | undefined,
  tabKey: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role || !isKnownTabId(tabKey)) return false;
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  const config = getEffectiveRoleAccessConfig(role, cleanEmail);
  return hasPermission(config.tabs[tabKey]) || hasAnyViewSubTabPermission(config.subTabs?.[tabKey]);
};

/**
 * Backward-compatible alias.
 */
export const canViewTab = (
  role: UserRole | null | undefined,
  tabId: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  return canAccessTab(role, tabId, userEmailOrUserObj);
};

/**
 * Top-level tab edit check.
 */
export const canEditTab = (
  role: UserRole | null | undefined,
  tabId: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role || !isKnownTabId(tabId)) return false;
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  const config = getEffectiveRoleAccessConfig(role, cleanEmail);
  return config.tabs[tabId] === 'edit' || hasAnyEditSubTabPermission(config.subTabs?.[tabId]);
};

export const getSubTabPermission = (
  role: UserRole | null,
  tabId: AppTabId,
  subTabId: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): PermissionLevel => {
  if (!role || !subTabId) return 'none';
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  const subTabPermissions = getEffectiveRoleAccessConfig(role, cleanEmail)?.subTabs?.[tabId];
  if (!subTabPermissions) return 'none';
  return subTabPermissions[subTabId] || 'none';
};

export const canEditSubTab = (
  role: UserRole | null,
  tabId: AppTabId,
  subTabId: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  return getSubTabPermission(role, tabId, subTabId, userEmailOrUserObj) === 'edit';
};

export const canViewSubTab = (
  role: UserRole | null,
  tabId: AppTabId,
  subTabId: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  return hasPermission(getSubTabPermission(role, tabId, subTabId, userEmailOrUserObj));
};

export const getAllowedSubTabs = (
  role: UserRole | null,
  tabId: AppTabId,
  subTabIds: readonly string[],
  userEmailOrUserObj?: string | { email?: string | null } | null,
): string[] => {
  return subTabIds.filter((subTabId) => canViewSubTab(role, tabId, subTabId, userEmailOrUserObj));
};

export const canPerform = (
  role: UserRole | null | undefined,
  actionKey: string,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role) return false;
  if (!(actionKey in ACTION_KEYS)) return false;
  const cleanEmail = resolveEmailFromInput(userEmailOrUserObj);
  return Boolean(getEffectiveRoleAccessConfig(role, cleanEmail).actions[actionKey as ActionKey]);
};

const canViewAnyTab = (
  role: UserRole | null,
  tabIds: readonly string[],
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role) return false;
  return tabIds.some((tabId) => canAccessTab(role, tabId, userEmailOrUserObj));
};

const canViewAnyScope = (
  role: UserRole | null,
  scopeRules: readonly { tabId: AppTabId; subTabId: string }[],
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role) return false;
  return scopeRules.some(({ tabId, subTabId }) => canViewSubTab(role, tabId, subTabId, userEmailOrUserObj));
};

export const canAccessBomData = (
  role: UserRole | null,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  return canViewAnyScope(role, DATA_SCOPE_TAB_RULES.bom, userEmailOrUserObj);
};

export const canAccessTransactionData = (
  role: UserRole | null,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  if (!role) return false;
  if (canViewAnyTab(role, ['inventory', 'bpr', 'manufacturing'], userEmailOrUserObj)) {
    return canViewAnyScope(role, DATA_SCOPE_TAB_RULES.transactions, userEmailOrUserObj);
  }
  return false;
};

export const canAccessRawPriceData = (
  role: UserRole | null,
  userEmailOrUserObj?: string | { email?: string | null } | null,
): boolean => {
  return canViewAnyScope(role, DATA_SCOPE_TAB_RULES.rawPrices, userEmailOrUserObj);
};

/*
TEST CHECKLIST
- Login as ADMIN: all tabs visible + editable; release buttons enabled.
- Login as FULFILMENT: only Comp Out visible; can select items; release buttons in Unreleased/Active Quarantine are disabled/hidden.
- Login as INVENTORY_VIEWER: only Overview + PO Summary visible; cannot edit.
- Login as PRODUCT_LEADER: can edit Manufacturing Planning only; elsewhere view-only.
- Unmapped user: defaults to safest view-only role; no edit actions available.
*/
