import { getSheetsApiUrl } from '../constants';
import { sanitizeLedgerWritePayload as sanitizeLedgerByContract } from './ledgerWriteContract';
import { COMPONENT_KEYS } from './sheetsSchema';
import { BomVariantMeta } from './bomVariants';
import { 
  InventoryTransaction, 
  RawComponentLot, 
  BatchRecord, 
  BatchStageEvent, 
  BatchCostPosting,
  Component,
  Product,
  CategoryMaster,
  BOMItem,
  PlanningReport
} from '../types';

let apiUserEmail = '';

export const setApiUserContext = (email: string | null | undefined) => {
  apiUserEmail = (email || '').toLowerCase().trim();
};

const buildHeaders = (): HeadersInit => {
  const headers: Record<string, string> = {
    'Content-Type': 'text/plain;charset=utf-8',
  };
  if (apiUserEmail) headers['X-User-Email'] = apiUserEmail;
  return headers;
};

const apiRequest = async <T>(endpoint: string, method: string, payload?: any): Promise<T> => {
  const baseUrl = getSheetsApiUrl();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  const url = new URL(baseUrl, origin);
  url.searchParams.append('path', endpoint);
  url.searchParams.append('method', method);

  const response = await fetch(url.toString(), {
    method: 'POST', // Apps Script web apps generally use POST for payload transmission
    // Use text/plain to avoid CORS preflight (OPTIONS) which GAS doesn't handle well.
    // The backend script will still parse the body as JSON.
    headers: buildHeaders(),
    body: payload ? JSON.stringify(payload) : undefined,
  });

  const responseText = await response.text();
  let parsed: any = null;
  try {
    parsed = responseText ? JSON.parse(responseText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const errorMessage =
      (parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error) ||
      responseText ||
      `API Error: ${response.status}`;
    throw new Error(errorMessage);
  }

  // Apps Script often returns logical errors with HTTP 200 and payload { error, status }.
  if (parsed && typeof parsed === 'object') {
    const logicalStatus = Number((parsed as any).status);
    const logicalError = typeof (parsed as any).error === 'string' ? (parsed as any).error : '';
    if (logicalError || (!Number.isNaN(logicalStatus) && logicalStatus >= 400)) {
      throw new Error(logicalError || `API Error: ${logicalStatus}`);
    }
    return parsed as T;
  }

  return (responseText as unknown) as T;
};

const ITEMS_MASTER_ALLOWED_KEYS = new Set<string>(COMPONENT_KEYS as readonly string[]);

const sanitizeItemsMasterPayload = <T extends Record<string, any>>(item: T): T => {
  if (!item || typeof item !== 'object') return item;
  const sanitized: Record<string, any> = {};
  Object.entries(item as Record<string, any>).forEach(([key, value]) => {
    if (ITEMS_MASTER_ALLOWED_KEYS.has(key)) {
      sanitized[key] = value;
    }
  });
  return sanitized as T;
};

const sanitizeLedgerPayloadForWrite = <T extends Record<string, any>>(payload: T): T =>
  sanitizeLedgerByContract(payload, 'Ledger Write Guard');

const sanitizeBatchPayloadForWrite = (batch: Partial<BatchRecord>): Record<string, any> => {
  const payload = { ...(batch || {}) } as Record<string, any>;
  const batchId = String(payload.batch_id ?? payload.id ?? '').trim();
  if (batchId) payload.batch_id = batchId;
  // Keep legacy status headers synchronized for sheets still using old column names.
  if (payload.status !== undefined) {
    payload.current_status = payload.status;
    payload.batch_status = payload.status;
    payload.state = payload.status;
  }
  // Keep legacy batch-type/link headers synchronized for schema-resilient sheets.
  if (payload.batchType !== undefined) {
    payload.batch_type = payload.batchType;
  }
  if (payload.parentBulkBatchId !== undefined) {
    payload.parent_bulk_batch_id = payload.parentBulkBatchId;
    payload.parent_bulk_id = payload.parentBulkBatchId;
    payload.bulk_parent_batch_id = payload.parentBulkBatchId;
  }
  // Prevent re-creating legacy `id` column in batches_master.
  delete payload.id;
  return payload;
};

const syncRequest = async <T>(path: string): Promise<T> => {
  const response = await fetch(path, {
    method: 'GET',
    headers: buildHeaders(),
  });

  const responseText = await response.text();
  let parsed: any = null;
  try {
    parsed = responseText ? JSON.parse(responseText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const errorMessage =
      (parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error) ||
      responseText ||
      `API Error: ${response.status}`;
    throw new Error(errorMessage);
  }

  if (parsed && typeof parsed === 'object') {
    const logicalStatus = Number((parsed as any).status);
    const logicalError = typeof (parsed as any).error === 'string' ? (parsed as any).error : '';
    if (logicalError || (!Number.isNaN(logicalStatus) && logicalStatus >= 400)) {
      throw new Error(logicalError || `API Error: ${logicalStatus}`);
    }
    return parsed as T;
  }

  return (responseText as unknown) as T;
};

const serverRequest = async <T>(path: string, method: string, payload?: any): Promise<T> => {
  const response = await fetch(path, {
    method,
    headers: buildHeaders(),
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });

  const responseText = await response.text();
  let parsed: any = null;
  try {
    parsed = responseText ? JSON.parse(responseText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const errorMessage =
      (parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error) ||
      responseText ||
      `API Error: ${response.status}`;
    throw new Error(errorMessage);
  }

  if (parsed && typeof parsed === 'object') {
    const logicalStatus = Number((parsed as any).status);
    const logicalError = typeof (parsed as any).error === 'string' ? (parsed as any).error : '';
    if (logicalError || (!Number.isNaN(logicalStatus) && logicalStatus >= 400)) {
      throw new Error(logicalError || `API Error: ${logicalStatus}`);
    }
    return parsed as T;
  }

  return (responseText as unknown) as T;
};

export interface AccessPolicyApiEntry {
  id: string;
  email: string;
  role: string;
  tabs?: Record<string, string>;
  subTabs?: Record<string, Record<string, string>>;
  actions?: Record<string, boolean>;
  updatedBy?: string;
  updatedAt?: string;
}

export interface AccessPolicyMeResponse {
  email: string;
  role: string | null;
  tabs: Record<string, string>;
  subTabs: Record<string, Record<string, string>>;
  actions: Record<string, boolean>;
}

export interface SystemIntegrityWarningPayload {
  category: string;
  actionType: string;
  entityId: string;
  details: string;
  diffPayload?: Record<string, unknown>;
}

export interface AppVersionResponse {
  version: string;
  deployedAt: string;
}

// Data Synchronization (split by sensitivity)
export const syncBootstrapData = () => syncRequest<any>('/api/sync/bootstrap');
export const syncBaseData = () => syncRequest<any>('/api/sync/base');
export const syncBomData = () => syncRequest<any>('/api/sync/bom');
export const syncTransactionData = () => syncRequest<any>('/api/sync/transactions');
export const syncAllData = () => apiRequest<any>('/sync_all', 'GET');
export const getMyAccessPolicy = () => syncRequest<AccessPolicyMeResponse>('/api/access-policy/me');
export const getAppVersion = () => syncRequest<AppVersionResponse>(`/api/app-version?ts=${Date.now()}`);
export const reportSystemIntegrityWarning = (payload: SystemIntegrityWarningPayload) =>
  serverRequest<{ success: boolean; logId: string }>('/api/system-events/integrity-warning', 'POST', payload);
export const getAccessPolicyRows = async (): Promise<AccessPolicyApiEntry[]> => {
  const response = await syncRequest<{ rows?: AccessPolicyApiEntry[] }>('/api/access-policy');
  return Array.isArray(response?.rows) ? response.rows : [];
};
export const upsertAccessPolicyRow = (payload: AccessPolicyApiEntry) =>
  serverRequest<{ success: boolean; row: AccessPolicyApiEntry; rows: AccessPolicyApiEntry[] }>('/api/access-policy', 'PUT', payload);
export const deleteAccessPolicyRow = (email: string) =>
  serverRequest<{ success: boolean; rows: AccessPolicyApiEntry[] }>(`/api/access-policy/${encodeURIComponent(email)}`, 'DELETE');

// Ledger Transactions
export const addLedgerTxn = (tx: Partial<InventoryTransaction>) =>
  apiRequest<any>('/inventory_ledger', 'POST', sanitizeLedgerPayloadForWrite((tx || {}) as Record<string, any>));
export const updateLedgerTxn = (id: string, updates: Partial<InventoryTransaction>) => 
    apiRequest<any>(
      `/inventory_ledger/${id}`,
      'PUT',
      sanitizeLedgerPayloadForWrite((updates || {}) as Record<string, any>)
    );
export const deleteLedgerTxn = (id: string) => apiRequest<any>(`/inventory_ledger/${id}`, 'DELETE');

// Raw Component Lots (QC)
export const addRawComponentLot = (lot: Partial<RawComponentLot>) => apiRequest<any>('/raw_component_lot', 'POST', lot);
export const updateRawComponentLot = (id: string, updates: Partial<RawComponentLot>) => 
    apiRequest<any>(`/raw_component_lot/${id}`, 'PUT', updates);
export const deleteRawComponentLot = (id: string) => apiRequest<any>(`/raw_component_lot/${id}`, 'DELETE');

// Batches
export const createBatch = (batch: Partial<BatchRecord>) =>
  apiRequest<BatchRecord>('/batches_master', 'POST', sanitizeBatchPayloadForWrite(batch));
export const updateBatch = (id: string, patch: Partial<BatchRecord>) => {
  const payload = sanitizeBatchPayloadForWrite(patch);
  const recordId = String(payload.batch_id || id || '').trim();
  return apiRequest<BatchRecord>(`/batches_master/${recordId}`, 'PUT', payload);
};
export const deleteBatch = (id: string) => apiRequest<any>(`/batches_master/${id}`, 'DELETE');

// Batch Events & Costs
export const addBatchEvent = (event: Omit<BatchStageEvent, 'id' | 'createdAt' | 'updatedAt'>) => apiRequest<any>('/batch_events_ledger', 'POST', event);
export const addBatchCost = (cost: Omit<BatchCostPosting, 'posted_at'>) => apiRequest<any>('/batch_costs_ledger', 'POST', cost);

// Master Data
export const upsertItemsMaster = (item: Component) =>
  apiRequest<any>('/items_master', 'POST', sanitizeItemsMasterPayload(item as Record<string, any>));
export const updateItemsMaster = (id: string, item: Component) =>
  apiRequest<any>(`/items_master/${id}`, 'PUT', sanitizeItemsMasterPayload(item as Record<string, any>));
export const deleteItemsMaster = (id: string) => apiRequest<any>(`/items_master/${id}`, 'DELETE');

export const createProduct = (product: Product) => apiRequest<any>('/products_master', 'POST', product);
export const updateProduct = (id: string, product: Product) => apiRequest<any>(`/products_master/${id}`, 'PUT', product);
export const deleteProduct = (id: string) => apiRequest<any>(`/products_master/${id}`, 'DELETE');

export const createCategory = (cat: Partial<CategoryMaster>) => apiRequest<any>('/items_category_master', 'POST', cat);

type MasterRenameEntityType = 'PRODUCT' | 'COMPONENT';

interface MasterRenamePayload {
  entityType: MasterRenameEntityType;
  oldId: string;
  newId: string;
  record: Partial<Product> | Partial<Component>;
  user?: string;
}

export const renameMasterId = (payload: MasterRenamePayload) =>
  apiRequest<any>('/master_id_rename', 'POST', payload);

interface BatchReferenceRenamePayload {
  oldId: string;
  newId: string;
  record: Partial<BatchRecord>;
  user?: string;
}

export const renameBatchReference = (payload: BatchReferenceRenamePayload) =>
  apiRequest<any>('/batch_reference_rename', 'POST', {
    ...payload,
    record: sanitizeBatchPayloadForWrite(payload.record || {}),
  });

// Documents & Recipes
export const createDocument = (doc: any) => apiRequest<any>('/documents', 'POST', doc);
export const updateDocument = (id: string, updates: any) => apiRequest<any>(`/documents/${id}`, 'PUT', updates);
interface SaveRecipeBatchOptions {
  bomVariantId?: string;
  bomVariantName?: string;
  isDefaultVariant?: boolean;
  variantSortOrder?: number;
  variantMeta?: BomVariantMeta[];
}

export const saveRecipeBatch = (
  skuId: string,
  bomLines: Partial<BOMItem>[],
  user: string,
  options: SaveRecipeBatchOptions = {}
) =>
  apiRequest<any>('/recipes_batch', 'POST', {
    sku_id: skuId,
    lines: bomLines,
    user,
    ...options
  });

// Planning Reports
export const getPlanningReports = () => apiRequest<PlanningReport[]>('/planning_reports', 'GET');
export const savePlanningReport = (report: PlanningReport) => apiRequest<any>('/planning_reports', 'POST', report);
export const updatePlanningReport = (id: string, updates: Partial<PlanningReport>) =>
  apiRequest<any>(`/planning_reports/${id}`, 'PUT', updates);
