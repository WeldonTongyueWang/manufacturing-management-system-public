import fs from 'fs';
import path from 'path';

const accessControlPath = path.resolve(process.cwd(), 'config', 'accessControl.ts');

let cache = {
  mtimeMs: 0,
  userRoles: {},
  roleAccessConfig: {},
};

let runtimeAccessPolicyByEmail = {};
let runtimeAccessPolicyRows = [];

const stripComments = (src) => {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
};

const extractObjectLiteral = (source, constName) => {
  const marker = `export const ${constName}`;
  const start = source.indexOf(marker);
  if (start === -1) return null;

  const eqIndex = source.indexOf('=', start);
  if (eqIndex === -1) return null;

  const firstBrace = source.indexOf('{', eqIndex);
  if (firstBrace === -1) return null;

  let i = firstBrace;
  let depth = 0;
  let inString = false;
  let quote = '';
  let escaped = false;

  for (; i < source.length; i++) {
    const ch = source[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        inString = false;
        quote = '';
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inString = true;
      quote = ch;
      continue;
    }

    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(firstBrace, i + 1);
      }
    }
  }

  return null;
};

const parseLiteralObject = (literal) => {
  if (!literal) return {};
  // Parse trusted local source file object literal.
  return Function(`"use strict"; return (${literal});`)();
};

const normalizeEmail = (email) => String(email || '').toLowerCase().trim();

const toObject = (value) => {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string') return {};
  const trimmed = value.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const normalizePermission = (value) => {
  const normalized = String(value || '').toLowerCase().trim();
  if (normalized === 'edit') return 'edit';
  if (normalized === 'view') return 'view';
  return 'none';
};

const normalizeRole = (value, roleAccessConfig) => {
  const candidate = String(value || '').toUpperCase().trim();
  return candidate && roleAccessConfig?.[candidate] ? candidate : null;
};

const toLegacyPermission = (permission) => {
  if (permission === 'edit') return 'EDIT';
  if (permission === 'view') return 'VIEW';
  return 'NONE';
};

const hasPermission = (permission) => permission === 'view' || permission === 'edit';
const hasAnyViewSubTabPermission = (subTabs) =>
  Object.values(subTabs || {}).some((permission) => hasPermission(permission));
const hasAnyEditSubTabPermission = (subTabs) =>
  Object.values(subTabs || {}).some((permission) => permission === 'edit');

const deepClone = (value) => JSON.parse(JSON.stringify(value || {}));

const getPolicyShape = (roleAccessConfig) => {
  const tabIds = new Set();
  const subTabsByTab = {};
  const actionKeys = new Set();

  Object.values(roleAccessConfig || {}).forEach((config) => {
    if (!config || typeof config !== 'object') return;

    Object.keys(config.tabs || {}).forEach((tabId) => {
      tabIds.add(tabId);
    });

    Object.entries(config.subTabs || {}).forEach(([tabId, subTabConfig]) => {
      if (!subTabsByTab[tabId]) subTabsByTab[tabId] = new Set();
      Object.keys(subTabConfig || {}).forEach((subTabId) => {
        subTabsByTab[tabId].add(subTabId);
      });
    });

    Object.keys(config.actions || {}).forEach((actionKey) => {
      actionKeys.add(actionKey);
    });
  });

  const normalizedSubTabsByTab = {};
  Object.entries(subTabsByTab).forEach(([tabId, keys]) => {
    normalizedSubTabsByTab[tabId] = Array.from(keys);
  });

  return {
    tabIds: Array.from(tabIds),
    subTabsByTab: normalizedSubTabsByTab,
    actionKeys: Array.from(actionKeys),
  };
};

const sanitizeTabOverrides = (value, allowedTabIds) => {
  const source = toObject(value);
  const tabIdSet = new Set(allowedTabIds || []);
  const sanitized = {};
  Object.entries(source).forEach(([tabId, permission]) => {
    if (!tabIdSet.has(tabId)) return;
    sanitized[tabId] = normalizePermission(permission);
  });
  return sanitized;
};

const sanitizeSubTabOverrides = (value, allowedSubTabsByTab) => {
  const source = toObject(value);
  const sanitized = {};

  Object.entries(source).forEach(([tabId, subTabValue]) => {
    const allowedSubTabs = new Set(allowedSubTabsByTab?.[tabId] || []);
    if (allowedSubTabs.size === 0) return;

    const subTabObj = toObject(subTabValue);
    const sanitizedSubTabs = {};
    Object.entries(subTabObj).forEach(([subTabId, permission]) => {
      if (!allowedSubTabs.has(subTabId)) return;
      sanitizedSubTabs[subTabId] = normalizePermission(permission);
    });

    if (Object.keys(sanitizedSubTabs).length > 0) {
      sanitized[tabId] = sanitizedSubTabs;
    }
  });

  return sanitized;
};

const sanitizeActionOverrides = (value, allowedActionKeys) => {
  const source = toObject(value);
  const actionKeySet = new Set(allowedActionKeys || []);
  const sanitized = {};

  Object.entries(source).forEach(([actionKey, rawValue]) => {
    if (!actionKeySet.has(actionKey)) return;
    sanitized[actionKey] = Boolean(rawValue);
  });

  return sanitized;
};

const normalizeRuntimePolicyRow = (row, shape, roleAccessConfig) => {
  if (!row || typeof row !== 'object') return null;

  const email = normalizeEmail(row.email || row.userEmail || row.id);
  if (!email) return null;

  const role = normalizeRole(row.role, roleAccessConfig);
  const tabs = sanitizeTabOverrides(row.tabs || row.tabOverrides, shape.tabIds);
  const subTabs = sanitizeSubTabOverrides(row.subTabs || row.subTabOverrides, shape.subTabsByTab);
  const actions = sanitizeActionOverrides(row.actions || row.actionOverrides, shape.actionKeys);

  const id = String(row.id || email).trim() || email;

  return {
    id,
    email,
    role,
    tabs,
    subTabs,
    actions,
    updatedBy: String(row.updatedBy || '').trim(),
    updatedAt: String(row.updatedAt || '').trim(),
  };
};

const mergeRuntimeOverrides = (baseConfig, runtimeEntry) => {
  const merged = deepClone(baseConfig);

  Object.entries(runtimeEntry?.tabs || {}).forEach(([tabId, permission]) => {
    if (!merged.tabs || !(tabId in merged.tabs)) return;
    merged.tabs[tabId] = normalizePermission(permission);
  });

  Object.entries(runtimeEntry?.subTabs || {}).forEach(([tabId, subTabConfig]) => {
    if (!merged.subTabs || !merged.subTabs[tabId]) return;
    Object.entries(subTabConfig || {}).forEach(([subTabId, permission]) => {
      if (!(subTabId in merged.subTabs[tabId])) return;
      merged.subTabs[tabId][subTabId] = normalizePermission(permission);
    });
  });

  Object.entries(runtimeEntry?.actions || {}).forEach(([actionKey, allowed]) => {
    if (!merged.actions || !(actionKey in merged.actions)) return;
    merged.actions[actionKey] = Boolean(allowed);
  });

  return merged;
};

const getRuntimeEntry = (email) => runtimeAccessPolicyByEmail[normalizeEmail(email)] || null;

const resolveRoleAccessConfig = (role, email) => {
  const { roleAccessConfig } = getAccessPolicy();
  if (!role) return null;

  const runtimeEntry = getRuntimeEntry(email);
  const runtimeRole = runtimeEntry?.role && roleAccessConfig?.[runtimeEntry.role] ? runtimeEntry.role : null;
  const effectiveRole = runtimeRole || role;
  const baseConfig = roleAccessConfig?.[effectiveRole];
  if (!baseConfig) return null;

  if (!runtimeEntry) return baseConfig;
  return mergeRuntimeOverrides(baseConfig, runtimeEntry);
};

const loadAccessPolicy = () => {
  const stat = fs.statSync(accessControlPath);
  if (cache.mtimeMs === stat.mtimeMs) {
    return cache;
  }

  const raw = fs.readFileSync(accessControlPath, 'utf8');
  const source = stripComments(raw);

  const userRolesLiteral = extractObjectLiteral(source, 'USER_ROLES');
  const roleAccessLiteral = extractObjectLiteral(source, 'ROLE_ACCESS_CONFIG');

  const userRoles = parseLiteralObject(userRolesLiteral);
  const roleAccessConfig = parseLiteralObject(roleAccessLiteral);

  cache = {
    mtimeMs: stat.mtimeMs,
    userRoles,
    roleAccessConfig,
  };

  return cache;
};

export const getAccessPolicy = () => {
  try {
    return loadAccessPolicy();
  } catch (error) {
    console.error('Access policy load failed:', error);
    return { userRoles: {}, roleAccessConfig: {} };
  }
};

export const setRuntimeAccessPolicyRows = (rows) => {
  const { roleAccessConfig } = getAccessPolicy();
  const shape = getPolicyShape(roleAccessConfig);

  const nextMap = {};
  const nextRows = [];

  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const normalized = normalizeRuntimePolicyRow(row, shape, roleAccessConfig);
    if (!normalized) return;
    nextMap[normalized.email] = normalized;
    nextRows.push(normalized);
  });

  runtimeAccessPolicyByEmail = nextMap;
  runtimeAccessPolicyRows = nextRows;

  return runtimeAccessPolicyRows;
};

export const getRuntimeAccessPolicyRows = () => {
  return [...runtimeAccessPolicyRows];
};

export const clearRuntimeAccessPolicyRows = () => {
  runtimeAccessPolicyByEmail = {};
  runtimeAccessPolicyRows = [];
};

export const getRoleForEmail = (email) => {
  const { userRoles } = getAccessPolicy();
  const key = normalizeEmail(email);
  if (!key) return null;

  const runtimeEntry = getRuntimeEntry(key);
  if (runtimeEntry?.role) return runtimeEntry.role;

  return userRoles[key] || null;
};

export const getEffectiveAccessContext = (email) => {
  const normalizedEmail = normalizeEmail(email);
  const role = getRoleForEmail(normalizedEmail);
  if (!role) {
    return {
      email: normalizedEmail,
      role: null,
      tabs: {},
      subTabs: {},
      actions: {},
    };
  }

  const effectiveConfig = resolveRoleAccessConfig(role, normalizedEmail);

  return {
    email: normalizedEmail,
    role,
    tabs: deepClone(effectiveConfig?.tabs || {}),
    subTabs: deepClone(effectiveConfig?.subTabs || {}),
    actions: deepClone(effectiveConfig?.actions || {}),
  };
};

export const canViewTab = (role, tabId, email) => {
  if (!role || !tabId) return false;
  const effectiveConfig = resolveRoleAccessConfig(role, email);
  const tabAccess = effectiveConfig?.tabs?.[tabId];
  return tabAccess === 'view' || tabAccess === 'edit' || hasAnyViewSubTabPermission(effectiveConfig?.subTabs?.[tabId]);
};

export const canEditTab = (role, tabId, email) => {
  if (!role || !tabId) return false;
  const effectiveConfig = resolveRoleAccessConfig(role, email);
  return effectiveConfig?.tabs?.[tabId] === 'edit' || hasAnyEditSubTabPermission(effectiveConfig?.subTabs?.[tabId]);
};

const getTabPermission = (role, tabId, email) => {
  if (canEditTab(role, tabId, email)) return 'EDIT';
  if (canViewTab(role, tabId, email)) return 'VIEW';
  return 'NONE';
};

export const getSubTabPermission = (role, tabId, subTabId, email) => {
  const tabPermission = getTabPermission(role, tabId, email);
  if (tabPermission === 'NONE') return 'NONE';
  if (!role || !subTabId) return 'NONE';

  const effectiveConfig = resolveRoleAccessConfig(role, email);
  const subTabPermission = effectiveConfig?.subTabs?.[tabId]?.[subTabId];
  return subTabPermission ? toLegacyPermission(subTabPermission) : tabPermission;
};

export const canViewSubTab = (role, tabId, subTabId, email) => {
  const permission = getSubTabPermission(role, tabId, subTabId, email);
  return permission === 'VIEW' || permission === 'EDIT';
};

export const canEditSubTab = (role, tabId, subTabId, email) => {
  return getSubTabPermission(role, tabId, subTabId, email) === 'EDIT';
};

export const canViewAnyTab = (role, tabIds, email) => {
  return Array.isArray(tabIds) && tabIds.some(tabId => canViewTab(role, tabId, email));
};

export const canEditAnyTab = (role, tabIds, email) => {
  return Array.isArray(tabIds) && tabIds.some(tabId => canEditTab(role, tabId, email));
};

export const canViewAnyScope = (role, scopes, email) => {
  return Array.isArray(scopes) && scopes.some(scope => {
    if (!scope || !scope.tabId) return false;
    if (!scope.subTabId) return canViewTab(role, scope.tabId, email);
    return canViewSubTab(role, scope.tabId, scope.subTabId, email);
  });
};

export const canEditAnyScope = (role, scopes, email) => {
  return Array.isArray(scopes) && scopes.some(scope => {
    if (!scope || !scope.tabId) return false;
    if (!scope.subTabId) return canEditTab(role, scope.tabId, email);
    return canEditSubTab(role, scope.tabId, scope.subTabId, email);
  });
};
