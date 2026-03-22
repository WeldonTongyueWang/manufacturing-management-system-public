/**
 * HARD BOUNDARY: ALERTING CHANGE REQUEST
 *
 * AUTHORITY: Planning Alert Logic.
 * RULES:
 * 1. Logic must be read-only relative to inventory ledger.
 * 2. Only alert checklist metadata may persist via planning_reports; no stock writes.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Component, ComponentType, InventoryTransaction, PlanningReport, RawComponentLot, Supplier } from '../../types';
import { RAW_COMPONENT_REGISTRY } from '../../masterdata/rawComponentRegistry';
import { computeLedgerStockLevels } from '../../services/ledgerStock';
import { resolveLedgerEventTime } from '../../services/ledgerTime';
import { getPlanningReports, savePlanningReport, updatePlanningReport } from '../../services/sheetsApi';
import { AlertTriangle, AlertCircle, Clock, CheckCircle, Loader2, RefreshCw, X, EyeOff, Undo2, ChevronDown, ChevronRight } from 'lucide-react';

const ALERT_PO_RAISED_TYPE = 'ALERT_PO_RAISED';
const ALERT_PO_RAISED_REPORT_NAME = 'Stock Alert PO Raised';
const ALERT_IGNORED_TYPE = 'ALERT_IGNORED_ITEM';
const ALERT_IGNORED_REPORT_NAME = 'Stock Alert Ignored Item';

type AlertPoRaisedStatus = 'OPEN' | 'CLEARED';
type AlertIgnoredStatus = 'IGNORED' | 'ACTIVE';

interface AlertPoRaisedPayload {
  type: typeof ALERT_PO_RAISED_TYPE;
  status: AlertPoRaisedStatus;
  component_id: string;
  component_name: string;
  ordered_qty: number;
  updated_at: string;
  updated_by: string;
}

interface AlertPoRaisedRecord extends AlertPoRaisedPayload {
  report_id: string;
  created_at: string;
}

interface AlertIgnoredPayload {
  type: typeof ALERT_IGNORED_TYPE;
  status: AlertIgnoredStatus;
  component_id: string;
  component_name: string;
  updated_at: string;
  updated_by: string;
}

interface AlertIgnoredRecord extends AlertIgnoredPayload {
  report_id: string;
  created_at: string;
}

interface AlertSuggestionRow {
  component_id: string;
  component_name: string;
  current_stock: number;
  daily_usage: number;
  days_until_stockout: number;
  suggested_order_qty: number;
  supplier_names: string[];
  latest_order_date: string;
  risk_level: 'High' | 'Medium';
}

const stripLeadingCode = (val: string | number | undefined | null): string => {
  if (val === undefined || val === null || val === '') return '';
  let str = String(val).trim();
  str = str.replace(/^\s*\d{1,2}\s*[-–]\s*/, '');
  str = str.replace(/^\s*\d+\s+/, '');
  return str.trim();
};

const normalizeText = (val: unknown): string => {
  if (val === undefined || val === null) return '';
  return String(val).trim();
};

const normalizeComponentKey = (value: unknown): string => normalizeText(value).toLowerCase();

const normalizePoRaisedQuantity = (value: unknown): number => {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return Math.ceil(quantity);
};

const formatAlertDate = (value: unknown): string => {
  const rawValue = normalizeText(value);
  if (!rawValue) return '';

  const parsed = new Date(rawValue);
  if (Number.isNaN(parsed.getTime())) return rawValue;

  return parsed.toISOString().split('T')[0];
};

const readErrorMessage = (error: unknown): string => {
  return error instanceof Error ? error.message : 'Unknown error';
};

const resolveCategoryLabel = (type: ComponentType, categoryValue: string | number | undefined): string => {
  if (categoryValue === undefined || categoryValue === null || categoryValue === '') return '';
  const cvStr = String(categoryValue).trim();
  const config = RAW_COMPONENT_REGISTRY[type];
  if (!config) return stripLeadingCode(cvStr);

  const staticOpt = config.categoryOptions.find((option) =>
    option.code === cvStr ||
    parseInt(option.code, 10).toString() === cvStr
  );
  if (staticOpt) return staticOpt.label;

  return stripLeadingCode(cvStr);
};

const formatComponentListLabel = (item: Component): string => {
  const name = item.component_name || '';
  const categoryValue = item.category;
  const subcategory = item.subcategory || '';

  switch (item.type) {
    case 'PRIMARY_PACKAGING': {
      const cleanName = stripLeadingCode(name).replace(/\s+\d+$/, '').trim();
      const cleanCat = stripLeadingCode(resolveCategoryLabel('PRIMARY_PACKAGING', categoryValue));
      return [cleanName, cleanCat].filter(Boolean).join(' ').trim();
    }
    case 'DISPENSING': {
      const cleanName = stripLeadingCode(name);
      const cleanCat = stripLeadingCode(resolveCategoryLabel('DISPENSING', categoryValue));
      return [cleanName, cleanCat, subcategory].filter(Boolean).join(' ').trim();
    }
    case 'SECONDARY_PACKAGING':
      return `${name} ${subcategory}`.trim();
    case 'CONSUMABLE':
      return `${name} ${subcategory}`.trim();
    case 'LABEL':
      return `${stripLeadingCode(name)} ${subcategory}`.trim();
    case 'PALLET_LOGISTICS': {
      const resolvedCat = resolveCategoryLabel('PALLET_LOGISTICS', categoryValue);
      const cleanCat = stripLeadingCode(resolvedCat);
      return `${name} ${cleanCat} ${subcategory}`.trim();
    }
    default:
      return String(name);
  }
};

const parseReportPayload = <T extends object>(report: PlanningReport): Partial<T> => {
  const rawPayload = (report as any)?.breakdown_json ?? (report as any)?.breakdownJson;
  if (typeof rawPayload === 'string') {
    try {
      return rawPayload ? JSON.parse(rawPayload) : {};
    } catch {
      return {};
    }
  }
  if (rawPayload && typeof rawPayload === 'object') {
    return rawPayload as Partial<T>;
  }
  return {};
};

const resolveReportTime = (updatedAt: string, createdAt: string): number => {
  const timestamp = new Date(updatedAt || createdAt || '').getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
};

const buildAlertReportId = (prefix: string, componentId: string): string => {
  const componentKey = normalizeText(componentId)
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();

  return `${prefix}-${componentKey || 'ITEM'}-${Date.now()}`;
};

const parseAlertPoRaisedReport = (report: PlanningReport): AlertPoRaisedRecord | null => {
  const payloadSource = parseReportPayload<AlertPoRaisedPayload>(report);
  if (normalizeText(payloadSource.type).toUpperCase() !== ALERT_PO_RAISED_TYPE) return null;

  const componentId = normalizeText(
    payloadSource.component_id ||
    (report as any).product_sku ||
    (report as any).productSku
  );
  if (!componentId) return null;

  const orderedQty = normalizePoRaisedQuantity(
    payloadSource.ordered_qty ??
    (report as any).batch_size ??
    (report as any).batchSize
  );
  const createdAt = normalizeText((report as any).created_at || (report as any).createdAt);

  return {
    report_id: normalizeText((report as any).report_id || (report as any).reportId),
    created_at: createdAt,
    type: ALERT_PO_RAISED_TYPE,
    status: normalizeText(payloadSource.status).toUpperCase() === 'CLEARED' || orderedQty <= 0 ? 'CLEARED' : 'OPEN',
    component_id: componentId,
    component_name: normalizeText(
      payloadSource.component_name ||
      String((report as any).product_name || (report as any).productName || '').replace(`${ALERT_PO_RAISED_REPORT_NAME} - `, '')
    ),
    ordered_qty: orderedQty,
    updated_at: normalizeText(payloadSource.updated_at || (report as any).updatedAt || createdAt),
    updated_by: normalizeText(payloadSource.updated_by || (report as any).created_by || (report as any).createdBy),
  };
};

const parseAlertIgnoredReport = (report: PlanningReport): AlertIgnoredRecord | null => {
  const payloadSource = parseReportPayload<AlertIgnoredPayload>(report);
  if (normalizeText(payloadSource.type).toUpperCase() !== ALERT_IGNORED_TYPE) return null;

  const componentId = normalizeText(
    payloadSource.component_id ||
    (report as any).product_sku ||
    (report as any).productSku
  );
  if (!componentId) return null;

  const createdAt = normalizeText((report as any).created_at || (report as any).createdAt);

  return {
    report_id: normalizeText((report as any).report_id || (report as any).reportId),
    created_at: createdAt,
    type: ALERT_IGNORED_TYPE,
    status: normalizeText(payloadSource.status).toUpperCase() === 'IGNORED' ? 'IGNORED' : 'ACTIVE',
    component_id: componentId,
    component_name: normalizeText(
      payloadSource.component_name ||
      String((report as any).product_name || (report as any).productName || '').replace(`${ALERT_IGNORED_REPORT_NAME} - `, '')
    ),
    updated_at: normalizeText(payloadSource.updated_at || (report as any).updatedAt || createdAt),
    updated_by: normalizeText(payloadSource.updated_by || (report as any).created_by || (report as any).createdBy),
  };
};

const setSavingFlag = (
  setSavingComponentIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
  componentId: string,
  isSaving: boolean
) => {
  setSavingComponentIds((prev) => {
    if (isSaving) return { ...prev, [componentId]: true };
    const next = { ...prev };
    delete next[componentId];
    return next;
  });
};

const persistPoRaisedRecord = async ({
  currentUser,
  componentId,
  componentName,
  orderedQty,
  existingRecord,
  setPoRaisedByComponent,
  setPoRaisedDrafts,
  setSavingComponentIds,
}: {
  currentUser: string;
  componentId: string;
  componentName: string;
  orderedQty: number;
  existingRecord?: AlertPoRaisedRecord;
  setPoRaisedByComponent: React.Dispatch<React.SetStateAction<Record<string, AlertPoRaisedRecord>>>;
  setPoRaisedDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setSavingComponentIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}) => {
  const normalizedQty = normalizePoRaisedQuantity(orderedQty);
  const now = new Date().toISOString();
  const reportId = existingRecord?.report_id || buildAlertReportId('RPT-ALERT-PO', componentId);
  const componentKey = normalizeComponentKey(componentId);
  const payload: AlertPoRaisedPayload = {
    type: ALERT_PO_RAISED_TYPE,
    status: normalizedQty > 0 ? 'OPEN' : 'CLEARED',
    component_id: componentId,
    component_name: componentName,
    ordered_qty: normalizedQty,
    updated_at: now,
    updated_by: currentUser,
  };
  const report: PlanningReport = {
    report_id: reportId,
    product_sku: componentId,
    product_name: `${ALERT_PO_RAISED_REPORT_NAME} - ${componentName}`,
    batch_size: normalizedQty,
    total_cost: 0,
    cost_per_unit: 0,
    breakdown_json: JSON.stringify(payload),
    created_at: existingRecord?.created_at || now,
    created_by: currentUser,
  };

  setSavingFlag(setSavingComponentIds, componentId, true);
  try {
    if (existingRecord?.report_id) {
      await updatePlanningReport(existingRecord.report_id, {
        product_sku: report.product_sku,
        product_name: report.product_name,
        batch_size: report.batch_size,
        total_cost: report.total_cost,
        cost_per_unit: report.cost_per_unit,
        breakdown_json: report.breakdown_json,
      });
    } else {
      await savePlanningReport(report);
    }

    const nextRecord: AlertPoRaisedRecord = {
      report_id: reportId,
      created_at: existingRecord?.created_at || now,
      ...payload,
    };

    setPoRaisedByComponent((prev) => ({
      ...prev,
      [componentKey]: nextRecord,
    }));
    setPoRaisedDrafts((prev) => ({
      ...prev,
      [componentId]: normalizedQty > 0 ? String(normalizedQty) : '',
    }));
  } finally {
    setSavingFlag(setSavingComponentIds, componentId, false);
  }
};

const persistIgnoredRecord = async ({
  currentUser,
  componentId,
  componentName,
  nextStatus,
  existingRecord,
  setIgnoredByComponent,
  setSavingComponentIds,
}: {
  currentUser: string;
  componentId: string;
  componentName: string;
  nextStatus: AlertIgnoredStatus;
  existingRecord?: AlertIgnoredRecord;
  setIgnoredByComponent: React.Dispatch<React.SetStateAction<Record<string, AlertIgnoredRecord>>>;
  setSavingComponentIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}) => {
  const now = new Date().toISOString();
  const reportId = existingRecord?.report_id || buildAlertReportId('RPT-ALERT-IGN', componentId);
  const componentKey = normalizeComponentKey(componentId);
  const payload: AlertIgnoredPayload = {
    type: ALERT_IGNORED_TYPE,
    status: nextStatus,
    component_id: componentId,
    component_name: componentName,
    updated_at: now,
    updated_by: currentUser,
  };
  const report: PlanningReport = {
    report_id: reportId,
    product_sku: componentId,
    product_name: `${ALERT_IGNORED_REPORT_NAME} - ${componentName}`,
    batch_size: 0,
    total_cost: 0,
    cost_per_unit: 0,
    breakdown_json: JSON.stringify(payload),
    created_at: existingRecord?.created_at || now,
    created_by: currentUser,
  };

  setSavingFlag(setSavingComponentIds, componentId, true);
  try {
    if (existingRecord?.report_id) {
      await updatePlanningReport(existingRecord.report_id, {
        product_sku: report.product_sku,
        product_name: report.product_name,
        batch_size: report.batch_size,
        total_cost: report.total_cost,
        cost_per_unit: report.cost_per_unit,
        breakdown_json: report.breakdown_json,
      });
    } else {
      await savePlanningReport(report);
    }

    const nextRecord: AlertIgnoredRecord = {
      report_id: reportId,
      created_at: existingRecord?.created_at || now,
      ...payload,
    };

    setIgnoredByComponent((prev) => ({
      ...prev,
      [componentKey]: nextRecord,
    }));
  } finally {
    setSavingFlag(setSavingComponentIds, componentId, false);
  }
};

interface Props {
  currentUser: string;
  inventory: Component[];
  transactions: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  suppliers: Supplier[];
  isReadOnly?: boolean;
}

export const AlertLinesTool: React.FC<Props> = ({
  currentUser,
  inventory,
  transactions,
  rawComponentLots = [],
  suppliers,
  isReadOnly = false,
}) => {
  const [targetDays, setTargetDays] = useState(30);
  const [poRaisedByComponent, setPoRaisedByComponent] = useState<Record<string, AlertPoRaisedRecord>>({});
  const [ignoredByComponent, setIgnoredByComponent] = useState<Record<string, AlertIgnoredRecord>>({});
  const [poRaisedDrafts, setPoRaisedDrafts] = useState<Record<string, string>>({});
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [savingComponentIds, setSavingComponentIds] = useState<Record<string, boolean>>({});
  const [isIgnoredOpen, setIsIgnoredOpen] = useState(false);
  const autoClearingIdsRef = useRef<Set<string>>(new Set());

  const stockLevels = useMemo(
    () => computeLedgerStockLevels(transactions, rawComponentLots),
    [transactions, rawComponentLots]
  );

  const lotSuppliersByComponent = useMemo(() => {
    const map = new Map<string, string[]>();

    rawComponentLots.forEach((lot) => {
      const itemId = normalizeComponentKey(lot.itemId);
      const supplierName = normalizeText(lot.supplier);
      if (!itemId || !supplierName) return;

      const existing = map.get(itemId) || [];
      if (!existing.includes(supplierName)) existing.push(supplierName);
      map.set(itemId, existing);
    });

    return map;
  }, [rawComponentLots]);

  const usageMap = useMemo(() => {
    const map: Record<string, number> = {};
    const now = new Date();
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(now.getDate() - 30);

    transactions.forEach((transaction) => {
      if (
        transaction.type === 'OUT' &&
        transaction.category === 'COMPONENT' &&
        new Date(resolveLedgerEventTime(transaction)) >= thirtyDaysAgo
      ) {
        map[transaction.itemId] = (map[transaction.itemId] || 0) + Number(transaction.quantity);
      }
    });

    Object.keys(map).forEach((key) => {
      map[key] = map[key] / 30;
    });

    return map;
  }, [transactions]);

  const alertSuggestions = useMemo(() => {
    const today = new Date();

    return inventory
      .map((component): AlertSuggestionRow | null => {
        const avgDailyUsage = Number(usageMap[component.component_id] || 0);
        if (avgDailyUsage <= 0) return null;

        const availableStock = Number(stockLevels[component.component_id]?.totalAvailable || 0);
        const daysUntilStockout = availableStock > 0 ? availableStock / avgDailyUsage : 0;
        if (daysUntilStockout >= targetDays) return null;

        const supplier = suppliers.find((row) => row.component_id === component.component_id);
        const leadTime = Number(supplier?.lead_time_days || 7);
        const backendSuppliers = lotSuppliersByComponent.get(normalizeComponentKey(component.component_id)) || [];
        const fallbackSuppliers = suppliers
          .filter((row) => normalizeComponentKey(row.component_id) === normalizeComponentKey(component.component_id))
          .map((row) => normalizeText(row.supplier_name))
          .filter(Boolean);
        const supplierNames = (backendSuppliers.length > 0 ? backendSuppliers : fallbackSuppliers)
          .filter((name, index, all) => all.indexOf(name) === index);

        let suggestedOrderQty = Math.max((targetDays * avgDailyUsage) - availableStock, 0);
        if (supplier) {
          if (suggestedOrderQty < supplier.moq) suggestedOrderQty = supplier.moq;
          if (supplier.pack_size > 0) {
            suggestedOrderQty = Math.ceil(suggestedOrderQty / supplier.pack_size) * supplier.pack_size;
          }
        }

        const stockoutDate = new Date(today.getTime() + (daysUntilStockout * 24 * 60 * 60 * 1000));
        const latestOrderDate = new Date(stockoutDate.getTime() - (leadTime * 24 * 60 * 60 * 1000));
        const daysUntilOrder = (latestOrderDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24);

        return {
          component_id: component.component_id,
          component_name: formatComponentListLabel(component),
          current_stock: availableStock,
          daily_usage: avgDailyUsage,
          days_until_stockout: daysUntilStockout,
          suggested_order_qty: Math.ceil(suggestedOrderQty),
          supplier_names: supplierNames,
          latest_order_date: latestOrderDate.toISOString().split('T')[0],
          risk_level: daysUntilOrder <= 2 ? 'High' : 'Medium',
        };
      })
      .filter((item): item is AlertSuggestionRow => Boolean(item))
      .sort((left, right) => left.days_until_stockout - right.days_until_stockout);
  }, [inventory, lotSuppliersByComponent, stockLevels, suppliers, targetDays, usageMap]);

  const activeAlertSuggestions = useMemo(
    () => alertSuggestions.filter((suggestion) => ignoredByComponent[normalizeComponentKey(suggestion.component_id)]?.status !== 'IGNORED'),
    [alertSuggestions, ignoredByComponent]
  );

  const ignoredAlertSuggestions = useMemo(
    () => alertSuggestions.filter((suggestion) => ignoredByComponent[normalizeComponentKey(suggestion.component_id)]?.status === 'IGNORED'),
    [alertSuggestions, ignoredByComponent]
  );

  useEffect(() => {
    let cancelled = false;

    const loadAlertMetadata = async () => {
      setIsLoadingMetadata(true);
      setMetadataError(null);
      try {
        const reports = await getPlanningReports();
        if (cancelled) return;

        const nextPoRaisedByComponent: Record<string, AlertPoRaisedRecord> = {};
        const nextIgnoredByComponent: Record<string, AlertIgnoredRecord> = {};

        reports.forEach((report) => {
          const poRaisedRecord = parseAlertPoRaisedReport(report);
          if (poRaisedRecord) {
            const componentKey = normalizeComponentKey(poRaisedRecord.component_id);
            const existing = nextPoRaisedByComponent[componentKey];
            if (!existing || resolveReportTime(poRaisedRecord.updated_at, poRaisedRecord.created_at) >= resolveReportTime(existing.updated_at, existing.created_at)) {
              nextPoRaisedByComponent[componentKey] = poRaisedRecord;
            }
          }

          const ignoredRecord = parseAlertIgnoredReport(report);
          if (ignoredRecord) {
            const componentKey = normalizeComponentKey(ignoredRecord.component_id);
            const existing = nextIgnoredByComponent[componentKey];
            if (!existing || resolveReportTime(ignoredRecord.updated_at, ignoredRecord.created_at) >= resolveReportTime(existing.updated_at, existing.created_at)) {
              nextIgnoredByComponent[componentKey] = ignoredRecord;
            }
          }
        });

        setPoRaisedByComponent(nextPoRaisedByComponent);
        setIgnoredByComponent(nextIgnoredByComponent);
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to load stock alert metadata:', error);
        setMetadataError(readErrorMessage(error));
      } finally {
        if (!cancelled) setIsLoadingMetadata(false);
      }
    };

    void loadAlertMetadata();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (isReadOnly || isLoadingMetadata) return;
    if (inventory.length === 0 || transactions.length === 0) return;

    const currentAlertIds = new Set(alertSuggestions.map((suggestion) => normalizeComponentKey(suggestion.component_id)));
    const staleRecords = Object.values(poRaisedByComponent).filter((record) => {
      const componentKey = normalizeComponentKey(record.component_id);
      return (
        record.status === 'OPEN' &&
        Number(record.ordered_qty || 0) > 0 &&
        !currentAlertIds.has(componentKey) &&
        !autoClearingIdsRef.current.has(componentKey)
      );
    });

    if (staleRecords.length === 0) return;

    staleRecords.forEach((record) => autoClearingIdsRef.current.add(normalizeComponentKey(record.component_id)));

    void Promise.all(
      staleRecords.map(async (record) => {
        try {
          await persistPoRaisedRecord({
            currentUser,
            componentId: record.component_id,
            componentName: record.component_name,
            orderedQty: 0,
            existingRecord: record,
            setPoRaisedByComponent,
            setPoRaisedDrafts,
            setSavingComponentIds,
          });
        } catch (error) {
          console.error(`Failed to clear stale PO raised record for ${record.component_id}:`, error);
        } finally {
          autoClearingIdsRef.current.delete(normalizeComponentKey(record.component_id));
        }
      })
    );
  }, [alertSuggestions, currentUser, inventory.length, isLoadingMetadata, isReadOnly, poRaisedByComponent, transactions.length]);

  const handleSavePoRaised = async (componentId: string, componentName: string) => {
    const draftValue = poRaisedDrafts[componentId];
    const existingRecord = poRaisedByComponent[normalizeComponentKey(componentId)];
    const nextQty = normalizePoRaisedQuantity(
      draftValue !== undefined && draftValue !== ''
        ? draftValue
        : existingRecord?.ordered_qty
    );

    if (nextQty <= 0) {
      alert('Enter the ordered quantity first, then click PO raised.');
      return;
    }

    try {
      await persistPoRaisedRecord({
        currentUser,
        componentId,
        componentName,
        orderedQty: nextQty,
        existingRecord,
        setPoRaisedByComponent,
        setPoRaisedDrafts,
        setSavingComponentIds,
      });
    } catch (error) {
      console.error(`Failed to save PO raised quantity for ${componentId}:`, error);
      alert(`Failed to save PO raised quantity. ${readErrorMessage(error)}`);
    }
  };

  const handleUpdatePoRaised = async (componentId: string, componentName: string) => {
    const existingRecord = poRaisedByComponent[normalizeComponentKey(componentId)];
    if (!existingRecord || existingRecord.status !== 'OPEN') {
      alert('Use PO raised first to create the backend record.');
      return;
    }

    const draftValue = poRaisedDrafts[componentId];
    const nextQty = normalizePoRaisedQuantity(
      draftValue !== undefined && draftValue !== ''
        ? draftValue
        : existingRecord.ordered_qty
    );

    if (nextQty <= 0) {
      alert('Enter the updated quantity first, then click the update button.');
      return;
    }

    try {
      await persistPoRaisedRecord({
        currentUser,
        componentId,
        componentName,
        orderedQty: nextQty,
        existingRecord,
        setPoRaisedByComponent,
        setPoRaisedDrafts,
        setSavingComponentIds,
      });
    } catch (error) {
      console.error(`Failed to update PO raised quantity for ${componentId}:`, error);
      alert(`Failed to update PO raised quantity. ${readErrorMessage(error)}`);
    }
  };

  const handleClearPoRaised = async (componentId: string, componentName: string) => {
    try {
      await persistPoRaisedRecord({
        currentUser,
        componentId,
        componentName,
        orderedQty: 0,
        existingRecord: poRaisedByComponent[normalizeComponentKey(componentId)],
        setPoRaisedByComponent,
        setPoRaisedDrafts,
        setSavingComponentIds,
      });
    } catch (error) {
      console.error(`Failed to clear PO raised quantity for ${componentId}:`, error);
      alert(`Failed to clear PO raised quantity. ${readErrorMessage(error)}`);
    }
  };

  const handleSetIgnored = async (componentId: string, componentName: string, nextIgnored: boolean) => {
    try {
      await persistIgnoredRecord({
        currentUser,
        componentId,
        componentName,
        nextStatus: nextIgnored ? 'IGNORED' : 'ACTIVE',
        existingRecord: ignoredByComponent[normalizeComponentKey(componentId)],
        setIgnoredByComponent,
        setSavingComponentIds,
      });
    } catch (error) {
      console.error(`Failed to update ignored state for ${componentId}:`, error);
      alert(`Failed to update ignored state. ${readErrorMessage(error)}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-black text-slate-900">Raw Component Alerting</h2>
        <p className="text-sm text-slate-600">
          This report uses inventory-ledger calculations only. Available stock is derived from component ledger movements, and suggested order quantity tops stock back up to the target days of cover.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm h-fit">
          <h3 className="font-bold text-slate-800 mb-4 flex items-center uppercase tracking-widest text-xs">
            <AlertTriangle className="w-4 h-4 mr-2 text-indigo-600" /> Configuration
          </h3>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-2">Target Days of Cover</label>
            <input
              type="number"
              className="w-full border-slate-300 rounded-lg text-sm font-bold text-indigo-600 p-2.5"
              value={targetDays}
              onChange={(event) => setTargetDays(Number(event.target.value))}
            />
            <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
              Daily usage is calculated from the last 30 days of component `OUT` ledger transactions. Suggested order quantity = (`target days` x `daily usage`) - `ledger available stock`, then rounded to supplier MOQ and pack size where available.
            </p>
          </div>
        </div>

        <div className="lg:col-span-3 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-700 text-sm uppercase tracking-wide">Stock Alert Report</h3>
                {!isReadOnly && <div className="text-[10px] text-slate-400 mt-1">Use Ignore and Restore to manage what stays in view.</div>}
              </div>
              <span className="bg-red-100 text-red-700 text-xs font-bold px-2 py-1 rounded">{activeAlertSuggestions.length} Items Critical</span>
            </div>
            {(isLoadingMetadata || metadataError) && (
              <div className={`px-6 py-3 text-xs border-b ${metadataError ? 'bg-amber-50 text-amber-700 border-amber-100' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>
                {metadataError ? `Alert metadata could not be loaded. ${metadataError}` : 'Loading alert metadata...'}
              </div>
            )}

            {alertSuggestions.length === 0 ? (
              <div className="p-12 text-center text-slate-400 italic">
                <CheckCircle className="w-12 h-12 mx-auto mb-3 text-green-200" />
                No items below alert threshold.
              </div>
            ) : activeAlertSuggestions.length === 0 ? (
              <div className="p-12 text-center text-slate-400 italic">
                <CheckCircle className="w-12 h-12 mx-auto mb-3 text-slate-200" />
                All current alerts are in Ignored.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full table-fixed text-sm text-left">
                  <colgroup>
                    <col className="w-[11%]" />
                    <col className="w-[29%]" />
                    <col className="w-[21%]" />
                    <col className="w-[11%]" />
                    <col className="w-[28%]" />
                  </colgroup>
                  <thead className="bg-white text-slate-500 font-bold uppercase text-[10px] tracking-[0.22em] border-b border-slate-100">
                    <tr>
                      <th className="px-5 py-2.5">Risk Level</th>
                      <th className="px-5 py-2.5">Raw Component</th>
                      <th className="px-5 py-2.5">Stock Summary</th>
                      <th className="px-5 py-2.5 text-right">Suggested Order</th>
                      <th className="px-5 py-2.5">PO Raised</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeAlertSuggestions.map((suggestion) => {
                      const componentKey = normalizeComponentKey(suggestion.component_id);
                      const poRaisedRecord = poRaisedByComponent[componentKey];
                      const hasPoRaised = poRaisedRecord?.status === 'OPEN' && Number(poRaisedRecord?.ordered_qty || 0) > 0;
                      const poRaisedDraft = poRaisedDrafts[suggestion.component_id];
                      const poRaisedInputValue = poRaisedDraft ?? (hasPoRaised ? String(normalizePoRaisedQuantity(poRaisedRecord?.ordered_qty)) : '');
                      const isSavingRow = Boolean(savingComponentIds[suggestion.component_id]);
                      const poRaisedDateLabel = hasPoRaised
                        ? `Raised on ${formatAlertDate(poRaisedRecord?.updated_at)}`
                        : `Order by ${suggestion.latest_order_date}`;

                      return (
                        <tr
                          key={suggestion.component_id}
                          className={hasPoRaised ? 'bg-emerald-50/40 hover:bg-emerald-50/60' : 'hover:bg-slate-50'}
                        >
                          <td className="px-5 py-2.5 align-middle">
                            <div className="flex flex-col items-start gap-1.5">
                              {suggestion.risk_level === 'High' ? (
                                <span className="text-[10px] font-black bg-red-100 text-red-700 px-2 py-1 rounded-full inline-flex w-fit items-center leading-none"><AlertCircle className="w-3 h-3 mr-1" /> HIGH</span>
                              ) : (
                                <span className="text-[10px] font-black bg-orange-100 text-orange-700 px-2 py-1 rounded-full inline-flex w-fit items-center leading-none"><Clock className="w-3 h-3 mr-1" /> MED</span>
                              )}
                              <div className="flex items-center gap-1">
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    title="Ignore item"
                                    aria-label="Ignore item"
                                    className="inline-flex items-center justify-center w-7 h-7 text-slate-500 border border-slate-200 rounded-full hover:bg-slate-50"
                                    onClick={() => void handleSetIgnored(suggestion.component_id, suggestion.component_name, true)}
                                  >
                                    <EyeOff className="w-3 h-3" />
                                  </button>
                                )}
                                {hasPoRaised && (
                                  <div
                                    title="Action logged"
                                    aria-label="Action logged"
                                    className="inline-flex items-center justify-center w-7 h-7 text-emerald-700 bg-emerald-100 border border-emerald-200 rounded-full"
                                  >
                                    <CheckCircle className="w-3 h-3" />
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-2.5 align-middle">
                            <div className="w-full max-w-full space-y-1">
                              <div
                                className="font-bold text-[13px] leading-[1.2] text-slate-700 break-words"
                                title={suggestion.component_name}
                                style={{
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                }}
                              >
                                {suggestion.component_name}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] leading-none">
                                <div
                                  className="text-slate-400 font-mono whitespace-nowrap overflow-hidden text-ellipsis max-w-[150px]"
                                  title={suggestion.component_id}
                                >
                                  {suggestion.component_id}
                                </div>
                                <div className="text-slate-300">•</div>
                                <div
                                  className="text-slate-400 whitespace-nowrap overflow-hidden text-ellipsis max-w-[72px]"
                                  title={suggestion.supplier_names.length > 0 ? suggestion.supplier_names.join(', ') : 'No supplier recorded'}
                                >
                                  {suggestion.supplier_names.length > 0 ? suggestion.supplier_names.join(', ') : 'No supplier recorded'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-2.5 align-middle">
                            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-50/80 border border-slate-200 px-2.5 py-1.5 min-w-[180px]">
                              <div className="flex flex-col items-center justify-center gap-1 text-center min-h-[72px]">
                                <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-slate-400">Ledger</div>
                                <div className="font-mono text-[12px] leading-none text-slate-700">{suggestion.current_stock.toFixed(1)}</div>
                                <div className="text-[8px] uppercase tracking-[0.12em] text-transparent">/ day</div>
                              </div>
                              <div className="flex flex-col items-center justify-center gap-1 text-center border-x border-slate-200 min-h-[72px]">
                                <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-slate-400">Usage</div>
                                <div className="font-mono text-[12px] leading-none text-slate-700">{suggestion.daily_usage.toFixed(2)}</div>
                                <div className="text-[8px] text-slate-400 uppercase tracking-[0.12em]">/ day</div>
                              </div>
                              <div className="flex flex-col items-center justify-center gap-1 text-center min-h-[72px]">
                                <div className="text-[8px] font-bold uppercase tracking-[0.16em] text-slate-400">Days</div>
                                <div className="font-mono text-[12px] leading-none text-slate-700">{suggestion.days_until_stockout.toFixed(1)}</div>
                                <div className="text-[8px] text-slate-400 uppercase tracking-[0.12em]">left</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-2.5 text-right align-middle font-bold text-[14px] text-indigo-600 bg-indigo-50/25">+{suggestion.suggested_order_qty}</td>
                          <td className="px-5 py-2.5 align-middle">
                            {isReadOnly ? (
                              <div className="space-y-0.5 min-w-[160px]">
                                <div className={`text-xs font-bold ${hasPoRaised ? 'text-emerald-700' : 'text-slate-500'}`}>
                                  {hasPoRaised ? `${normalizePoRaisedQuantity(poRaisedRecord?.ordered_qty)} ordered` : 'Not raised yet'}
                                </div>
                                <div className="text-[10px] text-slate-400">{poRaisedDateLabel}</div>
                              </div>
                            ) : (
                              <div className="space-y-1 min-w-[175px]">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    className="w-16 border-slate-300 rounded-lg text-[11px] font-semibold text-slate-700 px-2 py-1.5 disabled:bg-slate-100 disabled:text-slate-400"
                                    value={poRaisedInputValue}
                                    placeholder=""
                                    disabled={isSavingRow}
                                    onChange={(event) => setPoRaisedDrafts((prev) => ({
                                      ...prev,
                                      [suggestion.component_id]: event.target.value,
                                    }))}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        void handleSavePoRaised(suggestion.component_id, suggestion.component_name);
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="px-2 py-1.5 rounded-lg bg-emerald-600 text-white text-[9px] font-bold uppercase tracking-wide disabled:bg-slate-300 leading-none"
                                    disabled={isSavingRow}
                                    onClick={() => void handleSavePoRaised(suggestion.component_id, suggestion.component_name)}
                                  >
                                    PO raised
                                  </button>
                                  <button
                                    type="button"
                                    title="Update PO raised quantity"
                                    aria-label="Update PO raised quantity"
                                    className="p-1.5 rounded-lg border border-slate-300 text-slate-600 disabled:bg-slate-100 disabled:text-slate-300"
                                    disabled={isSavingRow || !hasPoRaised}
                                    onClick={() => void handleUpdatePoRaised(suggestion.component_id, suggestion.component_name)}
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  </button>
                                  {hasPoRaised && (
                                    <button
                                      type="button"
                                      title="Clear PO raised quantity"
                                      aria-label="Clear PO raised quantity"
                                      className="p-1.5 rounded-lg border border-slate-300 text-slate-600 disabled:bg-slate-100 disabled:text-slate-300"
                                      disabled={isSavingRow}
                                      onClick={() => void handleClearPoRaised(suggestion.component_id, suggestion.component_name)}
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  {isSavingRow && <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin" />}
                                </div>
                                <div className="text-[10px] text-slate-400">{poRaisedDateLabel}</div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center gap-4">
              <button
                type="button"
                className="flex items-center gap-2 text-left"
                onClick={() => setIsIgnoredOpen((prev) => !prev)}
              >
                {isIgnoredOpen ? (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                )}
                <div>
                  <h3 className="font-bold text-slate-700 text-sm uppercase tracking-wide">Ignored</h3>
                  <div className="text-[10px] text-slate-400 mt-1">Items moved here are hidden from the top report, but stay shared and reversible.</div>
                </div>
              </button>
              <span className="bg-slate-200 text-slate-700 text-xs font-bold px-2 py-1 rounded">{ignoredAlertSuggestions.length} Items</span>
            </div>
            {!isIgnoredOpen ? (
              <div className="px-6 py-4 text-xs text-slate-400">Ignored items are folded by default.</div>
            ) : ignoredAlertSuggestions.length === 0 ? (
              <div className="p-8 text-center text-slate-400 italic">
                Drop items here to stop monitoring them in the main report.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {ignoredAlertSuggestions.map((suggestion) => {
                  const ignoredRecord = ignoredByComponent[normalizeComponentKey(suggestion.component_id)];
                  const isSavingIgnored = Boolean(savingComponentIds[suggestion.component_id]);
                  return (
                    <div
                      key={suggestion.component_id}
                      className="px-6 py-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between hover:bg-slate-50"
                    >
                      <div>
                        <div className="font-bold text-slate-800">{suggestion.component_name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{suggestion.component_id}</div>
                        <div className="text-[10px] text-slate-400">
                          {suggestion.supplier_names.length > 0 ? suggestion.supplier_names.join(', ') : 'No supplier recorded'}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">
                          Ignored on {formatAlertDate(ignoredRecord?.updated_at)}. Order by {suggestion.latest_order_date}.
                        </div>
                      </div>
                      {!isReadOnly && (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold uppercase tracking-wide hover:bg-white disabled:bg-slate-100 disabled:text-slate-300"
                          disabled={isSavingIgnored}
                          onClick={() => void handleSetIgnored(suggestion.component_id, suggestion.component_name, false)}
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Restore
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
