import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import packageJson from "./package.json" with { type: "json" };
import {
  getAccessPolicy,
  getRoleForEmail,
  getEffectiveAccessContext,
  setRuntimeAccessPolicyRows,
  canViewAnyTab,
  canViewAnyScope,
  canEditAnyScope,
} from "./config/accessPolicyLoader.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const port = Number(process.env.PORT) || 8081;
const sheetsApiUrl = process.env.GOOGLE_SHEETS_API_URL;
const geminiApiKey = process.env.GEMINI_API_KEY;
const serverStartedAt = new Date().toISOString();
const appVersion = String(
  process.env.APP_BUILD_ID ||
  process.env.K_REVISION ||
  packageJson.version ||
  serverStartedAt
).trim();

app.use(express.json({ limit: "20mb" }));
app.use(express.text({ type: "text/plain", limit: "20mb" }));

const SENSITIVE_SCOPE_TABS = {
  bom: [
    { tabId: "master", subTabId: "finished_products" },
    { tabId: "manufacturing", subTabId: "decision_support" },
    { tabId: "manufacturing", subTabId: "manufacturing_scheduling" },
    { tabId: "manufacturing", subTabId: "costing" },
    { tabId: "manufacturing", subTabId: "budgeting" },
    { tabId: "bpr", subTabId: "main" },
  ],
  transactions: [
    { tabId: "inventory", subTabId: "overview" },
    { tabId: "inventory", subTabId: "history" },
    { tabId: "inventory", subTabId: "goods_in" },
    { tabId: "inventory", subTabId: "staging" },
    { tabId: "inventory", subTabId: "product_in" },
    { tabId: "inventory", subTabId: "dispatch" },
    { tabId: "manufacturing", subTabId: "decision_support" },
    { tabId: "manufacturing", subTabId: "manufacturing_scheduling" },
    { tabId: "manufacturing", subTabId: "costing" },
    { tabId: "manufacturing", subTabId: "budgeting" },
    { tabId: "manufacturing", subTabId: "alert_lines" },
    { tabId: "bpr", subTabId: "main" },
  ],
  rawPrices: [
    { tabId: "inventory", subTabId: "overview" },
    { tabId: "inventory", subTabId: "history" },
    { tabId: "inventory", subTabId: "goods_in" },
    { tabId: "inventory", subTabId: "staging" },
    { tabId: "inventory", subTabId: "product_in" },
    { tabId: "inventory", subTabId: "dispatch" },
    { tabId: "manufacturing", subTabId: "costing" },
    { tabId: "manufacturing", subTabId: "budgeting" },
    { tabId: "bpr", subTabId: "main" },
  ],
};

const ENTITY_RULES = {
  items_master: {
    viewScopes: [{ tabId: "master", subTabId: "raw_components" }],
    editScopes: [{ tabId: "master", subTabId: "raw_components" }],
  },
  products_master: {
    viewScopes: [{ tabId: "master", subTabId: "finished_products" }],
    editScopes: [{ tabId: "master", subTabId: "finished_products" }],
  },
  master_id_rename: {
    viewScopes: [{ tabId: "master", subTabId: "finished_products" }, { tabId: "master", subTabId: "raw_components" }],
    editScopes: [{ tabId: "master", subTabId: "finished_products" }, { tabId: "master", subTabId: "raw_components" }],
  },
  batch_reference_rename: {
    viewScopes: [{ tabId: "inventory", subTabId: "product_in" }, { tabId: "inventory", subTabId: "dispatch" }, { tabId: "bpr", subTabId: "main" }],
    editScopes: [{ tabId: "inventory", subTabId: "product_in" }, { tabId: "inventory", subTabId: "dispatch" }, { tabId: "bpr", subTabId: "main" }],
  },
  recipes: {
    viewScopes: SENSITIVE_SCOPE_TABS.bom,
    editScopes: [{ tabId: "master", subTabId: "finished_products" }],
  },
  recipes_batch: {
    viewScopes: SENSITIVE_SCOPE_TABS.bom,
    editScopes: [{ tabId: "master", subTabId: "finished_products" }],
  },
  items_category_master: {
    viewScopes: [{ tabId: "master", subTabId: "raw_components" }],
    editScopes: [{ tabId: "master", subTabId: "raw_components" }],
  },
  inventory_ledger: {
    viewScopes: SENSITIVE_SCOPE_TABS.transactions,
    editScopes: [
      { tabId: "inventory", subTabId: "goods_in" },
      { tabId: "inventory", subTabId: "staging" },
      { tabId: "inventory", subTabId: "product_in" },
      { tabId: "inventory", subTabId: "dispatch" },
      { tabId: "bpr", subTabId: "main" },
    ],
  },
  raw_component_lot: {
    viewScopes: SENSITIVE_SCOPE_TABS.rawPrices,
    editScopes: [{ tabId: "inventory", subTabId: "goods_in" }],
  },
  batches_master: {
    viewScopes: [
      { tabId: "inventory", subTabId: "product_in" },
      { tabId: "inventory", subTabId: "dispatch" },
      { tabId: "bpr", subTabId: "main" },
    ],
    editScopes: [
      { tabId: "inventory", subTabId: "product_in" },
      { tabId: "inventory", subTabId: "dispatch" },
      { tabId: "bpr", subTabId: "main" },
    ],
  },
  batch_events_ledger: {
    viewScopes: [{ tabId: "bpr", subTabId: "main" }],
    editScopes: [{ tabId: "bpr", subTabId: "main" }],
  },
  batch_costing_ledger: {
    viewScopes: SENSITIVE_SCOPE_TABS.rawPrices,
    editScopes: [
      { tabId: "manufacturing", subTabId: "costing" },
      { tabId: "manufacturing", subTabId: "budgeting" },
      { tabId: "bpr", subTabId: "main" },
    ],
  },
  batch_material_usage: {
    viewScopes: [
      { tabId: "manufacturing", subTabId: "costing" },
      { tabId: "manufacturing", subTabId: "budgeting" },
      { tabId: "bpr", subTabId: "main" },
    ],
    editScopes: [
      { tabId: "manufacturing", subTabId: "costing" },
      { tabId: "manufacturing", subTabId: "budgeting" },
      { tabId: "bpr", subTabId: "main" },
    ],
  },
  bpr_snapshots: {
    viewScopes: [{ tabId: "bpr", subTabId: "main" }],
    editScopes: [{ tabId: "bpr", subTabId: "main" }],
  },
  equipment_master: {
    viewScopes: [{ tabId: "settings", subTabId: "main" }, { tabId: "bpr", subTabId: "main" }],
    editScopes: [{ tabId: "settings", subTabId: "main" }],
  },
  planning_reports: {
    viewScopes: [
      { tabId: "manufacturing", subTabId: "alert_lines" },
      { tabId: "manufacturing", subTabId: "costing" },
      { tabId: "manufacturing", subTabId: "budgeting" },
      { tabId: "manufacturing", subTabId: "decision_support" },
      { tabId: "manufacturing", subTabId: "manufacturing_scheduling" },
    ],
    editScopes: [
      { tabId: "manufacturing", subTabId: "alert_lines" },
      { tabId: "manufacturing", subTabId: "manufacturing_scheduling" },
      { tabId: "manufacturing", subTabId: "costing" },
      { tabId: "manufacturing", subTabId: "budgeting" },
    ],
  },
  documents: {
    viewScopes: [
      { tabId: "master", subTabId: "finished_products" },
      { tabId: "inventory", subTabId: "history" },
      { tabId: "bpr", subTabId: "main" },
    ],
    editScopes: [
      { tabId: "master", subTabId: "finished_products" },
      { tabId: "inventory", subTabId: "history" },
      { tabId: "bpr", subTabId: "main" },
    ],
  },
  system_audit_log: {
    viewScopes: [{ tabId: "settings", subTabId: "main" }],
    editScopes: [{ tabId: "settings", subTabId: "main" }],
  },
};

const ADMIN_ONLY_ENTITIES = new Set(["access_control_policy"]);
const ACCESS_POLICY_PATH = "/access_control_policy";
const ACCESS_POLICY_REFRESH_MS = Math.max(Number(process.env.ACCESS_POLICY_REFRESH_MS || 15000), 1000);

let accessPolicyCache = {
  nextRefreshAt: 0,
  rows: [],
};

const isWriteMethod = (method) => ["POST", "PUT", "DELETE"].includes((method || "").toUpperCase());

const getRequestEmail = (req) => {
  const fromHeader = req.header("x-user-email");
  return fromHeader ? String(fromHeader).toLowerCase().trim() : "";
};

const resolveRequestContext = (req) => {
  const email = getRequestEmail(req);
  const role = getRoleForEmail(email);
  return { email, role };
};

const deny = (res, code, message) => res.status(code).json({ error: message });

const isAdminRole = (role) => role === "ADMIN";
const createAuditLogId = () => `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readAccessPolicyRowsFromSheets = async () => {
  const upstream = await fetchSheets({ pathParam: ACCESS_POLICY_PATH, methodParam: "GET" });
  const upstreamError = getUpstreamError(upstream);
  if (upstreamError) {
    throw new Error(`Failed to read access policy rows: ${upstreamError.message}`);
  }
  const parsed = parseJsonSafe(upstream.text);
  return Array.isArray(parsed) ? parsed : [];
};

const refreshRuntimeAccessPolicy = async (force = false) => {
  if (!force && Date.now() < accessPolicyCache.nextRefreshAt) {
    return accessPolicyCache.rows;
  }

  try {
    const rows = await readAccessPolicyRowsFromSheets();
    setRuntimeAccessPolicyRows(rows);
    accessPolicyCache = {
      nextRefreshAt: Date.now() + ACCESS_POLICY_REFRESH_MS,
      rows,
    };
    return rows;
  } catch (error) {
    console.error("Access policy refresh failed:", error);
    // Keep previously applied runtime policy and retry soon.
    accessPolicyCache.nextRefreshAt = Date.now() + Math.min(ACCESS_POLICY_REFRESH_MS, 5000);
    return accessPolicyCache.rows;
  }
};

const authorizeEntityAccess = (res, role, email, entityName, method) => {
  if (ADMIN_ONLY_ENTITIES.has(entityName) && !isAdminRole(role)) {
    deny(res, 403, `Forbidden: role '${role || "UNKNOWN"}' cannot access ${entityName}.`);
    return false;
  }

  const rule = ENTITY_RULES[entityName];
  if (!rule) return true;

  if (isWriteMethod(method)) {
    if (!canEditAnyScope(role, rule.editScopes || [], email)) {
      deny(res, 403, `Forbidden: role '${role || "UNKNOWN"}' cannot modify ${entityName}.`);
      return false;
    }
    return true;
  }

  if (!canViewAnyScope(role, rule.viewScopes || [], email)) {
    deny(res, 403, `Forbidden: role '${role || "UNKNOWN"}' cannot read ${entityName}.`);
    return false;
  }
  return true;
};

const fetchSheets = async ({ pathParam, methodParam = "GET", rawBody }) => {
  if (!sheetsApiUrl) {
    throw new Error("GOOGLE_SHEETS_API_URL is not configured on server.");
  }

  const target = new URL(sheetsApiUrl);
  target.searchParams.set("path", pathParam);
  target.searchParams.set("method", methodParam);

  const upstream = await fetch(target.toString(), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: rawBody,
  });

  const text = await upstream.text();
  const contentType = upstream.headers.get("content-type") || "application/json";

  return { status: upstream.status, text, contentType };
};

const parseJsonSafe = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const parseUpstreamLogicalError = (upstream) => {
  const parsed = parseJsonSafe(upstream?.text || "");
  if (!parsed || typeof parsed !== "object") return null;
  const logicalStatus = Number(parsed.status);
  const logicalError = typeof parsed.error === "string" ? parsed.error : "";
  if (logicalError || (!Number.isNaN(logicalStatus) && logicalStatus >= 400)) {
    return {
      status: !Number.isNaN(logicalStatus) && logicalStatus >= 400 ? logicalStatus : 400,
      message: logicalError || `Upstream logical error (${logicalStatus || "unknown"})`,
      parsed,
    };
  }
  return null;
};

const getUpstreamError = (upstream) => {
  if (!upstream) {
    return { status: 502, message: "No upstream response.", parsed: null };
  }
  if (upstream.status < 200 || upstream.status >= 300) {
    return {
      status: upstream.status,
      message: upstream.text || `Upstream HTTP ${upstream.status}`,
      parsed: null,
    };
  }
  return parseUpstreamLogicalError(upstream);
};

const normalizeEmail = (email) => String(email || "").toLowerCase().trim();

const ensureObject = (value) => {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string") return {};
  const trimmed = value.trim();
  if (!trimmed) return {};
  const parsed = parseJsonSafe(trimmed);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
};

const normalizePermission = (value) => {
  const normalized = String(value || "").toLowerCase().trim();
  if (normalized === "edit") return "edit";
  if (normalized === "view") return "view";
  return "none";
};

const buildPolicyShape = () => {
  const { roleAccessConfig } = getAccessPolicy();
  const tabIds = new Set();
  const subTabsByTab = {};
  const actionKeys = new Set();
  const roleIds = new Set(Object.keys(roleAccessConfig || {}));

  Object.values(roleAccessConfig || {}).forEach((config) => {
    Object.keys(config?.tabs || {}).forEach((tabId) => {
      tabIds.add(tabId);
    });
    Object.entries(config?.subTabs || {}).forEach(([tabId, subTabConfig]) => {
      if (!subTabsByTab[tabId]) subTabsByTab[tabId] = new Set();
      Object.keys(subTabConfig || {}).forEach((subTabId) => subTabsByTab[tabId].add(subTabId));
    });
    Object.keys(config?.actions || {}).forEach((actionKey) => actionKeys.add(actionKey));
  });

  const normalizedSubTabsByTab = {};
  Object.entries(subTabsByTab).forEach(([tabId, values]) => {
    normalizedSubTabsByTab[tabId] = Array.from(values);
  });

  return {
    roleIds,
    tabIds: Array.from(tabIds),
    subTabsByTab: normalizedSubTabsByTab,
    actionKeys: Array.from(actionKeys),
  };
};

const sanitizeTabsInput = (tabsInput, tabIds) => {
  const tabsObj = ensureObject(tabsInput);
  const allowed = new Set(tabIds || []);
  const tabs = {};
  Object.entries(tabsObj).forEach(([tabId, value]) => {
    if (!allowed.has(tabId)) return;
    tabs[tabId] = normalizePermission(value);
  });
  return tabs;
};

const sanitizeSubTabsInput = (subTabsInput, subTabsByTab) => {
  const source = ensureObject(subTabsInput);
  const sanitized = {};

  Object.entries(source).forEach(([tabId, value]) => {
    const allowedSubTabs = new Set(subTabsByTab?.[tabId] || []);
    if (allowedSubTabs.size === 0) return;

    const subTabObj = ensureObject(value);
    const normalized = {};
    Object.entries(subTabObj).forEach(([subTabId, permission]) => {
      if (!allowedSubTabs.has(subTabId)) return;
      normalized[subTabId] = normalizePermission(permission);
    });

    if (Object.keys(normalized).length > 0) sanitized[tabId] = normalized;
  });

  return sanitized;
};

const sanitizeActionsInput = (actionsInput, actionKeys) => {
  const source = ensureObject(actionsInput);
  const allowed = new Set(actionKeys || []);
  const actions = {};
  Object.entries(source).forEach(([actionKey, value]) => {
    if (!allowed.has(actionKey)) return;
    actions[actionKey] = Boolean(value);
  });
  return actions;
};

const getBodyObject = (rawBody) => {
  if (!rawBody) return {};
  if (typeof rawBody === "object") return rawBody;
  if (typeof rawBody !== "string") return null;
  const trimmed = rawBody.trim();
  if (!trimmed) return {};
  return parseJsonSafe(trimmed);
};

const validateBatchMasterWrite = (req, res, methodParam, pathParam) => {
  const method = String(methodParam || "").toUpperCase();
  if (method !== "POST" && method !== "PUT") return true;

  const bodyObj = getBodyObject(req.body);
  if (!bodyObj || typeof bodyObj !== "object") {
    deny(res, 400, "Invalid JSON payload for batches_master write.");
    return false;
  }

  const batchId = String(bodyObj.batch_id ?? "").trim();
  if (!batchId) {
    deny(res, 400, "batches_master writes require non-empty 'batch_id'.");
    return false;
  }

  if (method === "PUT") {
    const pathParts = String(pathParam || "").split("/").filter(Boolean);
    const routeId = pathParts.length > 1 ? decodeURIComponent(pathParts[1]).trim() : "";
    if (routeId && routeId.toLowerCase() !== batchId.toLowerCase()) {
      deny(res, 400, "batches_master write rejected: payload.batch_id must match route ID.");
      return false;
    }
  }
  return true;
};

const buildBaseSync = (fullSync) => ({
  items: Array.isArray(fullSync?.items) ? fullSync.items : [],
  products: Array.isArray(fullSync?.products) ? fullSync.products : [],
  categories: Array.isArray(fullSync?.categories) ? fullSync.categories : [],
  batches: Array.isArray(fullSync?.batches) ? fullSync.batches : [],
  batch_events: Array.isArray(fullSync?.batch_events) ? fullSync.batch_events : [],
  equipment: Array.isArray(fullSync?.equipment) ? fullSync.equipment : [],
  bpr_snapshots: Array.isArray(fullSync?.bpr_snapshots) ? fullSync.bpr_snapshots : [],
  documents: Array.isArray(fullSync?.documents) ? fullSync.documents : [],
});

const BOOTSTRAP_SYNC_TABS = ["master", "inventory", "manufacturing", "bpr", "settings"];

const canRoleBootstrapSync = (role, email) => canViewAnyTab(role, BOOTSTRAP_SYNC_TABS, email);

const buildRoleFilteredSync = (fullSync, role, email) => {
  const filtered = buildBaseSync(fullSync);
  filtered.recipes =
    canViewAnyScope(role, SENSITIVE_SCOPE_TABS.bom, email) && Array.isArray(fullSync?.recipes)
      ? fullSync.recipes
      : [];
  filtered.transactions =
    canViewAnyScope(role, SENSITIVE_SCOPE_TABS.transactions, email) && Array.isArray(fullSync?.transactions)
      ? fullSync.transactions
      : [];
  filtered.raw_component_lot =
    canViewAnyScope(role, SENSITIVE_SCOPE_TABS.transactions, email) && Array.isArray(fullSync?.raw_component_lot)
      ? fullSync.raw_component_lot
      : [];
  filtered.batch_costs =
    canViewAnyScope(role, SENSITIVE_SCOPE_TABS.transactions, email) && Array.isArray(fullSync?.batch_costs)
      ? fullSync.batch_costs
      : [];
  return filtered;
};

app.use(async (_req, _res, next) => {
  await refreshRuntimeAccessPolicy(false);
  next();
});

const buildAccessPolicyUpsertPayload = (input, actorEmail) => {
  const shape = buildPolicyShape();
  const email = normalizeEmail(input?.email || input?.id);
  const role = String(input?.role || "").toUpperCase().trim();

  if (!email) return { error: "Email is required." };
  if (!shape.roleIds.has(role)) return { error: `Invalid role '${role}'.` };

  const tabs = sanitizeTabsInput(input?.tabs, shape.tabIds);
  const subTabs = sanitizeSubTabsInput(input?.subTabs, shape.subTabsByTab);
  const actions = sanitizeActionsInput(input?.actions, shape.actionKeys);

  return {
    payload: {
      id: email,
      email,
      role,
      tabs,
      subTabs,
      actions,
      updatedBy: actorEmail || "system",
      updatedAt: new Date().toISOString(),
    },
  };
};

const writeAccessPolicyRow = async (rowPayload) => {
  const normalizedId = normalizeEmail(rowPayload?.id);
  if (!normalizedId) {
    return { status: 400, text: JSON.stringify({ error: "Invalid policy row ID." }), contentType: "application/json" };
  }

  // Update-first strategy guarantees existing policy rows are editable even with stale cache.
  const updateAttempt = await fetchSheets({
    pathParam: `${ACCESS_POLICY_PATH}/${encodeURIComponent(normalizedId)}`,
    methodParam: "PUT",
    rawBody: JSON.stringify(rowPayload),
  });
  const updateError = getUpstreamError(updateAttempt);
  if (!updateError) {
    return updateAttempt;
  }

  const insertAttempt = await fetchSheets({
    pathParam: ACCESS_POLICY_PATH,
    methodParam: "POST",
    rawBody: JSON.stringify(rowPayload),
  });
  const insertError = getUpstreamError(insertAttempt);
  if (!insertError) {
    return insertAttempt;
  }

  return {
    status: insertError.status || updateError.status || 400,
    text: JSON.stringify({
      error: insertError.message || updateError.message || "Access policy write failed.",
      updateError: updateError.message,
      insertError: insertError.message,
    }),
    contentType: "application/json",
  };
};

const ensureAccessPolicyRowForUser = async (email, role) => {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !role) return;

  const rows = await refreshRuntimeAccessPolicy(false);
  const exists = (Array.isArray(rows) ? rows : []).some((row) => {
    return normalizeEmail(row?.email || row?.id) === normalizedEmail;
  });
  if (exists) return;

  const effective = getEffectiveAccessContext(normalizedEmail);
  if (!effective?.role) return;

  const payload = {
    id: normalizedEmail,
    email: normalizedEmail,
    role: effective.role,
    tabs: effective.tabs || {},
    subTabs: effective.subTabs || {},
    actions: effective.actions || {},
    updatedBy: normalizedEmail,
    updatedAt: new Date().toISOString(),
  };

  const upstream = await writeAccessPolicyRow(payload);
  const upstreamError = getUpstreamError(upstream);
  if (upstreamError) {
    throw new Error(`Auto-provision failed for ${normalizedEmail}: ${upstreamError.message}`);
  }
  await refreshRuntimeAccessPolicy(true);
};

app.get("/api/app-version", (_req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  return res.json({
    version: appVersion,
    deployedAt: serverStartedAt,
  });
});

app.post("/api/system-events/integrity-warning", async (req, res) => {
  const { email, role } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");

  const input = getBodyObject(req.body);
  if (!input || typeof input !== "object") {
    return deny(res, 400, "Invalid JSON payload.");
  }

  const category = String(input.category || "DATA_INTEGRITY").trim() || "DATA_INTEGRITY";
  const actionType = String(input.actionType || "WARNING").trim() || "WARNING";
  const entityId = String(input.entityId || "").trim() || "unknown";
  const details = String(input.details || "").trim() || "System integrity warning reported by client.";
  const diffPayload =
    input.diffPayload && typeof input.diffPayload === "object" && !Array.isArray(input.diffPayload)
      ? input.diffPayload
      : {};
  const logId = createAuditLogId();

  try {
    const upstream = await fetchSheets({
      pathParam: "/system_audit_log",
      methodParam: "POST",
      rawBody: JSON.stringify({
        log_id: logId,
        timestamp: new Date().toISOString(),
        actor: email || "system",
        category,
        action_type: actionType,
        entity_id: entityId,
        details,
        diff_payload: diffPayload,
      }),
    });
    const upstreamError = getUpstreamError(upstream);
    if (upstreamError) {
      return res.status(upstreamError.status || 400).send(
        upstream.text || JSON.stringify({ error: upstreamError.message }),
      );
    }
    return res.json({ success: true, logId });
  } catch (error) {
    console.error("Integrity warning audit write failed:", error);
    return res.status(502).json({ error: "Failed to write system audit log." });
  }
});

app.get("/api/access-policy/me", async (req, res) => {
  const { email, role } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");
  try {
    await ensureAccessPolicyRowForUser(email, role);
  } catch (error) {
    console.error("Access policy auto-provision warning:", error);
  }
  return res.json(getEffectiveAccessContext(email));
});

app.get("/api/access-policy", async (req, res) => {
  const { role } = resolveRequestContext(req);
  if (!isAdminRole(role)) return deny(res, 403, "Forbidden: admin access required.");

  try {
    const rows = await refreshRuntimeAccessPolicy(true);
    return res.json({ rows: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error("Access policy list failed:", error);
    return res.status(502).send("Access policy list failed.");
  }
});

app.put("/api/access-policy", async (req, res) => {
  const { email: actorEmail, role } = resolveRequestContext(req);
  if (!isAdminRole(role)) return deny(res, 403, "Forbidden: admin access required.");

  const input = getBodyObject(req.body);
  if (!input || typeof input !== "object") {
    return deny(res, 400, "Invalid JSON payload.");
  }

  const { payload, error } = buildAccessPolicyUpsertPayload(input, actorEmail);
  if (error) return deny(res, 400, error);

  try {
    const upstream = await writeAccessPolicyRow(payload);
    const upstreamError = getUpstreamError(upstream);
    if (upstreamError) {
      return res.status(upstreamError.status || 400).send(
        upstream.text || JSON.stringify({ error: upstreamError.message }),
      );
    }

    const rows = await refreshRuntimeAccessPolicy(true);
    return res.json({ success: true, row: payload, rows: Array.isArray(rows) ? rows : [] });
  } catch (upsertError) {
    console.error("Access policy upsert failed:", upsertError);
    return res.status(502).send("Access policy upsert failed.");
  }
});

app.delete("/api/access-policy/:email", async (req, res) => {
  const { role } = resolveRequestContext(req);
  if (!isAdminRole(role)) return deny(res, 403, "Forbidden: admin access required.");

  const targetEmail = normalizeEmail(req.params.email);
  if (!targetEmail) return deny(res, 400, "Email is required.");

  try {
    const upstream = await fetchSheets({
      pathParam: `${ACCESS_POLICY_PATH}/${encodeURIComponent(targetEmail)}`,
      methodParam: "DELETE",
    });

    const upstreamError = getUpstreamError(upstream);
    if (upstreamError) {
      return res.status(upstreamError.status || 400).send(
        upstream.text || JSON.stringify({ error: upstreamError.message }),
      );
    }

    const rows = await refreshRuntimeAccessPolicy(true);
    return res.json({ success: true, rows: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    console.error("Access policy delete failed:", error);
    return res.status(502).send("Access policy delete failed.");
  }
});

app.get("/healthz", (_req, res) => {
  res.status(200).send("ok");
});

app.get("/api/ai/status", (_req, res) => {
  res.json({ configured: Boolean(geminiApiKey) });
});

app.post("/api/ai/generate", async (req, res) => {
  if (!geminiApiKey) {
    return res.status(503).send("GEMINI_API_KEY is not configured on server.");
  }

  const { model, contents } = req.body ?? {};
  if (!model || !contents) {
    return res.status(400).send("Missing required payload: model, contents.");
  }

  try {
    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const response = await ai.models.generateContent({ model, contents });
    return res.json({ text: response.text || "" });
  } catch (error) {
    console.error("Gemini proxy error:", error);
    return res.status(502).send("Gemini request failed.");
  }
});

app.get("/api/sync/base", async (req, res) => {
  const { role, email } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");

  try {
    const upstream = await fetchSheets({ pathParam: "/sync_all", methodParam: "GET" });
    if (upstream.status < 200 || upstream.status >= 300) {
      return res.status(upstream.status).send(upstream.text);
    }
    const fullSync = parseJsonSafe(upstream.text);
    return res.json(buildBaseSync(fullSync));
  } catch (error) {
    console.error("Base sync error:", error);
    return res.status(502).send("Base sync failed.");
  }
});

app.get("/api/sync/bom", async (req, res) => {
  const { role, email } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");
  if (!canViewAnyScope(role, SENSITIVE_SCOPE_TABS.bom, email)) {
    return deny(res, 403, "Forbidden: role cannot access BOM data.");
  }

  try {
    const upstream = await fetchSheets({ pathParam: "/recipes", methodParam: "GET" });
    if (upstream.status < 200 || upstream.status >= 300) {
      return res.status(upstream.status).send(upstream.text);
    }
    const recipes = parseJsonSafe(upstream.text);
    return res.json({ recipes: Array.isArray(recipes) ? recipes : [] });
  } catch (error) {
    console.error("BOM sync error:", error);
    return res.status(502).send("BOM sync failed.");
  }
});

app.get("/api/sync/transactions", async (req, res) => {
  const { role, email } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");
  if (!canViewAnyScope(role, SENSITIVE_SCOPE_TABS.transactions, email)) {
    return deny(res, 403, "Forbidden: role cannot access transaction data.");
  }

  try {
    const [txRes, lotRes, costRes] = await Promise.all([
      fetchSheets({ pathParam: "/inventory_ledger", methodParam: "GET" }),
      fetchSheets({ pathParam: "/raw_component_lot", methodParam: "GET" }),
      fetchSheets({ pathParam: "/batch_costing_ledger", methodParam: "GET" }),
    ]);

    const bad = [txRes, lotRes, costRes].find(r => r.status < 200 || r.status >= 300);
    if (bad) {
      return res.status(bad.status).send(bad.text);
    }

    return res.json({
      transactions: Array.isArray(parseJsonSafe(txRes.text)) ? parseJsonSafe(txRes.text) : [],
      raw_component_lot: Array.isArray(parseJsonSafe(lotRes.text)) ? parseJsonSafe(lotRes.text) : [],
      batch_costs: Array.isArray(parseJsonSafe(costRes.text)) ? parseJsonSafe(costRes.text) : [],
    });
  } catch (error) {
    console.error("Transaction sync error:", error);
    return res.status(502).send("Transaction sync failed.");
  }
});

app.get("/api/sync/bootstrap", async (req, res) => {
  const { role, email } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");
  if (!canRoleBootstrapSync(role, email)) {
    return deny(res, 403, "Forbidden: role cannot sync data.");
  }

  try {
    const upstream = await fetchSheets({ pathParam: "/sync_all", methodParam: "GET" });
    if (upstream.status < 200 || upstream.status >= 300) {
      return res.status(upstream.status).send(upstream.text);
    }
    const fullSync = parseJsonSafe(upstream.text);
    return res.json(buildRoleFilteredSync(fullSync, role, email));
  } catch (error) {
    console.error("Bootstrap sync error:", error);
    return res.status(502).send("Bootstrap sync failed.");
  }
});

app.all("/api/sheets", async (req, res) => {
  if (!sheetsApiUrl) {
    return res.status(503).send("GOOGLE_SHEETS_API_URL is not configured on server.");
  }

  const { role, email } = resolveRequestContext(req);
  if (!role) return deny(res, 401, "Unauthorized: invited user context is required.");

  try {
    const pathParam = typeof req.query.path === "string" ? req.query.path : "";
    const methodParam = typeof req.query.method === "string" ? req.query.method : "GET";
    const entityName = String(pathParam || "").replace(/^\/+/, "").split("/")[0] || "";

    if (pathParam === "/sync_all") {
      if (!canRoleBootstrapSync(role, email)) {
        return deny(res, 403, "Forbidden: role cannot sync data.");
      }
      const upstream = await fetchSheets({
        pathParam,
        methodParam,
        rawBody: typeof req.body === "string" ? req.body : req.body ? JSON.stringify(req.body) : undefined,
      });
      const fullSync = parseJsonSafe(upstream.text);
      if (upstream.status >= 200 && upstream.status < 300 && fullSync) {
        return res.json(buildRoleFilteredSync(fullSync, role, email));
      }
      res.status(upstream.status);
      res.set("Content-Type", upstream.contentType);
      return res.send(upstream.text);
    }

    if (entityName) {
      const ok = authorizeEntityAccess(res, role, email, entityName, methodParam);
      if (!ok) return;
      if (entityName === "batches_master") {
        const valid = validateBatchMasterWrite(req, res, methodParam, pathParam);
        if (!valid) return;
      }
    }

    const rawBody =
      typeof req.body === "string" ? req.body : req.body ? JSON.stringify(req.body) : undefined;

    const upstream = await fetchSheets({ pathParam, methodParam, rawBody });
    res.status(upstream.status);
    res.set("Content-Type", upstream.contentType);
    return res.send(upstream.text);
  } catch (error) {
    console.error("Sheets proxy error:", error);
    return res.status(502).send("Google Sheets request failed.");
  }
});

// Serve Vite build output
app.use(express.static(path.join(__dirname, "dist")));

// SPA fallback
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "dist", "index.html"));
});

// IMPORTANT: listen on 0.0.0.0 and on process.env.PORT
app.listen(port, "0.0.0.0", () => {
  console.log(`Listening on ${port}`);
});
