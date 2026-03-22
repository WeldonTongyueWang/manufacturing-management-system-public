import React from 'react';
import { AppSettings, UserRole } from '../types';
import { Database, User, ShieldCheck, LogOut, Lock, Users, Save, RefreshCw, Trash2, Loader2 } from 'lucide-react';
import {
  ACTION_KEYS,
  APP_TAB_LABELS,
  APP_TAB_IDS,
  ROLES,
  PermissionLevel,
  SUBTAB_KEYS,
  SUBTAB_LABELS,
  getRoleAccessTemplate,
  setRuntimeAccessPolicyRows,
} from '../config/accessControl';
import {
  AccessPolicyApiEntry,
  getAccessPolicyRows,
  upsertAccessPolicyRow,
  deleteAccessPolicyRow,
} from '../services/sheetsApi';

interface Props {
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
  onSignOut: () => void;
  isReadOnly?: boolean;
  userRole: UserRole | null;
  onAccessPolicyChanged?: () => Promise<void> | void;
}

type TabPermissionsDraft = Record<(typeof APP_TAB_IDS)[number], PermissionLevel>;
type SubTabPermissionsDraft = Record<(typeof APP_TAB_IDS)[number], Record<string, PermissionLevel>>;
type ActionPermissionsDraft = Record<keyof typeof ACTION_KEYS, boolean>;

interface AccessPolicyDraft {
  email: string;
  role: UserRole;
  tabs: TabPermissionsDraft;
  subTabs: SubTabPermissionsDraft;
  actions: ActionPermissionsDraft;
}

const ROLE_OPTIONS = Object.keys(ROLES) as UserRole[];
const EXCLUDED_SYSTEM_EMAILS = new Set([
  'admin@example.com',
  'inventory@example.com',
  'operator1@example.com',
  'viewer@example.com',
  'qc@example.com',
]);
const ROLE_SORT_ORDER: Record<UserRole, number> = ROLE_OPTIONS.reduce((acc, role, index) => {
  acc[role] = index;
  return acc;
}, {} as Record<UserRole, number>);

const normalizePermission = (value: unknown): PermissionLevel => {
  const normalized = String(value || '').toLowerCase().trim();
  if (normalized === 'edit') return 'edit';
  if (normalized === 'view') return 'view';
  return 'none';
};

const normalizeEmail = (value: string): string => String(value || '').toLowerCase().trim();

const createDraftFromRole = (email: string, role: UserRole): AccessPolicyDraft => {
  const template = getRoleAccessTemplate(role);
  return {
    email,
    role,
    tabs: {
      master: template.tabs.master,
      inventory: template.tabs.inventory,
      manufacturing: template.tabs.manufacturing,
      bpr: template.tabs.bpr,
      settings: template.tabs.settings,
    },
    subTabs: {
      master: { ...template.subTabs.master },
      inventory: { ...template.subTabs.inventory },
      manufacturing: { ...template.subTabs.manufacturing },
      bpr: { ...template.subTabs.bpr },
      settings: { ...template.subTabs.settings },
    },
    actions: {
      canReleaseQuarantine: Boolean(template.actions.canReleaseQuarantine),
    },
  };
};

const buildDraftFromEntry = (entry: AccessPolicyApiEntry | null, emailInput: string): AccessPolicyDraft => {
  const email = normalizeEmail(emailInput || entry?.email || entry?.id || '');
  const fallbackRole: UserRole = 'INVENTORY_VIEWER';
  const entryRole = String(entry?.role || '').toUpperCase().trim() as UserRole;
  const role = ROLE_OPTIONS.includes(entryRole) ? entryRole : fallbackRole;
  const draft = createDraftFromRole(email, role);

  const tabsRaw = entry?.tabs && typeof entry.tabs === 'object' ? entry.tabs : {};
  APP_TAB_IDS.forEach((tabId) => {
    if ((tabsRaw as Record<string, unknown>)[tabId] !== undefined) {
      draft.tabs[tabId] = normalizePermission((tabsRaw as Record<string, unknown>)[tabId]);
    }
  });

  const subTabsRaw = entry?.subTabs && typeof entry.subTabs === 'object' ? entry.subTabs : {};
  APP_TAB_IDS.forEach((tabId) => {
    const tabSubTabs = (subTabsRaw as Record<string, Record<string, unknown>>)[tabId] || {};
    SUBTAB_KEYS[tabId].forEach((subTabId) => {
      if (tabSubTabs[subTabId] !== undefined) {
        draft.subTabs[tabId][subTabId] = normalizePermission(tabSubTabs[subTabId]);
      }
    });
  });

  const actionsRaw = entry?.actions && typeof entry.actions === 'object' ? entry.actions : {};
  draft.actions.canReleaseQuarantine = Boolean((actionsRaw as Record<string, unknown>).canReleaseQuarantine);

  return draft;
};

const PERMISSION_OPTIONS: PermissionLevel[] = ['none', 'view', 'edit'];
export const SettingsView: React.FC<Props> = ({
  settings,
  onSignOut,
  isReadOnly,
  userRole,
  onAccessPolicyChanged,
}) => {
  const localSettings = settings;
  const isAdmin = userRole === 'ADMIN';

  const [policyRows, setPolicyRows] = React.useState<AccessPolicyApiEntry[]>([]);
  const [policyLoading, setPolicyLoading] = React.useState(false);
  const [policySaving, setPolicySaving] = React.useState(false);
  const [policyError, setPolicyError] = React.useState<string | null>(null);
  const [emailInput, setEmailInput] = React.useState(localSettings.currentUser || '');
  const [draft, setDraft] = React.useState<AccessPolicyDraft>(() => {
    const initialEmail = normalizeEmail(localSettings.currentUser || '');
    return createDraftFromRole(initialEmail, 'INVENTORY_VIEWER');
  });

  const sortedUserEmails = React.useMemo(() => {
    const emails = new Set<string>();
    policyRows.forEach((row) => emails.add(normalizeEmail(String(row.email || row.id || ''))));
    return Array.from(emails)
      .filter((email) => Boolean(email) && !EXCLUDED_SYSTEM_EMAILS.has(email))
      .sort((a, b) => {
        const policyRoleA = policyRows.find((row) => normalizeEmail(String(row.email || row.id || '')) === a)?.role;
        const policyRoleB = policyRows.find((row) => normalizeEmail(String(row.email || row.id || '')) === b)?.role;
        const roleA = (String(policyRoleA || 'INVENTORY_VIEWER').toUpperCase().trim() || 'INVENTORY_VIEWER') as UserRole;
        const roleB = (String(policyRoleB || 'INVENTORY_VIEWER').toUpperCase().trim() || 'INVENTORY_VIEWER') as UserRole;
        const rankA = ROLE_SORT_ORDER[roleA] ?? Number.MAX_SAFE_INTEGER;
        const rankB = ROLE_SORT_ORDER[roleB] ?? Number.MAX_SAFE_INTEGER;
        if (rankA !== rankB) return rankA - rankB;
        return a.localeCompare(b);
      });
  }, [policyRows]);
  const knownUserEmails = React.useMemo(() => new Set(sortedUserEmails), [sortedUserEmails]);
  const normalizedDraftEmail = normalizeEmail(draft.email || emailInput);
  const hasExistingUser = knownUserEmails.has(normalizedDraftEmail);
  const hasCustomPolicyRow = policyRows.some(
    (row) => normalizeEmail(String(row.email || row.id || '')) === normalizedDraftEmail,
  );
  const isUpdateMode = hasExistingUser || hasCustomPolicyRow;

  const refreshPolicies = React.useCallback(async () => {
    if (!isAdmin) return;
    setPolicyLoading(true);
    setPolicyError(null);
    try {
      const rows = await getAccessPolicyRows();
      setPolicyRows(rows);
      setRuntimeAccessPolicyRows(rows as any);
    } catch (error: any) {
      setPolicyError(String(error?.message || 'Failed to load access policy.'));
    } finally {
      setPolicyLoading(false);
    }
  }, [isAdmin]);

  React.useEffect(() => {
    refreshPolicies();
  }, [refreshPolicies]);

  const loadDraftForEmail = (emailValue: string) => {
    const normalized = normalizeEmail(emailValue);
    const match = policyRows.find((row) => normalizeEmail(String(row.email || row.id || '')) === normalized) || null;
    const nextDraft = buildDraftFromEntry(match, normalized);
    setEmailInput(normalized);
    setDraft(nextDraft);
  };

  const applyRoleDefaults = () => {
    setDraft(createDraftFromRole(normalizeEmail(draft.email || emailInput), draft.role));
  };

  const saveDraft = async () => {
    const email = normalizeEmail(draft.email || emailInput);
    if (!email) {
      setPolicyError('Email is required.');
      return;
    }

    setPolicySaving(true);
    setPolicyError(null);

    try {
      const payload: AccessPolicyApiEntry = {
        id: email,
        email,
        role: draft.role,
        tabs: draft.tabs,
        subTabs: draft.subTabs,
        actions: draft.actions,
      };

      const response = await upsertAccessPolicyRow(payload);
      const savedRow = response.row || payload;
      const backendRows = Array.isArray(response.rows) ? response.rows : [];
      const mergedRows = [...backendRows];
      const existingIdx = mergedRows.findIndex((row) => normalizeEmail(String(row.email || row.id || '')) === email);
      if (existingIdx >= 0) {
        mergedRows[existingIdx] = { ...mergedRows[existingIdx], ...savedRow };
      } else {
        mergedRows.push(savedRow);
      }

      setPolicyRows(mergedRows);
      setRuntimeAccessPolicyRows(mergedRows as any);
      setDraft(buildDraftFromEntry(savedRow, email));
      await onAccessPolicyChanged?.();
    } catch (error: any) {
      setPolicyError(String(error?.message || 'Failed to save access policy.'));
    } finally {
      setPolicySaving(false);
    }
  };

  const removeDraft = async () => {
    const email = normalizeEmail(draft.email || emailInput);
    if (!email) {
      setPolicyError('Email is required.');
      return;
    }

    setPolicySaving(true);
    setPolicyError(null);

    try {
      const response = await deleteAccessPolicyRow(email);
      setPolicyRows(response.rows || []);
      setRuntimeAccessPolicyRows((response.rows || []) as any);
      const fallbackRole: UserRole = 'INVENTORY_VIEWER';
      setDraft(createDraftFromRole(email, fallbackRole));
      await onAccessPolicyChanged?.();
    } catch (error: any) {
      setPolicyError(String(error?.message || 'Failed to delete access policy row.'));
    } finally {
      setPolicySaving(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-white p-6 rounded-lg shadow border border-slate-200 relative">
        {isReadOnly && (
          <div className="absolute top-4 right-4 bg-slate-100 text-slate-500 px-3 py-1 rounded-full text-xs font-bold flex items-center">
            <Lock className="w-3 h-3 mr-1" /> View Only
          </div>
        )}
        <h2 className="text-xl font-bold text-slate-800 mb-6 flex items-center">
          <Database className="w-6 h-6 mr-2 text-blue-600" />
          General System Settings
        </h2>

        <div className="space-y-6 mb-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
            <div>
              <div className="flex justify-between items-center mb-2">
                <label className="block text-sm font-bold text-slate-700 flex items-center">
                  <User className="w-4 h-4 mr-2 text-indigo-500" />
                  Active Account / Login
                </label>
                <button
                  onClick={onSignOut}
                  className="text-[10px] font-bold text-red-600 bg-red-50 border border-red-100 px-2 py-1 rounded hover:bg-red-100 transition flex items-center"
                >
                  <LogOut className="w-3 h-3 mr-1" /> Sign Out
                </button>
              </div>
              <div className="relative">
                <div className="w-full bg-slate-100 border border-slate-300 rounded px-3 py-2 text-sm text-slate-600 font-mono flex items-center justify-between cursor-not-allowed">
                  <span>{localSettings.currentUser}</span>
                  <ShieldCheck className="w-4 h-4 text-green-600" />
                </div>
              </div>
              <p className="mt-2 text-[10px] text-slate-400 flex items-center">
                <ShieldCheck className="w-3 h-3 mr-1" />
                Identity managed by Google Cloud Identity-Aware Proxy (IAP).
              </p>
            </div>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="bg-white p-6 rounded-lg shadow border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-slate-800 flex items-center">
              <Users className="w-5 h-5 mr-2 text-indigo-600" />
              Access Control (Admin Only)
            </h3>
            <button
              onClick={refreshPolicies}
              disabled={policyLoading || policySaving}
              className="text-xs font-semibold px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 flex items-center"
            >
              <RefreshCw className="w-3 h-3 mr-1" /> Refresh
            </button>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Policy updates are saved to backend `access_control_policy` and apply without redeploy.
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="border border-slate-200 rounded-lg p-3">
              <label className="text-xs font-semibold text-slate-600">Select Existing User</label>
              <div className="mt-2 space-y-1 max-h-[520px] overflow-auto">
                {sortedUserEmails.map((email) => {
                  const selected = normalizeEmail(draft.email) === email;
                  const policyRole = policyRows.find((row) => normalizeEmail(String(row.email || row.id || '')) === email)?.role;
                  const role = String(policyRole || '').toUpperCase();
                  return (
                    <button
                      key={email}
                      type="button"
                      onClick={() => loadDraftForEmail(email)}
                      className={`w-full text-left px-2 py-2 rounded text-xs border ${selected ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                    >
                      <div className="font-mono truncate">{email}</div>
                      <div className="uppercase font-semibold text-[10px] mt-1">{String(role || '').trim() || 'N/A'}</div>
                    </button>
                  );
                })}
                {sortedUserEmails.length === 0 && !policyLoading && (
                  <p className="text-xs text-slate-400 italic">No users found.</p>
                )}
              </div>
            </div>

            <div className="lg:col-span-2 border border-slate-200 rounded-lg p-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="text-xs font-semibold text-slate-600">User Email</label>
                  <input
                    type="email"
                    value={draft.email}
                    onChange={(e) => {
                      const email = normalizeEmail(e.target.value);
                      setEmailInput(email);
                      setDraft(prev => ({ ...prev, email }));
                    }}
                    className="mt-1 w-full border border-slate-300 rounded px-3 py-2 text-sm font-mono"
                    placeholder="user@company.com"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Role</label>
                  <select
                    value={draft.role}
                    onChange={(e) => setDraft(prev => ({ ...prev, role: e.target.value as UserRole }))}
                    className="mt-1 w-full border border-slate-300 rounded px-3 py-2 text-sm"
                  >
                    {ROLE_OPTIONS.map(role => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => loadDraftForEmail(emailInput || draft.email)}
                  className="text-xs font-semibold px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50"
                >
                  Load Existing
                </button>
                <button
                  type="button"
                  onClick={applyRoleDefaults}
                  className="text-xs font-semibold px-3 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50"
                >
                  Apply Role Defaults
                </button>
              </div>

              <div className="border border-slate-200 rounded">
                <div className="px-3 py-2 bg-slate-50 text-xs font-semibold text-slate-700">Top-Level Tabs</div>
                <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {APP_TAB_IDS.map((tabId) => (
                    <div key={tabId} className="flex items-center justify-between gap-2">
                      <div className="min-w-0 text-sm font-medium text-slate-700">
                        {APP_TAB_LABELS[tabId] || tabId}
                      </div>
                      <select
                        value={draft.tabs[tabId]}
                        onChange={(e) => {
                          const value = normalizePermission(e.target.value);
                          setDraft(prev => ({
                            ...prev,
                            tabs: { ...prev.tabs, [tabId]: value },
                          }));
                        }}
                        className="border border-slate-300 rounded px-2 py-1 text-sm"
                      >
                        {PERMISSION_OPTIONS.map(option => (
                          <option key={option} value={option}>{option.toUpperCase()}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border border-slate-200 rounded">
                <div className="px-3 py-2 bg-slate-50 text-xs font-semibold text-slate-700">Sub-Tab Permissions</div>
                <div className="p-3 space-y-4 max-h-[420px] overflow-auto">
                  {APP_TAB_IDS.map((tabId) => (
                    <div key={tabId} className="space-y-2">
                      <div className="text-xs font-bold text-slate-500 uppercase">{tabId}</div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {SUBTAB_KEYS[tabId].map((subTabId) => (
                          <div key={`${tabId}:${subTabId}`} className="flex items-center justify-between gap-2">
                            <div className="min-w-0 text-xs text-slate-700">
                              {SUBTAB_LABELS[tabId]?.[subTabId] || subTabId}
                            </div>
                            <select
                              value={draft.subTabs[tabId][subTabId]}
                              onChange={(e) => {
                                const value = normalizePermission(e.target.value);
                                setDraft(prev => ({
                                  ...prev,
                                  subTabs: {
                                    ...prev.subTabs,
                                    [tabId]: {
                                      ...prev.subTabs[tabId],
                                      [subTabId]: value,
                                    },
                                  },
                                }));
                              }}
                              className="border border-slate-300 rounded px-2 py-1 text-xs"
                            >
                              {PERMISSION_OPTIONS.map(option => (
                                <option key={option} value={option}>{option.toUpperCase()}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border border-slate-200 rounded px-3 py-2 flex items-center justify-between">
                <span className="text-sm text-slate-700 font-medium">canReleaseQuarantine</span>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.actions.canReleaseQuarantine)}
                    onChange={(e) => {
                      const checked = Boolean(e.target.checked);
                      setDraft(prev => ({
                        ...prev,
                        actions: {
                          ...prev.actions,
                          canReleaseQuarantine: checked,
                        },
                      }));
                    }}
                  />
                  <span>{draft.actions.canReleaseQuarantine ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>

              {policyError && (
                <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">{policyError}</div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveDraft}
                  disabled={policySaving || policyLoading}
                  className="text-xs font-semibold px-3 py-2 rounded border border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 flex items-center"
                >
                  {policySaving ? (
                    <>
                      <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      {isUpdateMode ? 'Updating...' : 'Saving...'}
                    </>
                  ) : (
                    <>
                      <Save className="w-3 h-3 mr-1" />
                      {isUpdateMode ? 'Update Policy' : 'Save Policy'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={removeDraft}
                  disabled={policySaving || policyLoading}
                  className="text-xs font-semibold px-3 py-2 rounded border border-red-300 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50 flex items-center"
                >
                  <Trash2 className="w-3 h-3 mr-1" /> Delete Row
                </button>
              </div>
            </div>
          </div>

          {policyLoading && <p className="text-xs text-slate-500 mt-3">Loading access policy...</p>}
        </div>
      )}
    </div>
  );
};
