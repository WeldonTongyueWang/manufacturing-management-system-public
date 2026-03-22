
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { auth } from './lib/firebase';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import {
  isUserAllowed,
  getUserRole,
  getAllowedTabs,
  canEditTab,
  canAccessBomData,
  canAccessTransactionData,
  setRuntimeAccessPolicyRows,
  getRuntimeAccessPolicyRows,
  clearRuntimeAccessPolicyRows,
} from './config/accessControl';
import { Layout } from './components/Layout';
import { LoginView } from './components/LoginView';
import { InventoryManagerView } from './components/inventory/InventoryManagerView';
import { MasterDataView } from './components/MasterDataView';
import { ManufacturingPlanningView } from './components/ManufacturingPlanningView';
import { BatchProductionRecordView } from './components/BatchProductionRecordView';
import { SettingsView } from './components/SettingsView';
import { FirestoreHealthCheck } from './components/FirestoreHealthCheck';
import { 
  Component, Product, BOMItem, InventoryTransaction, 
  BatchRecord, BatchStageEvent, BatchCostPosting, RawComponentLot, 
  CategoryMaster, IngredientBatch, AppSettings, ProductBatch
} from './types';
import { MOCK_INVENTORY, MOCK_PRODUCTS, MOCK_BOM, MOCK_SUPPLIERS, MOCK_OPEN_PO } from './constants';
import { 
  syncBootstrapData,
  syncBaseData,
  syncBomData,
  syncTransactionData,
  addLedgerTxn, 
  updateLedgerTxn, 
  deleteLedgerTxn, 
  addRawComponentLot, 
  updateRawComponentLot, 
  deleteRawComponentLot,
  createBatch, 
  updateBatch, 
  deleteBatch,
  addBatchEvent, 
  addBatchCost,
  upsertItemsMaster,
  updateItemsMaster,
  deleteItemsMaster,
  createProduct,
  updateProduct,
  deleteProduct,
  renameMasterId,
  renameBatchReference as renameBatchReferenceRequest,
  createCategory,
  setApiUserContext,
  getMyAccessPolicy,
  getAppVersion,
  reportSystemIntegrityWarning,
  createDocument,
  updateDocument
} from './services/sheetsApi';
import { normalizeObjects } from './services/sheetAdapter';
import { normalizeBomLine } from './services/bomVariants';
import { validateAndNormalizeTransactions } from './services/transactionSchema';
import { computeLedgerStockLevels, assertLedgerStockSnapshot } from './services/ledgerStock';
import { buildBatchSkuDefaults } from './services/batchSkuDefaults';
import { resolveLedgerEventTime } from './services/ledgerTime';
import { 
  COMPONENT_KEYS, 
  PRODUCT_KEYS, 
  BOM_KEYS, 
  INVENTORY_TRANSACTION_KEYS, 
  BATCH_MASTER_KEYS, 
  BATCH_EVENT_KEYS, 
  BATCH_COST_KEYS, 
  CATEGORY_KEYS 
} from './services/sheetsSchema';
type AuthUser = { email?: string | null } | null;
type PersistentBanner = {
  id: string;
  tone: 'warning' | 'danger';
  title: string;
  message: string;
  dismissible: boolean;
};

// Define Keys for RawComponentLot locally as they aren't exported in schema
const RAW_LOT_KEYS = [
  'qc_number', 'itemId', 'received_qty', 'unit', 'unit_price', 
  'location', 'supplier', 'deliveryDate', 'mfgBatch', 'mfgDate', 
  'expDate', 'qcStatus', 'qcNotes', 'coaStored', 'sdsStored', 
  'tdsStored', 'ph', 'titration', 'appearance', 'lodMoisture', 'cfu', 'manufacturer',
  'checkMaterial', 'checkPrinting', 'checkSize',
  'checkCorrectItem', 'checkCorrectQuantity', 'history',
  'createdAt', 'updatedAt', 'createdBy', 'updatedBy'
] as const;
const DEPRECATED_ITEM_MASTER_STOCK_HEADERS = ['on_hand_qty', 'stock_by_location'] as const;
const DEPRECATED_PRODUCT_HEADERS = ['on_hand_qty', 'stock_by_location', 'min_batch_kg', 'default_batch_kg', 'time_per_kg'] as const;
const BATCH_SKU_DEFAULT_HEADERS = ['default_batch_kg', 'time_per_kg'] as const;
const USE_SINGLE_BOOTSTRAP_SYNC =
  String((import.meta as any).env?.VITE_SYNC_BOOTSTRAP_MODE || '').trim().toLowerCase() === 'single';
const LAST_ACTIVITY_AT_KEY = 'mms.lastActivityAt';
const INACTIVITY_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const APP_VERSION_POLL_MS = 60 * 1000;

const normalizeLedgerRowsForVerify = (rows: unknown[]): InventoryTransaction[] =>
  validateAndNormalizeTransactions(
    normalizeObjects<InventoryTransaction>(
      Array.isArray(rows) ? rows : [],
      INVENTORY_TRANSACTION_KEYS
    )
  );

const normalizeSingleLedgerRowForVerify = (row: unknown): InventoryTransaction | null =>
  normalizeLedgerRowsForVerify(row === undefined || row === null ? [] : [row])[0] || null;

const readLastActivityAt = (): number | null => {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(LAST_ACTIVITY_AT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const writeLastActivityAt = (value: number) => {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(LAST_ACTIVITY_AT_KEY, String(value));
};

const clearLastActivityAt = () => {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(LAST_ACTIVITY_AT_KEY);
};

const isInactiveSessionExpired = (lastActivityAt: number | null, now = Date.now()): boolean => {
  if (!lastActivityAt) return false;
  return now - lastActivityAt >= INACTIVITY_MAX_AGE_MS;
};

const warnLedgerMigrationGaps = (rows: any[]) => {
  const isDev = typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.DEV);
  if (!isDev || !Array.isArray(rows)) return;

  const missingCreatedAt: string[] = [];
  const hasLegacyDate: string[] = [];
  const hasLegacyPricePerUnit: string[] = [];

  rows.forEach((row, idx) => {
    if (!row || typeof row !== 'object') return;
    const id = String((row as any).id ?? `row:${idx + 2}`);

    const createdAt = (row as any).createdAt;
    if (createdAt === undefined || createdAt === null || String(createdAt).trim() === '') {
      missingCreatedAt.push(id);
    }
    if (Object.prototype.hasOwnProperty.call(row, 'date')) {
      hasLegacyDate.push(id);
    }
    if (Object.prototype.hasOwnProperty.call(row, 'pricePerUnit')) {
      hasLegacyPricePerUnit.push(id);
    }
  });

  if (missingCreatedAt.length > 0 || hasLegacyDate.length > 0 || hasLegacyPricePerUnit.length > 0) {
    console.warn('[Ledger Migration Warning] Legacy ledger fields detected after Phase 2 migration.', {
      missingCreatedAtCount: missingCreatedAt.length,
      legacyDateCount: hasLegacyDate.length,
      legacyPricePerUnitCount: hasLegacyPricePerUnit.length,
      sampleMissingCreatedAt: missingCreatedAt.slice(0, 10),
      sampleLegacyDate: hasLegacyDate.slice(0, 10),
      sampleLegacyPricePerUnit: hasLegacyPricePerUnit.slice(0, 10),
    });
  }
};

const resolveBatchIdentity = (batch: Partial<BatchRecord> | null | undefined): string => {
  if (!batch || typeof batch !== 'object') return '';
  const canonical = String((batch as any).batch_id ?? batch.id ?? '').trim();
  if (canonical) return canonical;
  return String(batch.batch_number ?? '').trim();
};

const normalizeBatchIdentity = (batch: BatchRecord): BatchRecord => {
  const resolvedId = resolveBatchIdentity(batch);
  return {
    ...batch,
    id: resolvedId,
    batch_id: resolvedId || undefined,
  };
};

const sameBatchIdentity = (left: unknown, right: unknown): boolean =>
  String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();

const remapBatchReference = (value: unknown, oldId: string, newId: string): string => {
  const current = String(value || '').trim();
  return sameBatchIdentity(current, oldId) ? newId : current;
};

const App: React.FC = () => {
  const [user, setUser] = useState<AuthUser>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('inventory');
  
  // Data Loading State
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [, setPolicyRefreshToken] = useState(0);
  const [persistentBanner, setPersistentBanner] = useState<PersistentBanner | null>(null);
  const [refreshCountdown, setRefreshCountdown] = useState<number | null>(null);
  const initialAppVersionRef = useRef<string | null>(null);
  const forceRefreshTimeoutRef = useRef<number | null>(null);
  const inactivityTimeoutRef = useRef<number | null>(null);
  const lastActivityRecordedAtRef = useRef<number>(0);

  // Application State
  const [appSettings, setAppSettings] = useState<AppSettings>({
    targetDaysOfCover: 30,
    capacityHoursPerShift: 8,
    weights: { urgency: 5, priority: 3 },
    currentUser: '',
    googleSheetsApiUrl: ''
  });

  const [inventory, setInventory] = useState<Component[]>(MOCK_INVENTORY);
  const [products, setProducts] = useState<Product[]>(MOCK_PRODUCTS);
  const [bom, setBom] = useState<BOMItem[]>(MOCK_BOM);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [batchRecords, setBatchRecords] = useState<BatchRecord[]>([]);
  const [batchEvents, setBatchEvents] = useState<BatchStageEvent[]>([]);
  const [batchCosts, setBatchCosts] = useState<BatchCostPosting[]>([]);
  const [rawComponentLots, setRawComponentLots] = useState<RawComponentLot[]>([]);
  const [categories, setCategories] = useState<CategoryMaster[]>([]);
  const [documents, setDocuments] = useState<any[]>([]);

  const refreshMyAccessPolicy = async () => {
    if (!user?.email) {
      clearRuntimeAccessPolicyRows();
      setPolicyRefreshToken(prev => prev + 1);
      return;
    }
    try {
      const mePolicy = await getMyAccessPolicy();
      const currentRows = getRuntimeAccessPolicyRows();
      const meEmail = String(mePolicy.email || '').toLowerCase().trim();
      const otherRows = currentRows.filter((row) => String(row.email || '').toLowerCase().trim() !== meEmail);
      setRuntimeAccessPolicyRows([...otherRows, {
        id: mePolicy.email,
        email: mePolicy.email,
        role: mePolicy.role || undefined,
        tabs: mePolicy.tabs,
        subTabs: mePolicy.subTabs,
        actions: mePolicy.actions,
      }]);
      setPolicyRefreshToken(prev => prev + 1);
    } catch (error) {
      console.warn('Access policy refresh failed; falling back to local defaults.', error);
      clearRuntimeAccessPolicyRows();
      setPolicyRefreshToken(prev => prev + 1);
    }
  };

  // Initial Auth Check
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((currentUser) => {
      setAuthLoading(false);
      if (currentUser) {
        const storedLastActivityAt = readLastActivityAt();
        if (isInactiveSessionExpired(storedLastActivityAt)) {
          clearLastActivityAt();
          auth.signOut();
          setUser(null);
          setAuthError('You were logged out after 2 hours of inactivity. Please log in again.');
          return;
        }

        if (!storedLastActivityAt) {
          const now = Date.now();
          writeLastActivityAt(now);
          lastActivityRecordedAtRef.current = now;
        }

        if (isUserAllowed(currentUser.email || '')) {
          setUser(currentUser);
          setAppSettings(prev => ({ ...prev, currentUser: currentUser.email || '' }));
          setAuthError(null);
        } else {
          clearLastActivityAt();
          auth.signOut();
          setUser(null);
          setAuthError("Access Denied: Your email is not on the allowlist.");
        }
      } else {
        clearLastActivityAt();
        setUser(null);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user || typeof window === 'undefined') return;

    const signOutForInactivity = () => {
      clearLastActivityAt();
      if (inactivityTimeoutRef.current !== null) {
        window.clearTimeout(inactivityTimeoutRef.current);
        inactivityTimeoutRef.current = null;
      }
      void auth.signOut();
      setAuthError('You were logged out after 2 hours of inactivity. Please log in again.');
    };

    const scheduleInactivityTimeout = (lastActivityAt: number | null) => {
      if (inactivityTimeoutRef.current !== null) {
        window.clearTimeout(inactivityTimeoutRef.current);
      }

      if (!lastActivityAt) return;

      const remainingMs = INACTIVITY_MAX_AGE_MS - (Date.now() - lastActivityAt);
      if (remainingMs <= 0) {
        signOutForInactivity();
        return;
      }

      inactivityTimeoutRef.current = window.setTimeout(() => {
        signOutForInactivity();
      }, remainingMs);
    };

    const markActivity = () => {
      const now = Date.now();
      if (now - lastActivityRecordedAtRef.current < 1000) return;
      lastActivityRecordedAtRef.current = now;
      writeLastActivityAt(now);
      scheduleInactivityTimeout(now);
    };

    const initialLastActivityAt = readLastActivityAt();
    if (isInactiveSessionExpired(initialLastActivityAt)) {
      signOutForInactivity();
      return;
    }

    const normalizedLastActivityAt = initialLastActivityAt ?? Date.now();
    writeLastActivityAt(normalizedLastActivityAt);
    lastActivityRecordedAtRef.current = normalizedLastActivityAt;
    scheduleInactivityTimeout(normalizedLastActivityAt);

    const activityEvents: Array<keyof WindowEventMap> = ['mousedown', 'keydown', 'scroll', 'touchstart', 'focus'];
    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, markActivity, { passive: true });
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        markActivity();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, markActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (inactivityTimeoutRef.current !== null) {
        window.clearTimeout(inactivityTimeoutRef.current);
        inactivityTimeoutRef.current = null;
      }
    };
  }, [user]);

  const handleForceSync = async () => {
    if (!user) return;
    if (isInactiveSessionExpired(readLastActivityAt())) {
      clearLastActivityAt();
      await auth.signOut();
      setAuthError('You were logged out after 2 hours of inactivity. Please log in again.');
      return;
    }
    setIsSyncing(true);
    try {
      const email = user.email || '';
      const role = getUserRole(email);
      const canReadBom = canAccessBomData(role, email);
      const canReadTransactions = canAccessTransactionData(role, email);
      let baseData: any = {};
      let bomData: any = { recipes: [] };
      let txData: any = { transactions: [], raw_component_lot: [], batch_costs: [] };

      if (USE_SINGLE_BOOTSTRAP_SYNC) {
        const snapshot = await syncBootstrapData();
        baseData = snapshot || {};
        bomData = { recipes: canReadBom && Array.isArray(snapshot?.recipes) ? snapshot.recipes : [] };
        txData = canReadTransactions
          ? {
              transactions: Array.isArray(snapshot?.transactions) ? snapshot.transactions : [],
              raw_component_lot: Array.isArray(snapshot?.raw_component_lot) ? snapshot.raw_component_lot : [],
              batch_costs: Array.isArray(snapshot?.batch_costs) ? snapshot.batch_costs : []
            }
          : { transactions: [], raw_component_lot: [], batch_costs: [] };
      } else {
        [baseData, bomData, txData] = await Promise.all([
          syncBaseData(),
          canReadBom ? syncBomData() : Promise.resolve({ recipes: [] }),
          canReadTransactions ? syncTransactionData() : Promise.resolve({ transactions: [], raw_component_lot: [], batch_costs: [] }),
        ]);
      }

      const rawItems = Array.isArray(baseData.items) ? baseData.items : [];
      const hasDeprecatedItemStockHeaders = rawItems.some((row: any) =>
        row &&
        typeof row === 'object' &&
        DEPRECATED_ITEM_MASTER_STOCK_HEADERS.some(key => Object.prototype.hasOwnProperty.call(row, key))
      );
      if (hasDeprecatedItemStockHeaders) {
        console.warn('Deprecated master stock fields are not used; stock derives from inventory_ledger.');
      }
      const rawProducts = Array.isArray(baseData.products) ? baseData.products : [];
      const hasDeprecatedProductHeaders = rawProducts.some((row: any) =>
        row && typeof row === 'object' && DEPRECATED_PRODUCT_HEADERS.some(key => Object.prototype.hasOwnProperty.call(row, key))
      );
      if (hasDeprecatedProductHeaders) {
        console.warn(
          `[Schema Warning] Deprecated products_master headers detected (${DEPRECATED_PRODUCT_HEADERS.join(', ')}). ` +
          'These fields are ignored by the app and can be removed safely from the products master sheet.'
        );
      }
      const rawBatches = Array.isArray(baseData.batches) ? baseData.batches : [];
      if (rawBatches.length > 0) {
        BATCH_SKU_DEFAULT_HEADERS.forEach(header => {
          const hasHeader = rawBatches.some((row: any) =>
            row && typeof row === 'object' && Object.prototype.hasOwnProperty.call(row, header)
          );
          if (!hasHeader) {
            console.warn(
              `[Schema Warning] batches_master is missing '${header}' header. ` +
              'SKU defaults will fall back until this column is added.'
            );
          }
        });
      }

      setInventory(normalizeObjects<Component>(rawItems, COMPONENT_KEYS));
      setProducts(normalizeObjects<Product>(rawProducts, PRODUCT_KEYS));
      setCategories(normalizeObjects<CategoryMaster>(baseData.categories, CATEGORY_KEYS));
      setDocuments(Array.isArray(baseData.documents) ? baseData.documents : []);
      const normalizedBatches = normalizeObjects<BatchRecord>(rawBatches, BATCH_MASTER_KEYS)
        .map(normalizeBatchIdentity)
        .filter(b => String(b.id || '').trim() !== '');
      const batchDefaultConflicts = buildBatchSkuDefaults(normalizedBatches).conflicts;
      if (batchDefaultConflicts.length > 0) {
        console.warn('[Schema Warning] Conflicting batches_master SKU defaults detected. Latest non-empty value is used.', batchDefaultConflicts);
      }
      setBatchRecords(normalizedBatches);
      setBatchEvents(normalizeObjects<BatchStageEvent>(baseData.batch_events, BATCH_EVENT_KEYS));

      setBom(normalizeObjects<BOMItem>(bomData.recipes, BOM_KEYS).map(normalizeBomLine));

      warnLedgerMigrationGaps(txData.transactions);
      const normalizedTransactions = normalizeObjects<InventoryTransaction>(txData.transactions, INVENTORY_TRANSACTION_KEYS);
      setTransactions(validateAndNormalizeTransactions(normalizedTransactions)
        .sort((a,b) => new Date(resolveLedgerEventTime(b)).getTime() - new Date(resolveLedgerEventTime(a)).getTime()));

      setRawComponentLots(normalizeObjects<RawComponentLot>(txData.raw_component_lot, RAW_LOT_KEYS)
        .sort((a,b) => new Date(b.deliveryDate || b.createdAt || 0).getTime() - new Date(a.deliveryDate || a.createdAt || 0).getTime()));

      setBatchCosts(normalizeObjects<BatchCostPosting>(txData.batch_costs, BATCH_COST_KEYS));
      setLastSyncTime(new Date());
    } catch (error) {
      console.error("Failed to sync with Google Sheets:", error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Data Synchronization (Load from Google Sheets)
  useEffect(() => {
    setApiUserContext(user?.email || '');
  }, [user?.email]);

  useEffect(() => {
    refreshMyAccessPolicy();
  }, [user?.email]);

  useEffect(() => {
    if (user) {
      handleForceSync();
    }
  }, [user]);

  useEffect(() => {
    if (!user?.email) {
      initialAppVersionRef.current = null;
      if (forceRefreshTimeoutRef.current !== null) {
        window.clearTimeout(forceRefreshTimeoutRef.current);
        forceRefreshTimeoutRef.current = null;
      }
      setRefreshCountdown(null);
      return;
    }

    let cancelled = false;

    const scheduleForcedRefresh = (nextVersion: string) => {
      setPersistentBanner({
        id: 'app-version-mismatch',
        tone: 'warning',
        title: 'New version deployed',
        message: `A newer build (${nextVersion}) is live. This page will refresh automatically in 10 seconds to keep everyone on the same version.`,
        dismissible: false,
      });
      setRefreshCountdown(10);

      if (forceRefreshTimeoutRef.current !== null) {
        window.clearTimeout(forceRefreshTimeoutRef.current);
      }
      forceRefreshTimeoutRef.current = window.setTimeout(() => {
        window.location.reload();
      }, 10000);
    };

    const checkAppVersion = async () => {
      try {
        const versionInfo = await getAppVersion();
        const nextVersion = String(versionInfo?.version || '').trim();
        if (!nextVersion || cancelled) return;
        const currentVersion = initialAppVersionRef.current;
        if (!currentVersion) {
          initialAppVersionRef.current = nextVersion;
          return;
        }
        if (currentVersion !== nextVersion) {
          scheduleForcedRefresh(nextVersion);
        }
      } catch (error) {
        console.warn('App version check failed.', error);
      }
    };

    checkAppVersion();
    const intervalId = window.setInterval(checkAppVersion, APP_VERSION_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      if (forceRefreshTimeoutRef.current !== null) {
        window.clearTimeout(forceRefreshTimeoutRef.current);
        forceRefreshTimeoutRef.current = null;
      }
    };
  }, [user?.email]);

  useEffect(() => {
    if (refreshCountdown === null) return;
    if (refreshCountdown <= 0) return;
    const intervalId = window.setInterval(() => {
      setRefreshCountdown(prev => (prev === null ? null : Math.max(prev - 1, 0)));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [refreshCountdown]);

  // Derived state
  const derivedProductBatches = useMemo<ProductBatch[]>(() => {
    return batchRecords.map(br => {
      const normalizedId = resolveBatchIdentity(br);
      return {
        id: normalizedId,
        batch_id: normalizedId || undefined,
        sku_id: br.productSku,
        bomVariantId: br.bomVariantId,
        bomVariantName: br.bomVariantName,
        batch_number:
          br.batch_number ||
          (normalizedId.includes('::') ? normalizedId.slice(normalizedId.indexOf('::') + 2) : normalizedId),
        batchType: br.batchType,
        parentBulkBatchId: br.parentBulkBatchId,
        qty_remaining: br.actualYield || 0,
        unit_cost: br.unitProductionCost,
        date_produced: br.updatedAt || br.createdAt || '',
        location: br.location,
        status: br.status,
        plannedQuantity: br.plannedQuantity,
        actualYield: br.actualYield,
        qcDocRef: br.qcDocRef
      };
    });
  }, [batchRecords]);

  const ledgerStockLevels = useMemo(
    () => computeLedgerStockLevels(transactions, rawComponentLots, derivedProductBatches),
    [transactions, rawComponentLots, derivedProductBatches]
  );

  useEffect(() => {
    const isDev = typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.DEV);
    if (!isDev) return;
    assertLedgerStockSnapshot(ledgerStockLevels, 'App::UnifiedLedgerStock');
  }, [ledgerStockLevels]);

  const derivedIngredientBatches = useMemo<IngredientBatch[]>(() => {
    return rawComponentLots.map(lot => ({
      id: lot.qc_number,
      component_id: lot.itemId,
      qc_number: lot.qc_number,
      qty_remaining: Number(ledgerStockLevels[lot.itemId]?.byBatch[lot.qc_number]?.available || 0),
      date_received: lot.deliveryDate,
      location: lot.location
    })).filter(b => b.qty_remaining > 0);
  }, [rawComponentLots, ledgerStockLevels]);

  const userRole = user ? getUserRole(user.email || '') : null;
  const userEmail = user?.email || '';
  const allowedTabs = userRole ? getAllowedTabs(userRole, userEmail) : [];
  const isTabReadOnly = userRole ? !canEditTab(userRole, activeTab, userEmail) : true;

  useEffect(() => {
    if (allowedTabs.length === 0) return;
    if (!allowedTabs.includes(activeTab)) {
      setActiveTab(allowedTabs[0]);
    }
  }, [activeTab, allowedTabs]);

  const handleCriticalIntegrityWarning = async (payload: {
    title: string;
    message: string;
    entityId: string;
    details: string;
    diffPayload?: Record<string, unknown>;
  }) => {
    setPersistentBanner({
      id: `integrity-${payload.entityId}`,
      tone: 'danger',
      title: payload.title,
      message: payload.message,
      dismissible: true,
    });

    try {
      await reportSystemIntegrityWarning({
        category: 'DATA_INTEGRITY',
        actionType: 'LEDGER_LOT_SPLIT_WRITE',
        entityId: payload.entityId,
        details: payload.details,
        diffPayload: payload.diffPayload,
      });
    } catch (error) {
      console.error('Failed to write integrity warning audit log:', error);
    }
  };

  const showInventoryLedgerBanner = (payload: {
    id: string;
    tone: 'warning' | 'danger';
    title: string;
    message: string;
  }) => {
    setPersistentBanner({
      id: payload.id,
      tone: payload.tone,
      title: payload.title,
      message: payload.message,
      dismissible: true,
    });
  };

  const handleUpsertCompOutQuarantineMeta = async (payload: {
    docId: string;
    group: string;
    reason: string;
    note: string;
    user: string;
  }) => {
    const timestamp = new Date().toISOString();
    const nextRecord = {
      doc_id: payload.docId,
      doc_type: 'COMP_OUT_QUARANTINE_META',
      reference_id: payload.group,
      content_summary: `Reason: ${payload.reason || 'Production'} | Reason Note: ${payload.note || ''}`.trim(),
      quarantine_group: payload.group,
      quarantine_reason: payload.reason,
      quarantine_note: payload.note,
      updatedBy: payload.user,
      updatedAt: timestamp,
    };
    const exists = documents.some((doc) => String(doc?.doc_id || '').trim() === payload.docId);

    setDocuments((prev) => {
      if (prev.some((doc) => String(doc?.doc_id || '').trim() === payload.docId)) {
        return prev.map((doc) =>
          String(doc?.doc_id || '').trim() === payload.docId
            ? { ...doc, ...nextRecord }
            : doc
        );
      }
      return [{ ...nextRecord, createdAt: timestamp }, ...prev];
    });

    if (exists) {
      try {
        await updateDocument(payload.docId, nextRecord);
      } catch (error) {
        const message = String((error as any)?.message || '');
        if (!/not found/i.test(message)) {
          throw error;
        }
        await createDocument({ ...nextRecord, createdAt: timestamp });
      }
    } else {
      await createDocument({ ...nextRecord, createdAt: timestamp });
    }
  };

  const applyBatchRecordToState = (targetId: string, batch: BatchRecord) => {
    const normalizedBatch = normalizeBatchIdentity(batch);
    setBatchRecords(prev => {
      let found = false;
      const next = prev.map(existing => {
        if (sameBatchIdentity(resolveBatchIdentity(existing), targetId)) {
          found = true;
          return normalizeBatchIdentity({
            ...existing,
            ...normalizedBatch,
            id: normalizedBatch.id,
            batch_id: normalizedBatch.batch_id,
          });
        }
        return existing;
      });
      return found ? next : [...next, normalizedBatch];
    });
  };

  const applyBatchRenameToState = (oldId: string, newId: string, batch: BatchRecord) => {
    const normalizedBatch = normalizeBatchIdentity({ ...batch, id: newId, batch_id: newId });
    setBatchRecords(prev => {
      let found = false;
      const next = prev.map(existing => {
        const existingId = resolveBatchIdentity(existing);
        const nextParentBulkBatchId = remapBatchReference(existing.parentBulkBatchId, oldId, newId) || undefined;
        if (sameBatchIdentity(existingId, oldId)) {
          found = true;
          return normalizeBatchIdentity({
            ...existing,
            ...normalizedBatch,
            id: newId,
            batch_id: newId,
            parentBulkBatchId: normalizedBatch.parentBulkBatchId,
          });
        }
        if (!sameBatchIdentity(existing.parentBulkBatchId, nextParentBulkBatchId)) {
          return normalizeBatchIdentity({
            ...existing,
            parentBulkBatchId: nextParentBulkBatchId,
          } as BatchRecord);
        }
        return existing;
      });
      return found ? next : [...next, normalizedBatch];
    });
    setTransactions(prev =>
      prev.map(tx =>
        tx.category === 'PRODUCT' && sameBatchIdentity(tx.batchNumber, oldId)
          ? { ...tx, batchNumber: newId }
          : tx
      )
    );
    setBatchEvents(prev =>
      prev.map(event =>
        sameBatchIdentity(event.batch_id, oldId) ? { ...event, batch_id: newId } : event
      )
    );
    setBatchCosts(prev =>
      prev.map(cost =>
        sameBatchIdentity(cost.batch_id, oldId) ? { ...cost, batch_id: newId } : cost
      )
    );
  };

  // --- CRUD Handlers (API Connected) ---

  const handleTransaction = async (tx: any, lotMetadata?: any): Promise<InventoryTransaction | void> => {
    if (isTabReadOnly) {
      alert("Action blocked: You are in View Only mode for this section.");
      return;
    }
    const timestamp = new Date().toISOString();
    const txnId = `TXN-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    
    // Canonical ledger write payload only (aliases are read-normalized downstream).
    const newTx: any = { 
      ...tx, 
      id: txnId,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    if (Object.prototype.hasOwnProperty.call(newTx, 'date')) {
      console.warn('[Ledger Write Guard] date is legacy-only and was stripped before ledger write.');
      delete newTx.date;
    }
    
    // Optimistic Update
    setTransactions(prev => [newTx, ...prev]);

    const normalizedReason = String(tx?.reason || '').trim().toUpperCase();
    const normalizedSourceTab = String(tx?.sourceTab || '').trim();
    const requiresBackendVerify =
      (normalizedReason === 'RESERVATION' &&
        ['Component Out', 'Staging'].includes(normalizedSourceTab)) ||
      normalizedReason === 'DISPATCH_STAGED';

    let createdLedgerRow: InventoryTransaction | null = null;
    let ledgerPersisted = false;
    let ledgerConfirmed = false;
    try {
      createdLedgerRow = normalizeSingleLedgerRowForVerify(await addLedgerTxn(newTx));
      ledgerPersisted = true;
      if (requiresBackendVerify) {
        let backendTx =
          createdLedgerRow && String(createdLedgerRow.id || '') === txnId
            ? createdLedgerRow
            : null;
        if (!backendTx) {
          const txSnapshot = await syncTransactionData();
          const normalizedBackendRows = normalizeLedgerRowsForVerify(txSnapshot?.transactions);
          backendTx = normalizedBackendRows.find((row) => String(row?.id || '') === txnId) || null;
        }
        if (!backendTx) {
          throw new Error(`Transaction ${txnId} was not found in backend after insert.`);
        }

        const expectedQty = Number(newTx.quantity || 0);
        const actualQty = Number((backendTx as any).quantity || 0);
        if (Math.abs(expectedQty - actualQty) > 0.000001) {
          throw new Error(`Backend quantity mismatch for ${txnId}. Expected ${expectedQty}, got ${actualQty}.`);
        }
        if (String(backendTx.itemId || '') !== String(newTx.itemId || '')) {
          throw new Error(`Backend item mismatch for ${txnId}.`);
        }
        if (String(backendTx.batchNumber || '') !== String(newTx.batchNumber || '')) {
          throw new Error(`Backend batch mismatch for ${txnId}.`);
        }
        if (String(backendTx.reference || '') !== String(newTx.reference || '')) {
          throw new Error(`Backend reference mismatch for ${txnId}.`);
        }

        setTransactions(prev => prev.map(t => t.id === txnId ? { ...t, ...backendTx } : t));
      }
      ledgerConfirmed = true;
      setPersistentBanner(prev => {
        if (!prev) return prev;
        if (
          prev.id === 'inventory-ledger-write-failed' ||
          prev.id === 'inventory-ledger-write-unconfirmed' ||
          prev.id === 'inventory-ledger-lot-mismatch'
        ) {
          return null;
        }
        return prev;
      });

      if (lotMetadata && tx.batchNumber) {
        const newLot = { ...lotMetadata, qc_number: tx.batchNumber, itemId: tx.itemId, updatedAt: timestamp };
        
        setRawComponentLots(prev => {
            const exists = prev.some(l => l.qc_number === tx.batchNumber);
            if (exists) return prev.map(l => l.qc_number === tx.batchNumber ? { ...l, ...newLot } : l);
            return [newLot, ...prev];
        });

        const exists = rawComponentLots.some(l => l.qc_number === tx.batchNumber);
        if (exists) {
             await updateRawComponentLot(tx.batchNumber, newLot);
        } else {
             await addRawComponentLot({ ...newLot, createdAt: timestamp });
        }
      }
      return createdLedgerRow || newTx;
    } catch (e) {
      console.error("Transaction failed to persist:", e);
      const reasonText =
        e && typeof e === 'object' && 'message' in (e as any) && (e as any).message
          ? String((e as any).message)
          : '';
      if (!ledgerPersisted) {
        showInventoryLedgerBanner({
          id: 'inventory-ledger-write-failed',
          tone: 'danger',
          title: 'Inventory Ledger Write Failed',
          message:
            `This transaction was not saved to the backend inventory ledger. ` +
            `No stock change has been committed.` +
            (reasonText ? ` Reason: ${reasonText}` : ''),
        });
        setTransactions(prev => prev.filter(t => t.id !== txnId));
        throw (e instanceof Error ? e : new Error(String(e)));
      }
      if (!ledgerConfirmed) {
        showInventoryLedgerBanner({
          id: 'inventory-ledger-write-unconfirmed',
          tone: 'danger',
          title: 'Backend Confirmation Failed',
          message:
            `The app could not confirm this transaction in the backend inventory ledger. ` +
            `Treat this action as not saved until you refresh and verify it in Inventory History.` +
            (reasonText ? ` Reason: ${reasonText}` : ''),
        });
        setTransactions(prev => prev.filter(t => t.id !== txnId));
        throw (e instanceof Error ? e : new Error(String(e)));
      } else {
        showInventoryLedgerBanner({
          id: 'inventory-ledger-lot-mismatch',
          tone: 'warning',
          title: 'Inventory Saved With Follow-Up Warning',
          message:
            `The inventory ledger was saved, but the linked lot record did not update correctly. ` +
            `Please refresh and check the batch before continuing.` +
            (reasonText ? ` Reason: ${reasonText}` : ''),
        });
        const batchNumber = String(tx.batchNumber || '').trim() || 'unknown-batch';
        const itemId = String(tx.itemId || '').trim() || 'unknown-item';
        await handleCriticalIntegrityWarning({
          title: 'Inventory data mismatch detected',
          message:
            `The inventory ledger saved successfully, but the linked lot record for ${batchNumber} did not update. ` +
            'Please refresh after resolving this in Goods In or Settings audit logs.',
          entityId: batchNumber,
          details:
            `Ledger write succeeded but raw component lot update failed for batch ${batchNumber} / item ${itemId}. ` +
            `Transaction ${txnId} may now be inconsistent with raw_component_lot.`,
          diffPayload: {
            transactionId: txnId,
            batchNumber,
            itemId,
            sourceTab: String(tx.sourceTab || ''),
            reason: String(tx.reason || ''),
            actor: String(tx.user || appSettings.currentUser || ''),
            error: e instanceof Error ? e.message : String(e),
          },
        });
        return createdLedgerRow || newTx;
      }
    }
  };

  const handleCreateLot = async (lot: RawComponentLot) => {
      if (isTabReadOnly) return;
      setRawComponentLots(prev => [lot, ...prev]);
      try {
          await addRawComponentLot(lot);
      } catch (e) {
          console.error("Create Lot failed:", e);
          alert("Error creating lot record.");
      }
  };

  const handleEditTransaction = async (id: string, updates: any, reason: string, user: string) => {
    if (isTabReadOnly) return;
    const originalTx = transactions.find(t => t.id === id);
    const editAudit = { updatedBy: user, editReason: reason };
    const requiresBackendVerify =
      /^Staged dispatch/i.test(String(reason || '')) &&
      ['quantity', 'batchNumber', 'reference', 'notes', 'unitSalePrice', 'salesRep'].some((key) =>
        Object.prototype.hasOwnProperty.call(updates || {}, key)
      );
    setTransactions(prev => prev.map(t => t.id === id ? { ...t, ...updates, ...editAudit } : t));
    try {
      const updatedLedgerRow = normalizeSingleLedgerRowForVerify(await updateLedgerTxn(id, { ...updates, ...editAudit }));
      if (requiresBackendVerify) {
        let backendTx =
          updatedLedgerRow && String(updatedLedgerRow.id || '') === id
            ? updatedLedgerRow
            : null;
        if (!backendTx) {
          const txSnapshot = await syncTransactionData();
          const backendRows = normalizeLedgerRowsForVerify(txSnapshot?.transactions);
          backendTx = backendRows.find((row) => String(row?.id || '') === id) || null;
        }
        if (!backendTx) {
          throw new Error(`Transaction ${id} was not found in backend after update.`);
        }
        if (Object.prototype.hasOwnProperty.call(updates || {}, 'quantity')) {
          const expectedQty = Number(updates.quantity || 0);
          const actualQty = Number((backendTx as any).quantity || 0);
          if (Math.abs(expectedQty - actualQty) > 0.000001) {
            throw new Error(`Backend quantity mismatch for ${id}. Expected ${expectedQty}, got ${actualQty}.`);
          }
        }
      }
    } catch (e) {
      console.error("Edit failed:", e);
      if (originalTx) {
        setTransactions(prev => prev.map(t => t.id === id ? originalTx : t));
      }
      alert("Update failed. Check connection.");
      throw (e instanceof Error ? e : new Error(String(e)));
    }
  };

  const handleRenameBatchReference = async (
    oldId: string,
    newId: string,
    batch: BatchRecord,
    user: string
  ) => {
    if (isTabReadOnly) return;
    const normalizedOldId = String(oldId || '').trim();
    const normalizedNewId = String(newId || '').trim() || normalizedOldId;
    if (!normalizedOldId || !normalizedNewId) {
      throw new Error('Batch ID is required.');
    }

    const previousBatch = batchRecords.find(existing => sameBatchIdentity(resolveBatchIdentity(existing), normalizedOldId));
    const nextBatch = normalizeBatchIdentity({ ...batch, id: normalizedNewId, batch_id: normalizedNewId });

    try {
      if (sameBatchIdentity(normalizedOldId, normalizedNewId)) {
        await updateBatch(normalizedOldId, nextBatch);
        applyBatchRecordToState(normalizedOldId, nextBatch);
      } else {
        await renameBatchReferenceRequest({
          oldId: normalizedOldId,
          newId: normalizedNewId,
          record: nextBatch,
          user,
        });
        applyBatchRenameToState(normalizedOldId, normalizedNewId, nextBatch);
      }
    } catch (e: any) {
      console.error('Rename batch reference failed:', e);
      const reason = e?.message ? ` ${String(e.message)}` : '';
      if (previousBatch) {
        applyBatchRecordToState(normalizedOldId, normalizeBatchIdentity(previousBatch));
      }
      alert(`Batch update failed.${reason}`);
      throw e;
    }
  };

  const handleEditProductInActivity = async (payload: {
    transactionId: string;
    originalBatchId: string;
    nextBatchId: string;
    batch: BatchRecord;
    ledgerUpdates: Partial<InventoryTransaction>;
    user: string;
  }) => {
    if (isTabReadOnly) return;

    const transactionId = String(payload?.transactionId || '').trim();
    const originalBatchId = String(payload?.originalBatchId || '').trim();
    const nextBatchId = String(payload?.nextBatchId || '').trim() || originalBatchId;
    if (!transactionId || !originalBatchId || !nextBatchId) {
      throw new Error('Recent activity edit requires a transaction ID and batch ID.');
    }

    const originalTx = transactions.find(t => t.id === transactionId);
    const previousBatch = batchRecords.find(existing => sameBatchIdentity(resolveBatchIdentity(existing), originalBatchId));
    if (!originalTx) {
      throw new Error(`Transaction ${transactionId} was not found.`);
    }
    if (!previousBatch) {
      throw new Error(`Batch ${originalBatchId} was not found.`);
    }

    const nextBatch = normalizeBatchIdentity({ ...payload.batch, id: nextBatchId, batch_id: nextBatchId });
    const ledgerUpdates = {
      ...(payload?.ledgerUpdates || {}),
      batchNumber: nextBatchId,
      updatedBy: payload.user,
      editReason: 'Product In recent activity edit',
    };
    const renameNeeded = !sameBatchIdentity(originalBatchId, nextBatchId);

    try {
      if (renameNeeded) {
        await renameBatchReferenceRequest({
          oldId: originalBatchId,
          newId: nextBatchId,
          record: nextBatch,
          user: payload.user,
        });
      } else {
        await updateBatch(originalBatchId, nextBatch);
      }

      try {
        await updateLedgerTxn(transactionId, ledgerUpdates);
      } catch (ledgerError) {
        if (renameNeeded) {
          try {
            await renameBatchReferenceRequest({
              oldId: nextBatchId,
              newId: originalBatchId,
              record: normalizeBatchIdentity(previousBatch),
              user: payload.user,
            });
          } catch (rollbackError) {
            console.error('Batch rename rollback failed after ledger update failure:', rollbackError);
          }
        } else {
          try {
            await updateBatch(originalBatchId, normalizeBatchIdentity(previousBatch));
          } catch (rollbackError) {
            console.error('Batch rollback failed after ledger update failure:', rollbackError);
          }
        }
        throw ledgerError;
      }

      if (renameNeeded) {
        applyBatchRenameToState(originalBatchId, nextBatchId, nextBatch);
      } else {
        applyBatchRecordToState(originalBatchId, nextBatch);
      }
      setTransactions(prev =>
        prev.map(tx => {
          if (tx.id === transactionId) {
            return { ...tx, ...ledgerUpdates };
          }
          if (renameNeeded && tx.category === 'PRODUCT' && sameBatchIdentity(tx.batchNumber, originalBatchId)) {
            return { ...tx, batchNumber: nextBatchId };
          }
          return tx;
        })
      );
    } catch (e: any) {
      console.error('Product In recent activity edit failed:', e);
      const reason = e?.message ? ` ${String(e.message)}` : '';
      alert(`Recent activity update failed.${reason}`);
      throw e;
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    if (isTabReadOnly) return;
    const originalTxns = [...transactions];
    setTransactions(prev => prev.filter(t => t.id !== id));
    try {
      await deleteLedgerTxn(id);
    } catch (e) {
      console.error("Delete failed:", e);
      alert("Delete failed. Reverting local change.");
      setTransactions(originalTxns);
    }
  };

  const handleDeleteProductInActivity = async (tx: InventoryTransaction, linkedBatch?: ProductBatch | null) => {
    if (isTabReadOnly) return;

    const txId = String(tx?.id || '').trim();
    if (!txId) {
      throw new Error('Transaction ID is required.');
    }

    const batchId = String((linkedBatch as any)?.batch_id ?? linkedBatch?.id ?? tx?.batchNumber ?? '').trim();

    try {
      await deleteLedgerTxn(txId);

      if (batchId) {
        try {
          await deleteBatch(batchId);
        } catch (batchError: any) {
          const message = String(batchError?.message || '');
          if (!/not found/i.test(message)) {
            try {
              await addLedgerTxn(tx);
            } catch (restoreError) {
              console.error('Ledger restore failed after batch delete failure:', restoreError);
            }
            throw batchError;
          }
        }
      }

      setTransactions(prev => prev.filter(existing => existing.id !== txId));
      if (batchId) {
        setBatchRecords(prev => prev.filter(existing => !sameBatchIdentity(resolveBatchIdentity(existing), batchId)));
      }
    } catch (e: any) {
      console.error('Delete product-in activity failed:', e);
      const reason = e?.message ? ` ${String(e.message)}` : '';
      alert(`Delete failed.${reason}`);
      throw e;
    }
  };

  const handleUpdateLot = async (qcNumber: string, updates: any, reason?: string, user?: string) => {
    if (isTabReadOnly) return;
    const finalUpdates = { ...updates };
    if (user) finalUpdates.updatedBy = user;

    setRawComponentLots(prev => prev.map(l => l.qc_number === qcNumber ? { ...l, ...finalUpdates } : l));
    try {
      await updateRawComponentLot(qcNumber, finalUpdates);
    } catch (e) {
      console.error("Lot update failed:", e);
      alert("Lot update failed.");
    }
  };

  const handleDeleteLot = async (qcNumber: string) => {
    if (isTabReadOnly) return;
    const originalLots = [...rawComponentLots];
    setRawComponentLots(prev => prev.filter(l => l.qc_number !== qcNumber));
    try {
      await deleteRawComponentLot(qcNumber);
    } catch (e) {
      console.error("Lot delete failed:", e);
      alert("Lot deletion failed.");
      setRawComponentLots(originalLots);
    }
  };

  const handleCreateBatch = async (batch: Partial<BatchRecord>) => {
    if (isTabReadOnly) return;
    const identity = resolveBatchIdentity(batch);
    if (!identity) {
      alert("Batch ID is required.");
      return;
    }
    const createdAt = String(batch?.createdAt || '').trim() || new Date().toISOString();
    const updatedAt = createdAt;
    const newBatch = { 
      ...batch, 
      id: identity,
      batch_id: identity,
      createdAt, 
      updatedAt
    } as BatchRecord;

    try {
      const persisted = await createBatch(newBatch);
      setBatchRecords(prev => [...prev, normalizeBatchIdentity((persisted as BatchRecord) || newBatch)]);
    } catch (e: any) {
      console.error("Create batch failed:", e);
      const reason = e?.message ? ` ${String(e.message)}` : '';
      alert(`Failed to initialize batch record on backend.${reason}`);
      throw e;
    }
  };

  const handleUpdateBatch = async (batch: BatchRecord) => {
    if (isTabReadOnly) return;
    const identity = resolveBatchIdentity(batch);
    if (!identity) {
      alert("Batch ID is required.");
      return;
    }
    const previousBatch = batchRecords.find(b => resolveBatchIdentity(b) === identity);
    const updatedBatch = normalizeBatchIdentity({ ...batch, id: identity, batch_id: identity });
    // Preserve existing fields (e.g. plannedQuantity/actualYield) when Product In sends partial updates.
    const mergedBatchForState = normalizeBatchIdentity({
      ...(previousBatch || {}),
      ...updatedBatch,
      id: identity,
      batch_id: identity,
    } as BatchRecord);
    setBatchRecords(prev => prev.map(b => b.id === identity ? mergedBatchForState : b));
    try {
      await updateBatch(identity, updatedBatch);
    } catch (e: any) {
      console.error("Update batch failed:", e);
      const reasonText = String(e?.message || '');
      const isMissingBackendRecord = /not found in sheet batches_master/i.test(reasonText);
      if (isMissingBackendRecord) {
        try {
          await createBatch(updatedBatch);
          setBatchRecords(prev => {
            const exists = prev.some(b => resolveBatchIdentity(b) === identity);
            return exists ? prev : [...prev, updatedBatch];
          });
          return;
        } catch (fallbackError) {
          console.error("Fallback create after missing backend batch failed:", fallbackError);
        }
      }
      if (previousBatch) {
        setBatchRecords(prev => prev.map(b => b.id === identity ? previousBatch : b));
      }
      const reason = e?.message ? ` ${String(e.message)}` : '';
      alert(`Batch status update failed.${reason}`);
      throw e;
    }
  };

  const handleDeleteBatch = async (id: string) => {
    if (isTabReadOnly) {
        alert("Action blocked: You are in View Only mode.");
        return;
    }
    const originalBatches = [...batchRecords];
    setBatchRecords(prev => prev.filter(b => b.id !== id));
    try {
      await deleteBatch(id);
      alert("Batch deleted successfully.");
    } catch (e) {
      console.error("Delete batch failed:", e);
      alert("Backend delete failed. The record may still exist on the server.");
      setBatchRecords(originalBatches);
    }
  };

  const handleReleaseBatch = async (batch: BatchRecord) => {
    if (isTabReadOnly) {
        alert("Action blocked: You are in View Only mode.");
        return;
    }
    const identity = resolveBatchIdentity(batch);
    if (!identity) {
      alert("Batch ID is required.");
      return;
    }
    const updated = { 
        ...batch, 
        id: identity,
        batch_id: identity, 
        status: 'Released' as const, 
        updatedAt: new Date().toISOString() 
    };
    const previousBatch = batchRecords.find(b => resolveBatchIdentity(b) === identity);
    setBatchRecords(prev => prev.map(b => b.id === identity ? updated : b));
    try {
      await updateBatch(identity, updated);
    } catch (e: any) {
      console.error("Release batch failed:", e);
      if (previousBatch) {
        setBatchRecords(prev => prev.map(b => b.id === identity ? previousBatch : b));
      }
      const reason = e?.message ? ` ${String(e.message)}` : '';
      alert(`Release failed at the backend. Please try again.${reason}`);
      throw e;
    }
  };

  const handleBatchEvent = async (event: any) => {
    if (isTabReadOnly) return;
    const newEvent = { ...event, id: `EVT-${Date.now()}`, createdAt: new Date().toISOString() };
    setBatchEvents(prev => [...prev, newEvent]);
    try {
      await addBatchEvent(newEvent);
    } catch (e) {
      console.error("Event log failed:", e);
    }
  };

  // Master Data Handlers
  const handlePersistItem = async (item: Component, originalId?: string) => {
    if (isTabReadOnly) return { success: false, error: "View Only" };
    const isRename = Boolean(originalId && originalId !== item.component_id);
    const existed = inventory.some(i => i.component_id === item.component_id);

    try {
      if (isRename && originalId) {
        const renameResult = await renameMasterId({
          entityType: 'COMPONENT',
          oldId: originalId,
          newId: item.component_id,
          record: item,
          user: appSettings.currentUser
        });
        if (!renameResult || renameResult.success !== true) {
          throw new Error(renameResult?.error || 'Component ID rename failed.');
        }

        // Local cascade keeps UI consistent even before the next full sync.
        setInventory(prev => prev.map(i => i.component_id === originalId ? item : i));
        setBom(prev => prev.map(line => {
          if (line.component_id === originalId || line.ref_id === originalId) {
            return {
              ...line,
              component_id: line.component_id === originalId ? item.component_id : line.component_id,
              ref_id: line.ref_id === originalId ? item.component_id : line.ref_id
            };
          }
          return line;
        }));
        setTransactions(prev => prev.map(tx => (
          tx.category === 'COMPONENT' && tx.itemId === originalId
            ? { ...tx, itemId: item.component_id, itemName: item.component_name || tx.itemName }
            : tx
        )));
        setRawComponentLots(prev => prev.map(lot => (
          lot.itemId === originalId ? { ...lot, itemId: item.component_id } : lot
        )));

        try {
          await handleForceSync();
        } catch (syncError) {
          // Rename is already committed; sync refresh failure should not mark the save as failed.
          console.warn('[Rename Sync Warning] Component rename committed but force sync failed.', syncError);
        }
        return { success: true };
      }

      if (existed) {
        await updateItemsMaster(item.component_id, item);
      } else {
        await upsertItemsMaster(item);
      }

      setInventory(prev => {
        const exists = prev.some(i => i.component_id === item.component_id);
        return exists ? prev.map(i => i.component_id === item.component_id ? item : i) : [...prev, item];
      });
      return { success: true };
    } catch (e: any) {
      console.error("Master Item Save Failed:", e);
      return { success: false, error: e.message };
    }
  };

  const handleDeleteItem = async (id: string) => {
    if (isTabReadOnly) return;
    setInventory(prev => prev.filter(i => i.component_id !== id));
    await deleteItemsMaster(id);
  };

  const handlePersistProduct = async (prod: Product, originalId?: string) => {
    if (isTabReadOnly) return { success: false, error: "View Only" };
    const isRename = Boolean(originalId && originalId !== prod.sku_id);
    const deprecatedPayloadKeys = DEPRECATED_PRODUCT_HEADERS.filter(key => Object.prototype.hasOwnProperty.call(prod as any, key));
    if (deprecatedPayloadKeys.length > 0) {
      console.warn(`[Persist Warning] Deprecated product fields stripped before save: ${deprecatedPayloadKeys.join(', ')}`);
    }
    const sanitizedProd = { ...(prod as any) };
    deprecatedPayloadKeys.forEach(key => delete sanitizedProd[key]);
    const persistedProd = sanitizedProd as Product;

    try {
      if (isRename && originalId) {
        const renameResult = await renameMasterId({
          entityType: 'PRODUCT',
          oldId: originalId,
          newId: persistedProd.sku_id,
          record: persistedProd,
          user: appSettings.currentUser
        });
        if (!renameResult || renameResult.success !== true) {
          throw new Error(renameResult?.error || 'Product SKU rename failed.');
        }

        // Local cascade keeps product/BOM/ledger joins consistent in-memory.
        setProducts(prev => prev.map(p => p.sku_id === originalId ? persistedProd : p));
        setBom(prev => prev.map(line => {
          if (line.sku_id === originalId || line.component_id === originalId || line.ref_id === originalId) {
            return {
              ...line,
              sku_id: line.sku_id === originalId ? persistedProd.sku_id : line.sku_id,
              component_id: line.component_id === originalId ? persistedProd.sku_id : line.component_id,
              ref_id: line.ref_id === originalId ? persistedProd.sku_id : line.ref_id
            };
          }
          return line;
        }));
        setBatchRecords(prev => prev.map(batch => (
          batch.productSku === originalId
            ? { ...batch, productSku: persistedProd.sku_id, productName: persistedProd.sku_name || batch.productName }
            : batch
        )));
        setTransactions(prev => prev.map(tx => (
          tx.category === 'PRODUCT' && tx.itemId === originalId
            ? { ...tx, itemId: persistedProd.sku_id, itemName: persistedProd.sku_name || tx.itemName }
            : tx
        )));

        try {
          await handleForceSync();
        } catch (syncError) {
          // Rename is already committed; sync refresh failure should not mark the save as failed.
          console.warn('[Rename Sync Warning] Product rename committed but force sync failed.', syncError);
        }
        return { success: true };
      }

      const existed = products.some(p => p.sku_id === persistedProd.sku_id);
      if (existed) await updateProduct(persistedProd.sku_id, persistedProd);
      else await createProduct(persistedProd);

      setProducts(prev => {
        const exists = prev.some(p => p.sku_id === persistedProd.sku_id);
        return exists ? prev.map(p => p.sku_id === persistedProd.sku_id ? persistedProd : p) : [...prev, persistedProd];
      });

      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  };

  const handleDeleteProduct = async (id: string) => {
    if (isTabReadOnly) return;
    setProducts(prev => prev.filter(p => p.sku_id !== id));
    await deleteProduct(id);
  };

  const handleAddCategory = async (cat: Partial<CategoryMaster>) => {
      if (isTabReadOnly) return;
      const newCat = { 
          ...cat, 
          createdAt: new Date().toISOString(), 
          updatedAt: new Date().toISOString() 
      } as CategoryMaster;
      setCategories(prev => [...prev, newCat]);
      await createCategory(newCat);
  };

  if (authLoading) return <div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div></div>;

  if (!user) {
    return <LoginView authError={authError} />;
  }

  return (
    <>
      {persistentBanner && (
        <div className={`sticky top-0 z-[120] border-b px-4 py-3 shadow-sm ${
          persistentBanner.tone === 'danger'
            ? 'border-red-300 bg-red-50 text-red-900'
            : 'border-amber-300 bg-amber-50 text-amber-900'
        }`}>
          <div className="mx-auto flex max-w-7xl items-start gap-3">
            {persistentBanner.tone === 'danger' ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            ) : (
              <RefreshCw className="mt-0.5 h-5 w-5 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{persistentBanner.title}</div>
              <div className="text-sm">
                {persistentBanner.message}
                {persistentBanner.id === 'app-version-mismatch' && refreshCountdown !== null ? ` Reloading in ${refreshCountdown}s.` : ''}
              </div>
            </div>
            {persistentBanner.dismissible && (
              <button
                type="button"
                onClick={() => setPersistentBanner(prev => (prev?.dismissible ? null : prev))}
                className="rounded p-1 transition hover:bg-black/5"
                aria-label="Dismiss warning banner"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}
      <Layout activeTab={activeTab} onTabChange={setActiveTab} allowedTabs={allowedTabs} isSyncing={isSyncing} onForceSync={handleForceSync} currentUser={appSettings.currentUser}>
      {activeTab === 'inventory' && (
        <InventoryManagerView 
            currentUser={appSettings.currentUser}
            userRole={userRole}
            inventory={inventory} 
            products={products} 
            categories={categories}
            documents={documents}
            transactions={transactions} 
            ingredientBatches={derivedIngredientBatches} 
            rawComponentLots={rawComponentLots}
            productBatches={derivedProductBatches} 
            suppliers={MOCK_SUPPLIERS} 
            onTransaction={handleTransaction} 
            onCreateLot={handleCreateLot}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onEditProductInActivity={handleEditProductInActivity}
            onDeleteProductInActivity={handleDeleteProductInActivity}
            onUpdateLot={handleUpdateLot}
            onDeleteLot={handleDeleteLot}
            onCreateBatch={handleCreateBatch}
            onUpdateBatch={handleUpdateBatch}
            onDeleteBatch={handleDeleteBatch}
            onRenameBatchReference={handleRenameBatchReference}
            onReleaseBatch={handleReleaseBatch}
            onForceSync={handleForceSync}
            onUpsertCompOutQuarantineMeta={handleUpsertCompOutQuarantineMeta}
            isReadOnly={isTabReadOnly}
        />
      )}
      
      {activeTab === 'master' && (
        <MasterDataView 
          currentUser={appSettings.currentUser}
          userRole={userRole}
          inventory={inventory}
          setInventory={setInventory}
          products={products}
          setProducts={setProducts}
          bom={bom}
          setBom={setBom}
          categories={categories}
          onPersistItem={handlePersistItem}
          onDeleteItem={handleDeleteItem}
          onPersistProduct={handlePersistProduct}
          onDeleteProduct={handleDeleteProduct}
          onPersistBom={() => {}} 
          onAddCategory={handleAddCategory}
          isReadOnly={isTabReadOnly}
        />
      )}

      {activeTab === 'manufacturing' && (
        <ManufacturingPlanningView 
          currentUser={appSettings.currentUser}
          userRole={userRole}
          products={products}
          inventory={inventory}
          bom={bom}
          transactions={transactions}
          batchRecords={batchRecords}
          suppliers={MOCK_SUPPLIERS}
          openPos={MOCK_OPEN_PO}
          rawComponentLots={rawComponentLots}
          productBatches={derivedProductBatches}
          isReadOnly={isTabReadOnly}
          settings={appSettings}
        />
      )}

      {activeTab === 'bpr' && (
        <BatchProductionRecordView 
          products={products}
          inventory={inventory}
          bom={bom}
          ingredientBatches={derivedIngredientBatches}
          batchRecords={batchRecords}
          events={batchEvents}
          costs={batchCosts}
          transactions={transactions}
          rawComponentLots={rawComponentLots}
          bprSnapshots={[]}
          operators={[]}
          currentUser={appSettings.currentUser}
          onCreateBatch={handleCreateBatch}
          onUpdateBatch={handleUpdateBatch}
          onReleaseBatch={handleReleaseBatch}
          onBatchEvent={handleBatchEvent}
          onInventoryTx={handleInventoryTx => handleTransaction(handleInventoryTx)}
          onSaveSnapshot={() => {}}
          isReadOnly={isTabReadOnly}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView 
          settings={appSettings} 
          onSave={setAppSettings} 
          onSignOut={() => auth.signOut()}
          isReadOnly={isTabReadOnly}
          userRole={userRole}
          onAccessPolicyChanged={refreshMyAccessPolicy}
        />
      )}
      
      <div className="fixed bottom-2 right-2 opacity-50 hover:opacity-100 transition-opacity">
        <FirestoreHealthCheck />
      </div>
      </Layout>
    </>
  );
};

export default App;
