/**
 * HARD BOUNDARY: COMP IN CHANGE REQUEST
 * 
 * AUTHORITY: Inventory Reception Logic (Goods In).
 * RULES:
 * 1. Must preserve auditability and prevent double-counting.
 * 2. No master data edits allowed from this view.
 * 3. All receipts must link to a valid PO or Supplier.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { Component, Product, InventoryTransaction, Supplier, LocationName, RawComponentLot, ComponentType, CategoryMaster } from '../../types';
import { Truck, CheckCircle, ShieldCheck, Lock, Edit, Trash2, Loader2, AlertTriangle, History, X, Save, Calendar, Beaker, Box, CheckSquare } from 'lucide-react';
import { RAW_COMPONENT_REGISTRY } from '../../masterdata/rawComponentRegistry';
import { ActivityFilterBar } from './ActivityFilterBar';
import { SortableHeader } from './SortableHeader';

interface Props {
  currentUser: string;
  inventory: Component[];
  products: Product[];
  categories?: CategoryMaster[];
  transactions: InventoryTransaction[];
  suppliers: Supplier[];
  rawComponentLots: RawComponentLot[];
  onTransaction: (
    tx: Omit<InventoryTransaction, 'id' | 'date' | 'itemName' | 'unit'> & { unit?: string },
    lotMetadata?: any
  ) => Promise<InventoryTransaction | void> | InventoryTransaction | void;
  onCreateLot?: (lot: RawComponentLot) => void;
  onUpdateLot?: (qcNumber: string, updates: Partial<RawComponentLot>, reason: string, user: string) => void;
  onDeleteLot?: (qcNumber: string) => Promise<void>;
  onEditLotInit: (lot: RawComponentLot) => void;
  isReadOnly?: boolean;
}

const SAFE_UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'bag', 'box', 'drum', 'can', 'm', 'roll', 'unit'];
const UI_ITEM_CATEGORIES = [
  'consumables',
  'dispensing',
  'ingredients',
  'label',
  'primary packaging',
  'secondary packaging'
] as const;
type UiItemCategory = (typeof UI_ITEM_CATEGORIES)[number];

const mapComponentTypeToUiCategory = (type: ComponentType): UiItemCategory | '' => {
  switch (type) {
    case 'CONSUMABLE':
      return 'consumables';
    case 'DISPENSING':
      return 'dispensing';
    case 'INGREDIENT':
      return 'ingredients';
    case 'LABEL':
      return 'label';
    case 'PRIMARY_PACKAGING':
      return 'primary packaging';
    case 'SECONDARY_PACKAGING':
      return 'secondary packaging';
    default:
      return '';
  }
};
const normalizeId = (value: unknown): string => String(value ?? '').trim().toLowerCase();

// Default state for new items (minimized for streamlined entry)
const INITIAL_INTAKE_STATE = {
    itemId: '',
    quantity: '',
    supplier: '',
    manufacturer: '',
    price: '',
    qc_number: '',
    location: 'Northgate' as LocationName,
    unit: '',
};

// --- Naming & Formatting Helpers (Mirrors MasterDataView logic) ---

const stripLeadingCode = (val: string | number | undefined | null): string => {
  if (val === undefined || val === null || val === "") return "";
  let str = String(val).trim();
  str = str.replace(/^\s*\d{1,2}\s*[-–]\s*/, '');
  str = str.replace(/^\s*\d+\s+/, '');
  return str.trim();
};

const resolveCategoryLabel = (
  type: ComponentType,
  categoryValue: string | number | undefined,
  categories: CategoryMaster[]
): string => {
  if (categoryValue === undefined || categoryValue === null || categoryValue === "") return "";
  const cvStr = String(categoryValue).trim();
  const config = RAW_COMPONENT_REGISTRY[type];
  if (!config) return stripLeadingCode(cvStr);

  const staticOpt = config.categoryOptions.find(o => 
      o.code === cvStr || 
      parseInt(o.code, 10).toString() === cvStr
  );
  if (staticOpt) return staticOpt.label;
  
  const dynamicOpt = categories.find(
    (c) =>
      c.type === type &&
      (c.category_code === cvStr || parseInt(c.category_code, 10).toString() === cvStr)
  );
  if (dynamicOpt) return dynamicOpt.category_label;

  return stripLeadingCode(cvStr);
};

const formatComponentListLabel = (item: Component, categories: CategoryMaster[]): string => {
  const name = item.component_name || "";
  const categoryValue = item.category;
  const subcategory = item.subcategory || "";

  switch(item.type) {
    case 'PRIMARY_PACKAGING': {
      const cleanName = stripLeadingCode(name).replace(/\s+\d+$/, '').trim();
      const cleanCat = stripLeadingCode(resolveCategoryLabel('PRIMARY_PACKAGING', categoryValue, categories));
      return [cleanName, cleanCat].filter(Boolean).join(' ').trim();
    }
    case 'DISPENSING': {
      const cleanName = stripLeadingCode(name);
      const cleanCat = stripLeadingCode(resolveCategoryLabel('DISPENSING', categoryValue, categories));
      return [cleanName, cleanCat, subcategory].filter(Boolean).join(' ').trim();
    }
    case 'SECONDARY_PACKAGING':
      return `${name} ${subcategory}`.trim();
    case 'CONSUMABLE':
      return `${name} ${subcategory}`.trim();
    case 'LABEL':
      return `${stripLeadingCode(name)} ${subcategory}`.trim();
    case 'PALLET_LOGISTICS': {
      const resolvedCat = resolveCategoryLabel('PALLET_LOGISTICS', categoryValue, categories);
      const cleanCat = stripLeadingCode(resolvedCat);
      return `${name} ${cleanCat} ${subcategory}`.trim();
    }
    default:
      return String(name);
  }
};

const normalizeSearchText = (value: unknown): string =>
  String(value ?? '').toLowerCase().trim();

const getDateOnlyValue = (value: string): string => {
  const source = String(value || '').trim();
  if (!source) return '';
  const matched = source.match(/^\d{4}-\d{2}-\d{2}/);
  if (matched) return matched[0];
  const t = new Date(source).getTime();
  if (!Number.isFinite(t)) return '';
  return new Date(t).toISOString().slice(0, 10);
};

const getDefaultLast30DaysRange = (): { from: string; to: string } => {
  const toDate = new Date();
  const fromDate = new Date(toDate);
  fromDate.setDate(fromDate.getDate() - 29);
  return {
    from: fromDate.toISOString().slice(0, 10),
    to: toDate.toISOString().slice(0, 10),
  };
};

const matchesSearch = (fields: Array<unknown>, query: string): boolean => {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const normalizedFields = fields.map(normalizeSearchText);
  return tokens.every((token) => normalizedFields.some((field) => field.includes(token)));
};

const escapeCsv = (value: string | number): string => {
  const text = String(value ?? '');
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
};

type RecentActivitySortKey = 'date' | 'item' | 'supplier' | 'qty' | 'unitCost' | 'qc' | 'user';

export const ComponentReception: React.FC<Props> = ({
  currentUser, inventory, products, categories = [], transactions, suppliers, rawComponentLots,
  onTransaction, onCreateLot, onUpdateLot, onDeleteLot, onEditLotInit, isReadOnly
}) => {
  const defaultRecentActivityDateRange = useMemo(() => getDefaultLast30DaysRange(), []);
  // Intake Form State
  const [compIn, setCompIn] = useState(INITIAL_INTAKE_STATE);
  const [selectedCompInCategory, setSelectedCompInCategory] = useState<UiItemCategory | ''>('');
  const [isReceiving, setIsReceiving] = useState(false);
  
  // Local Edit Modal State
  const [editingLot, setEditingLot] = useState<RawComponentLot | null>(null);
  const [editForm, setEditForm] = useState<Partial<RawComponentLot>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Deletion State
  const [deleteConfirmLot, setDeleteConfirmLot] = useState<RawComponentLot | null>(null);
  const [isProcessingDelete, setIsProcessingDelete] = useState(false);
  
  // Release State
  const [releaseConfirmLot, setReleaseConfirmLot] = useState<RawComponentLot | null>(null);
  const [isProcessingRelease, setIsProcessingRelease] = useState(false);
  const [isProcessingBulkRelease, setIsProcessingBulkRelease] = useState(false);
  const [recentActivityDraftFromDate, setRecentActivityDraftFromDate] = useState(defaultRecentActivityDateRange.from);
  const [recentActivityDraftToDate, setRecentActivityDraftToDate] = useState(defaultRecentActivityDateRange.to);
  const [recentActivityDraftSupplier, setRecentActivityDraftSupplier] = useState('all');
  const [recentActivityDraftSearchQuery, setRecentActivityDraftSearchQuery] = useState('');
  const [recentActivityAppliedFromDate, setRecentActivityAppliedFromDate] = useState(defaultRecentActivityDateRange.from);
  const [recentActivityAppliedToDate, setRecentActivityAppliedToDate] = useState(defaultRecentActivityDateRange.to);
  const [recentActivityAppliedSupplier, setRecentActivityAppliedSupplier] = useState('all');
  const [recentActivityAppliedSearchQuery, setRecentActivityAppliedSearchQuery] = useState('');
  const [recentActivitySortState, setRecentActivitySortState] = useState<{ key: RecentActivitySortKey; dir: 'asc' | 'desc' }>({
    key: 'date',
    dir: 'desc',
  });
  const filterFieldClass = 'w-full h-11 border border-slate-300 rounded bg-white px-3 text-base sm:text-sm shadow-none';

  // --- Derived Data ---

  const selectedCompInUnit = useMemo(() => {
    if (!compIn.itemId) return '';
    const item = inventory.find(i => i.component_id === compIn.itemId);
    return item?.default_unit || '';
  }, [compIn.itemId, inventory]);

  const quarantineLots = useMemo(() => {
      return rawComponentLots.filter(lot => {
          const hasInTx = transactions.some(tx => tx.batchNumber === lot.qc_number && tx.type === 'IN');
          if (hasInTx) return false;
          const statusLower = (lot.qcStatus || '').trim().toLowerCase();
          return statusLower !== 'rejected';
      });
  }, [rawComponentLots, transactions]);

  const releasableQuarantineLots = useMemo(() => {
      return quarantineLots.filter((lot) => (lot.qcStatus || '').trim().toLowerCase() === 'qc passed');
  }, [quarantineLots]);

  const latestLotByItemId = useMemo(() => {
      const byItemId = new Map<string, RawComponentLot>();
      const getLotTime = (lot: RawComponentLot): number => {
          const ts = new Date(lot.updatedAt || lot.createdAt || lot.deliveryDate || '').getTime();
          return Number.isFinite(ts) ? ts : Number.NEGATIVE_INFINITY;
      };

      rawComponentLots.forEach((lot) => {
          const key = normalizeId(lot.itemId);
          if (!key) return;
          const existing = byItemId.get(key);
          if (!existing || getLotTime(lot) >= getLotTime(existing)) {
              byItemId.set(key, lot);
          }
      });

      return byItemId;
  }, [rawComponentLots]);

  const recentQcActivity = useMemo(() => {
      // Activity must reflect the full raw_component_lot sheet, sorted newest first.
      return [...rawComponentLots].sort(
        (a, b) =>
          new Date(b.updatedAt || b.createdAt || b.deliveryDate || 0).getTime() -
          new Date(a.updatedAt || a.createdAt || a.deliveryDate || 0).getTime()
      );
  }, [rawComponentLots]);

  const componentLabelById = useMemo(() => {
      const byId: Record<string, string> = {};
      inventory.forEach((item) => {
          byId[item.component_id] = formatComponentListLabel(item, categories);
      });
      return byId;
  }, [inventory, categories]);

  const recentActivitySupplierOptions = useMemo(() => {
      const names = new Set<string>();
      recentQcActivity.forEach((lot) => {
          const supplier = String(lot.supplier || '').trim();
          if (supplier) names.add(supplier);
      });
      return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [recentQcActivity]);

  const filteredRecentQcActivity = useMemo(() => {
      return recentQcActivity.filter((lot) => {
          const eventDate = String(lot.updatedAt || lot.createdAt || lot.deliveryDate || '');
          const dateOnly = getDateOnlyValue(eventDate);
          if (recentActivityAppliedFromDate && (!dateOnly || dateOnly < recentActivityAppliedFromDate)) return false;
          if (recentActivityAppliedToDate && (!dateOnly || dateOnly > recentActivityAppliedToDate)) return false;
          if (recentActivityAppliedSupplier !== 'all' && String(lot.supplier || '') !== recentActivityAppliedSupplier) return false;

          const itemName = componentLabelById[lot.itemId] || lot.itemId || '';
          const qcNumber = lot.qc_number || '';
          const supplier = lot.supplier || '';
          const updatedBy = lot.updatedBy || '';
          const qcStatus = lot.qcStatus || '';
          const notes = lot.qcNotes || '';
          return matchesSearch([itemName, qcNumber, supplier, updatedBy, qcStatus, notes], recentActivityAppliedSearchQuery);
      });
  }, [
    recentQcActivity,
    componentLabelById,
    recentActivityAppliedFromDate,
    recentActivityAppliedToDate,
    recentActivityAppliedSupplier,
    recentActivityAppliedSearchQuery,
  ]);

  const sortedRecentQcActivity = useMemo(() => {
      const compareDate = (left: RawComponentLot, right: RawComponentLot): number => {
          const tl = new Date(left.updatedAt || left.createdAt || left.deliveryDate || '').getTime();
          const tr = new Date(right.updatedAt || right.createdAt || right.deliveryDate || '').getTime();
          const leftValid = Number.isFinite(tl);
          const rightValid = Number.isFinite(tr);
          if (!leftValid && !rightValid) return 0;
          if (!leftValid) return 1;
          if (!rightValid) return -1;
          return tl - tr;
      };
      const compareText = (left: string, right: string): number =>
          String(left || '').localeCompare(String(right || ''), undefined, { sensitivity: 'base' });
      const compareNumber = (left: number, right: number): number => left - right;

      const indexed = filteredRecentQcActivity.map((lot, index) => ({ lot, index }));
      indexed.sort((a, b) => {
          let base = 0;
          switch (recentActivitySortState.key) {
              case 'date':
                  base = compareDate(a.lot, b.lot);
                  break;
              case 'item':
                  base = compareText(componentLabelById[a.lot.itemId] || a.lot.itemId, componentLabelById[b.lot.itemId] || b.lot.itemId);
                  break;
              case 'supplier':
                  base = compareText(a.lot.supplier || '', b.lot.supplier || '');
                  break;
              case 'qty':
                  base = compareNumber(Number(a.lot.received_qty || 0), Number(b.lot.received_qty || 0));
                  break;
              case 'unitCost':
                  base = compareNumber(Number(a.lot.unit_price || 0), Number(b.lot.unit_price || 0));
                  break;
              case 'qc':
                  base = compareText(a.lot.qcStatus || '', b.lot.qcStatus || '');
                  break;
              case 'user':
                  base = compareText(a.lot.updatedBy || '', b.lot.updatedBy || '');
                  break;
              default:
                  base = compareDate(a.lot, b.lot);
                  break;
          }
          if (base === 0) return a.index - b.index;
          return recentActivitySortState.dir === 'asc' ? base : -base;
      });
      return indexed.map((entry) => entry.lot);
  }, [filteredRecentQcActivity, recentActivitySortState, componentLabelById]);

  const compInOptions = useMemo(() => {
    return inventory.map(i => ({
        id: i.component_id,
        name: formatComponentListLabel(i, categories),
        unit: i.default_unit || "unit",
        group: i.type.replace('_', ' '),
        uiCategory: mapComponentTypeToUiCategory(i.type),
        note: i.notes || ""
    })).sort((a,b) => (a.group || "").localeCompare(b.group || "") || (a.name || "").localeCompare(b.name || ""));
  }, [inventory, categories]);

  const filteredCompInOptions = useMemo(() => {
    if (!selectedCompInCategory) return [];
    return compInOptions.filter(opt => opt.uiCategory === selectedCompInCategory);
  }, [compInOptions, selectedCompInCategory]);

  const groupedCompInOptions = useMemo(() => {
    const groups: Record<string, typeof filteredCompInOptions> = {};
    filteredCompInOptions.forEach(opt => {
      if (!groups[opt.group]) groups[opt.group] = [];
      groups[opt.group].push(opt);
    });
    return groups;
  }, [filteredCompInOptions]);

  useEffect(() => {
    if (!compIn.itemId) return;
    const stillVisible = filteredCompInOptions.some(opt => opt.id === compIn.itemId);
    if (!stillVisible) {
      setCompIn(prev => ({ ...prev, itemId: '', unit: '' }));
    }
  }, [filteredCompInOptions, compIn.itemId]);

  const derivedQCNumber = useMemo(() => {
    if (!compIn.itemId) return "";
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const base = `${compIn.itemId}-${dateStr}`;
    
    // Check both Transactions and Unreleased Lots to prevent collision on new items
    const existingInTx = transactions.filter(t => 
      t.itemId === compIn.itemId && 
      t.batchNumber && 
      t.batchNumber.startsWith(base)
    ).map(t => t.batchNumber!);

    const existingInLots = rawComponentLots.filter(l => 
        l.itemId === compIn.itemId && 
        l.qc_number && 
        l.qc_number.startsWith(base)
    ).map(l => l.qc_number);

    const allMatches = new Set([...existingInTx, ...existingInLots]);
    const seq = (allMatches.size + 1).toString().padStart(2, '0');
    return `${base}${seq}`;
  }, [compIn.itemId, transactions, rawComponentLots]);

  const resolveQCCollision = (requestedQC: string) => {
    const fromTx = transactions.map(t => t.batchNumber).filter(Boolean) as string[];
    const fromLots = rawComponentLots.map(l => l.qc_number).filter(Boolean) as string[];
    const allExisting = new Set([...fromTx, ...fromLots]);

    if (!allExisting.has(requestedQC)) return requestedQC;
    let counter = 2;
    while (allExisting.has(`${requestedQC}-${counter}`)) {
      counter++;
    }
    return `${requestedQC}-${counter}`;
  };

  const uniqueSuppliersList = useMemo(() => {
    const names = new Set<string>();
    suppliers.forEach(s => names.add(s.supplier_name));
    transactions.forEach(t => { if (t.supplier) names.add(t.supplier); });
    rawComponentLots.forEach(l => { if (l.supplier) names.add(l.supplier); });
    return Array.from(names).filter(Boolean).sort();
  }, [suppliers, transactions, rawComponentLots]);

  // --- Handlers ---

  const handleCompIn = async () => {
    if (isReadOnly) return;
    const parsedQty = Number(compIn.quantity);
    const quantityMissingOrInvalid = compIn.quantity === '' || Number.isNaN(parsedQty);
    if (!compIn.itemId || quantityMissingOrInvalid || parsedQty < 0) {
        alert("Please select an item and enter a valid quantity (0 or greater).");
        return;
    }
    
    if (!onCreateLot) {
        alert("System Error: Create Lot function not available.");
        return;
    }

    setIsReceiving(true);
    
    // Auto-generate QC if not manually provided
    const baseQC = compIn.qc_number || derivedQCNumber;
    const finalQC = resolveQCCollision(baseQC);
    const deliveryDate = new Date().toISOString().split('T')[0];

    // Minimal Metadata for Quick Receipt
    const newLot: RawComponentLot = {
        qc_number: finalQC,
        itemId: compIn.itemId,
        received_qty: Number(compIn.quantity),
        unit: compIn.unit || selectedCompInUnit || 'unit',
        unit_price: Number(compIn.price),
        location: compIn.location,
        supplier: compIn.supplier,
        deliveryDate: deliveryDate,
        qcStatus: 'On hold',
        manufacturer: compIn.manufacturer,
        // Empty defaults for detail fields to be filled later
        mfgBatch: '',
        mfgDate: '',
        expDate: '',
        tdsStored: 'No',
        sdsStored: 'No',
        coaStored: 'No',
        qcNotes: '',
        ph: '',
        titration: '',
        appearance: '',
        lodMoisture: '',
        cfu: '',
        checkMaterial: 'N/A',
        checkPrinting: 'N/A',
        checkSize: 'N/A',
        checkCorrectItem: 'N/A',
        checkCorrectQuantity: 'N/A',
        history: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: currentUser,
        updatedBy: currentUser
    };

    try {
        await onCreateLot(newLot);
        setCompIn(INITIAL_INTAKE_STATE);
    } catch (e) {
        console.error("Receipt failed", e);
        alert("Failed to receive item.");
    } finally {
        setIsReceiving(false);
    }
  };

  const handleOpenEdit = (lot: RawComponentLot) => {
      setEditingLot(lot);
      setEditForm({ ...lot });
  };

  const handleSaveEdit = async () => {
      if (!editingLot || !onUpdateLot) return;
      setIsSavingEdit(true);
      try {
          // Calculate History Diff
          const changes: string[] = [];
          (Object.keys(editForm) as (keyof RawComponentLot)[]).forEach(k => {
              // Skip ignored fields
              if (['updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'history', 'qc_number'].includes(k)) return;
              
              const newVal = editForm[k];
              const oldVal = editingLot[k];
              
              // Loose equality check to handle potential type mismatches (string vs number)
              if (newVal != oldVal) {
                  const n = newVal === undefined || newVal === null ? '' : String(newVal);
                  const o = oldVal === undefined || oldVal === null ? '' : String(oldVal);
                  if (n !== o) {
                      changes.push(`${k}: ${o || '""'} -> ${n}`);
                  }
              }
          });

          const finalUpdates = { ...editForm };
          
          if (changes.length > 0) {
              const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
              const historyEntry = `[${timestamp}] ${currentUser}: ${changes.join('; ')}`;
              const existingHistory = editingLot.history || '';
              finalUpdates.history = existingHistory ? `${existingHistory}\n${historyEntry}` : historyEntry;
          }

          await onUpdateLot(editingLot.qc_number, finalUpdates, "QC Amendment", currentUser);
          setEditingLot(null);
          setEditForm({});
      } catch (e) {
          console.error("Update failed", e);
          alert("Failed to update QC details.");
      } finally {
          setIsSavingEdit(false);
      }
  };

  const handleDeleteWithDelay = async (qcNumber: string) => {
      if (isReadOnly) return;
      if (!qcNumber || !onDeleteLot) return;
      // Optimistic handled by parent usually, but we need to wait for API
      try { await onDeleteLot(qcNumber); } catch (e: any) { console.error("Delete failed:", e); }
  };

  const handleRequestDelete = (lot: RawComponentLot) => {
      if (isReadOnly) return;
      setDeleteConfirmLot(lot);
  };

  const handleConfirmDelete = async () => {
      if (deleteConfirmLot) {
          setIsProcessingDelete(true);
          await handleDeleteWithDelay(deleteConfirmLot.qc_number);
          setIsProcessingDelete(false);
          setDeleteConfirmLot(null);
          setEditingLot(null); // Close edit modal if open
      }
  };

  const handleRequestRelease = (lot: RawComponentLot) => {
      if (isReadOnly) return;
      if (!lot.qc_number) return;
      const currentStatus = (lot.qcStatus || '').trim().toLowerCase();
      // Allow release if manually set to QC passed OR if user forces it (though UI should guide to pass first)
      if (currentStatus !== 'qc passed') {
          if (!confirm("This lot is not marked as 'QC Passed'. Release anyway?")) return;
      }
      setReleaseConfirmLot(lot);
  };

  const releaseLotToInventory = async (lot: RawComponentLot): Promise<boolean> => {
      try {
          const normalizedItemId = normalizeId(lot.itemId);
          const matchedComponent = inventory.find(i => normalizeId(i.component_id) === normalizedItemId);
          const matchedProduct = products.find(p => normalizeId(p.sku_id) === normalizedItemId);
          const canonicalItemId = String(matchedComponent?.component_id || matchedProduct?.sku_id || lot.itemId || '').trim();
          const canonicalBatch = String(lot.qc_number || '').trim();
          const canonicalUnit = String(lot.unit || matchedComponent?.default_unit || 'unit').trim();
          const itemName = matchedComponent?.component_name || matchedProduct?.sku_name || canonicalItemId;
          const category = matchedComponent ? 'COMPONENT' as const : (matchedProduct ? 'PRODUCT' as const : 'COMPONENT' as const);

          if (!canonicalItemId || !canonicalBatch) {
              alert("Release blocked: lot is missing item ID or QC number.");
              return false;
          }

          const txPayload = {
              type: 'IN' as const,
              category,
              itemId: canonicalItemId,
              itemName,
              quantity: Number(lot.received_qty),
              unit: canonicalUnit,
              unitCost: Number(lot.unit_price),
              batchNumber: canonicalBatch,
              reason: 'QC Release',
              location: lot.location,
              sourceTab: 'Goods In',
              user: currentUser
          };
          await onTransaction(txPayload, { ...lot, qcStatus: 'QC passed', updatedBy: currentUser });
          return true;
      } catch (e) {
          console.error("Release failed", e);
          alert("Release failed: could not write to inventory ledger.");
          return false;
      }
  };

  const handleConfirmRelease = async () => {
      if (!releaseConfirmLot) return;
      setIsProcessingRelease(true);
      try {
          const didRelease = await releaseLotToInventory(releaseConfirmLot);
          if (!didRelease) return;
          setReleaseConfirmLot(null);
          setEditingLot(null);
      } finally { setIsProcessingRelease(false); }
  };

  const handleReleaseAll = async () => {
      if (isReadOnly || releasableQuarantineLots.length === 0 || isProcessingRelease || isProcessingBulkRelease) return;
      if (!confirm(`Are you sure you want to release all ${releasableQuarantineLots.length} QC passed items?`)) return;
      setIsProcessingBulkRelease(true);
      try {
          let successCount = 0;
          const failedQcNumbers: string[] = [];
          for (const lot of releasableQuarantineLots) {
              const didRelease = await releaseLotToInventory(lot);
              if (didRelease) {
                  successCount += 1;
              } else {
                  failedQcNumbers.push(String(lot.qc_number || '').trim() || '(unknown)');
              }
          }
          if (failedQcNumbers.length > 0) {
              alert(
                  `Release all completed with partial success.\n\nReleased: ${successCount}\nFailed: ${failedQcNumbers.length}\nQC: ${failedQcNumbers.join(', ')}`
              );
          }
      } finally {
          setIsProcessingBulkRelease(false);
      }
  };

  const applyRecentActivityFilters = () => {
      setRecentActivityAppliedFromDate(recentActivityDraftFromDate);
      setRecentActivityAppliedToDate(recentActivityDraftToDate);
      setRecentActivityAppliedSupplier(recentActivityDraftSupplier);
      setRecentActivityAppliedSearchQuery(recentActivityDraftSearchQuery.trim());
  };

  const resetRecentActivityFilters = () => {
      setRecentActivityDraftFromDate(defaultRecentActivityDateRange.from);
      setRecentActivityDraftToDate(defaultRecentActivityDateRange.to);
      setRecentActivityDraftSupplier('all');
      setRecentActivityDraftSearchQuery('');
      setRecentActivityAppliedFromDate(defaultRecentActivityDateRange.from);
      setRecentActivityAppliedToDate(defaultRecentActivityDateRange.to);
      setRecentActivityAppliedSupplier('all');
      setRecentActivityAppliedSearchQuery('');
      setRecentActivitySortState({ key: 'date', dir: 'desc' });
  };

  const downloadRecentActivityCsv = () => {
      if (sortedRecentQcActivity.length === 0) return;
      const headers = ['Date', 'Item', 'QC Number', 'Supplier', 'Qty', 'Unit Cost', 'QC', 'User'];
      const rows = sortedRecentQcActivity.map((lot) => {
          const itemName = componentLabelById[lot.itemId] || lot.itemId || '';
          const dateValue = String(lot.updatedAt || lot.createdAt || lot.deliveryDate || '');
          const qtyText = lot.received_qty === undefined || lot.received_qty === null || Number.isNaN(Number(lot.received_qty))
              ? '—'
              : `${Number(lot.received_qty)} ${lot.unit || ''}`.trim();
          const unitCostText = lot.unit_price === undefined || lot.unit_price === null || Number.isNaN(Number(lot.unit_price))
              ? '—'
              : Number(lot.unit_price).toFixed(2);
          return [
              getDateOnlyValue(dateValue),
              itemName,
              lot.qc_number || '',
              lot.supplier || '—',
              qtyText,
              unitCostText,
              lot.qcStatus || '—',
              lot.updatedBy || 'System',
          ];
      });
      const csv = [headers.join(','), ...rows.map((line) => line.map(escapeCsv).join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const datedRows = sortedRecentQcActivity
          .map((lot) => getDateOnlyValue(String(lot.updatedAt || lot.createdAt || lot.deliveryDate || '')))
          .filter(Boolean)
          .sort((aValue, bValue) => aValue.localeCompare(bValue));
      const rangeFrom = recentActivityAppliedFromDate || datedRows[0] || defaultRecentActivityDateRange.from;
      const rangeTo = recentActivityAppliedToDate || datedRows[datedRows.length - 1] || rangeFrom;
      const fromSegment = getDateOnlyValue(rangeFrom).replaceAll('-', '');
      const toSegment = getDateOnlyValue(rangeTo).replaceAll('-', '');
      a.download = `comp_in_from_${fromSegment}_to_${toSegment}.csv`;
      a.click();
      URL.revokeObjectURL(url);
  };

  // Determine item type for rendering appropriate QC sections
  const getItemType = (itemId: string) => {
      const item = inventory.find(i => i.component_id === itemId);
      return item ? item.type : null;
  };

  return (
    <div className="flex flex-col gap-8 animate-in fade-in">
        
        {/* Top Row: Intake & Quarantine - Enforce height to enable internal scrolling */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] 2xl:grid-cols-2 gap-6 lg:gap-8">
            
            {/* Left Box: Streamlined Intake Form */}
            <div className="bg-white p-4 sm:p-6 rounded-xl border border-slate-200 shadow-sm flex flex-col">
                <div className="flex justify-between items-center mb-6 border-b border-slate-100 pb-4 flex-shrink-0">
                    <h3 className="font-bold text-slate-800 flex items-center">
                        <Truck className="w-5 h-5 mr-2 text-indigo-600" /> Goods In Reception
                    </h3>
                </div>

                <div className="space-y-5">
                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Item Category</label>
                        <select
                            className="w-full border-slate-300 rounded-lg text-sm shadow-sm font-medium text-slate-700 py-2.5 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                            value={selectedCompInCategory}
                            onChange={e => {
                                const nextCategory = e.target.value as UiItemCategory | '';
                                setSelectedCompInCategory(nextCategory);
                                setCompIn(prev => ({ ...prev, itemId: '', unit: '' }));
                            }}
                            disabled={isReadOnly}
                        >
                        <option value="">-- Select Category --</option>
                        {UI_ITEM_CATEGORIES.map(category => (
                            <option key={category} value={category}>{category}</option>
                        ))}
                        </select>
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Item</label>
                        <select 
                            className="w-full border-slate-300 rounded-lg text-sm shadow-sm font-medium text-slate-700 py-2.5 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" 
                            value={compIn.itemId} 
                            onChange={e => {
                                const nextItemId = e.target.value;
                                const item = compInOptions.find(o => o.id === nextItemId);
                                const latestLot = latestLotByItemId.get(normalizeId(nextItemId));
                                const autoSupplier = String(latestLot?.supplier || '').trim();
                                const lotUnitPrice = Number(latestLot?.unit_price);
                                const autoPrice = Number.isFinite(lotUnitPrice) ? String(lotUnitPrice) : '';
                                setCompIn(prev => ({
                                    ...prev,
                                    itemId: nextItemId,
                                    unit: item?.unit || 'unit',
                                    supplier: autoSupplier,
                                    price: autoPrice,
                                }));
                            }}
                            disabled={!selectedCompInCategory || isReadOnly}
                        >
                        <option value="">{selectedCompInCategory ? '-- Select Component --' : 'Select category first'}</option>
                        {Object.entries(groupedCompInOptions).map(([group, opts]) => (
                            <optgroup key={group} label={group.toUpperCase()} className="text-indigo-600 font-bold">
                                {(opts as typeof compInOptions).map(o => (
                                    <option key={o.id} value={o.id} className="text-slate-700 font-medium">
                                        [{o.id}] {o.name}{o.note ? ` — ${o.note}` : ''}
                                    </option>
                                ))}
                            </optgroup>
                        ))}
                        </select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Destination</label>
                            <select className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2.5" value={compIn.location} onChange={e => setCompIn({...compIn, location: e.target.value as any})} disabled={isReadOnly}>
                            <option value="Northgate">Northgate</option>
                            <option value="Middlegate">Middlegate</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Unit</label>
                            <select className="w-full border-slate-300 rounded-lg text-sm shadow-sm font-bold text-indigo-600 py-2.5" value={compIn.unit} onChange={e => setCompIn({...compIn, unit: e.target.value})} disabled={isReadOnly}>
                                <option value="">-- Unit --</option>
                                {selectedCompInUnit && !SAFE_UNITS.includes(selectedCompInUnit) && (
                                    <option key={selectedCompInUnit} value={selectedCompInUnit}>{selectedCompInUnit}</option>
                                )}
                                {SAFE_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                            </select>
                        </div>
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Quantity</label>
                            <input type="number" step="0.0001" className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2.5 font-bold" placeholder="0.00" value={compIn.quantity} onChange={e => setCompIn({...compIn, quantity: e.target.value})} disabled={isReadOnly}/>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Unit Price (£)</label>
                            <input type="number" step="0.0001" className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2.5" placeholder="0.00" value={compIn.price} onChange={e => setCompIn({...compIn, price: e.target.value})} disabled={isReadOnly}/>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Supplier</label>
                            <input 
                                type="text" 
                                className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2.5"
                                placeholder="Supplier Name"
                                value={compIn.supplier} 
                                onChange={e => setCompIn({...compIn, supplier: e.target.value})}
                                list="supplier-options"
                                disabled={isReadOnly}
                            />
                            <datalist id="supplier-options">
                                {uniqueSuppliersList.map(s => <option key={s} value={s} />)}
                            </datalist>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Manufacturer</label>
                            <input 
                                type="text" 
                                className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2.5"
                                placeholder="If different"
                                value={compIn.manufacturer} 
                                onChange={e => setCompIn({...compIn, manufacturer: e.target.value})}
                                disabled={isReadOnly}
                            />
                        </div>
                    </div>

                    <div className="pt-4 border-t border-slate-100">
                        <button 
                            onClick={handleCompIn} 
                            disabled={isReceiving || isReadOnly}
                            className="w-full bg-orange-600 text-white py-3.5 rounded-lg font-bold shadow-md hover:bg-orange-700 transition flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {isReceiving ? (
                                <><Loader2 className="w-5 h-5 mr-2 animate-spin" /> Processing...</>
                            ) : (
                                <><Lock className="w-5 h-5 mr-2" /> Receive to Quarantine</>
                            )}
                        </button>
                        <p className="text-[10px] text-slate-400 mt-2 text-center">
                            Items are placed in "On Hold" status. Add QC details in the Quarantine Box.
                        </p>
                    </div>
                </div>
            </div>

            {/* Right Box: Quarantine List */}
            <div className="bg-white border border-orange-200 rounded-xl shadow-sm overflow-hidden flex flex-col">
                <div className="bg-orange-50 px-4 sm:px-6 py-4 border-b border-orange-200 flex justify-between items-center flex-shrink-0">
                    <h4 className="text-orange-900 font-bold text-sm uppercase tracking-wider flex items-center">
                        <Lock className="w-4 h-4 mr-2" /> QC Quarantine Box
                    </h4>
                    <span className="text-[10px] font-bold text-orange-600 bg-white px-2 py-0.5 rounded border border-orange-200 shadow-sm">
                        {quarantineLots.length} Items Pending
                    </span>
                </div>
                
                <div className="mobile-scroll-hint px-4 pt-3">Swipe sideways to manage QC details and actions.</div>
                <div className="mobile-table-region overflow-x-auto md:overflow-visible bg-white">
                    <table className="w-full min-w-[720px] md:min-w-full md:table-fixed text-sm text-left relative">
                        <colgroup>
                            <col className="md:w-[54%]" />
                            <col className="md:w-[20%]" />
                            <col className="md:w-[26%]" />
                        </colgroup>
                        <thead className="bg-white text-orange-400 font-bold uppercase text-[10px] tracking-wider border-b border-orange-100 sticky top-0 z-10 shadow-sm">
                            <tr>
                                <th className="px-4 sm:px-6 py-3 bg-orange-50/90 backdrop-blur-sm">Item Details</th>
                                <th className="px-4 sm:px-6 py-3 bg-orange-50/90 backdrop-blur-sm w-40">Status</th>
                                <th className="px-4 sm:px-6 py-3 bg-orange-50/90 backdrop-blur-sm text-right">Edit</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-orange-50 bg-orange-50/10">
                            {quarantineLots.map((lot, idx) => {
                                const itemName = componentLabelById[lot.itemId] || lot.itemId;
                                const statusLower = (lot.qcStatus || '').trim().toLowerCase();
                                const canRelease = statusLower === 'qc passed';
                                
                                let statusClass = 'bg-orange-100 text-orange-700 border-orange-200';
                                if (canRelease) statusClass = 'bg-green-100 text-green-700 border-green-200';
                                else if (statusLower === 'rejected') statusClass = 'bg-red-100 text-red-700 border-red-200';

                                return (
                                    <tr key={lot.qc_number || idx} className="hover:bg-orange-50/50 transition-colors group">
                                        <td className="px-4 sm:px-6 py-3 min-w-0">
                                            <div className="font-bold text-slate-700 break-words md:truncate" title={itemName}>{itemName}</div>
                                            <div className="text-[10px] text-slate-400 font-mono break-all">{lot.qc_number}</div>
                                            <div className="text-[10px] text-slate-500 mt-0.5 break-words">
                                                <span>{lot.supplier || 'Supplier not set'}</span>
                                                <span className="mx-1.5 text-slate-300">|</span>
                                                <span className="font-mono">
                                                    {Number.isFinite(Number(lot.received_qty)) ? Number(lot.received_qty).toLocaleString() : '—'} {lot.unit || ''}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-3 sm:px-6 py-3 w-40 md:w-auto">
                                            {isReadOnly ? (
                                                <span className={`inline-flex min-w-[9.5rem] lg:min-w-[8.25rem] xl:min-w-[7.5rem] md:w-full md:justify-center px-2 py-1 rounded-full text-[10px] font-bold uppercase whitespace-nowrap ${statusClass}`}>
                                                    {lot.qcStatus}
                                                </span>
                                            ) : (
                                                <select
                                                    className={`w-full min-w-[9.5rem] lg:min-w-[8.25rem] xl:min-w-[7.5rem] md:min-w-0 text-xs font-bold uppercase rounded-md border py-1 pl-2 pr-8 cursor-pointer focus:ring-2 focus:ring-indigo-500 outline-none whitespace-nowrap ${statusClass}`}
                                                    value={lot.qcStatus || 'On hold'}
                                                    onChange={(e) => {
                                                        if (onUpdateLot) {
                                                            onUpdateLot(lot.qc_number, { qcStatus: e.target.value }, "Quick Status Change", currentUser);
                                                        }
                                                    }}
                                                >
                                                    <option value="On hold">On hold</option>
                                                    <option value="QC passed">QC passed</option>
                                                    <option value="Rejected">Rejected</option>
                                                </select>
                                            )}
                                        </td>
                                        <td className="px-3 sm:px-6 py-3 text-right md:w-[8.25rem] xl:w-[7.75rem]">
                                            {!isReadOnly && (
                                                <div className="flex justify-end gap-1">
                                                    <button 
                                                        onClick={() => handleRequestDelete(lot)}
                                                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                                                        title="Delete Record"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                    <button 
                                                        onClick={() => handleOpenEdit(lot)} 
                                                        className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition"
                                                        title="Edit / QC Check"
                                                    >
                                                        <Edit className="w-4 h-4" />
                                                    </button>
                                                    <button 
                                                        onClick={() => handleRequestRelease(lot)}
                                                        className={`p-1.5 rounded transition ${
                                                            canRelease 
                                                            ? 'text-green-600 hover:bg-green-50' 
                                                            : 'text-slate-300 opacity-50 cursor-not-allowed'
                                                        }`}
                                                        title="Release to Inventory"
                                                    >
                                                        <CheckCircle className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                            {quarantineLots.length === 0 && (
                                <tr>
                                    <td colSpan={3} className="py-12 text-center text-slate-400 italic">
                                        <ShieldCheck className="w-8 h-8 mx-auto mb-2 opacity-20" />
                                        Box is empty. Receive items to start QC.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {!isReadOnly && (
                    <div className="px-6 py-3 border-t border-orange-200 bg-white flex justify-end">
                        <button
                            onClick={() => void handleReleaseAll()}
                            disabled={releasableQuarantineLots.length === 0 || isProcessingRelease || isProcessingBulkRelease}
                            className="px-4 py-2 text-sm font-bold text-white bg-green-600 hover:bg-green-700 rounded-lg shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
                        >
                            {isProcessingBulkRelease && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                            Release All
                        </button>
                    </div>
                )}
            </div>
        </div>

        {/* Bottom Row: Recent Activity */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden min-h-[18rem] md:h-[420px] flex flex-col">
            <div className="bg-slate-50 px-4 sm:px-6 py-4 border-b border-slate-200 flex-shrink-0">
                <h4 className="text-slate-600 font-bold text-xs uppercase tracking-wider flex items-center">
                    <History className="w-4 h-4 mr-2" /> Recent Activity
                </h4>
                <ActivityFilterBar
                    fromDate={recentActivityDraftFromDate}
                    toDate={recentActivityDraftToDate}
                    onChangeFrom={setRecentActivityDraftFromDate}
                    onChangeTo={setRecentActivityDraftToDate}
                    rightSideControls={(
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Supplier</label>
                                <select
                                    value={recentActivityDraftSupplier}
                                    onChange={(e) => setRecentActivityDraftSupplier(e.target.value)}
                                    className={`${filterFieldClass} appearance-none`}
                                >
                                    <option value="all">All</option>
                                    {recentActivitySupplierOptions.map((supplier) => (
                                        <option key={supplier} value={supplier}>{supplier}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Global Search</label>
                                <input
                                    type="text"
                                    value={recentActivityDraftSearchQuery}
                                    onChange={(e) => setRecentActivityDraftSearchQuery(e.target.value)}
                                    placeholder="Item, QC #, supplier, user, QC, notes..."
                                    className={filterFieldClass}
                                />
                            </div>
                        </div>
                    )}
                    onApply={applyRecentActivityFilters}
                    onReset={resetRecentActivityFilters}
                    onExport={downloadRecentActivityCsv}
                    exportDisabled={sortedRecentQcActivity.length === 0}
                />
            </div>
            <div className="mobile-table-region overflow-x-auto overflow-y-visible md:overflow-y-auto flex-1 min-h-0">
                <table className="w-full table-fixed text-sm text-left">
                    <thead className="sticky top-0 z-10 bg-white text-slate-500 font-bold uppercase text-[10px] tracking-widest border-b border-slate-200">
                        <tr>
                            <SortableHeader
                                className="w-[16%] px-4 py-3"
                                label="Date"
                                sortKey="date"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <SortableHeader
                                className="w-[29%] px-4 py-3"
                                label="Item"
                                sortKey="item"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <SortableHeader
                                className="w-[11%] px-4 py-3 text-right"
                                label="Qty"
                                sortKey="qty"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <SortableHeader
                                className="w-[12%] px-4 py-3 text-right"
                                label="Unit Cost"
                                sortKey="unitCost"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <SortableHeader
                                className="w-[12%] px-4 py-3"
                                label="QC"
                                sortKey="qc"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <SortableHeader
                                className="w-[12%] px-4 py-3"
                                label="User"
                                sortKey="user"
                                activeSortKey={recentActivitySortState.key}
                                sortDir={recentActivitySortState.dir}
                                onChange={(key, dir) => setRecentActivitySortState({ key: key as RecentActivitySortKey, dir })}
                            />
                            <th className="w-[8%] px-4 py-3 text-right">Action</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {sortedRecentQcActivity.map(lot => {
                            const displayName = componentLabelById[lot.itemId] || lot.itemId;
                            const supplier = lot.supplier || '—';
                            const quantity = lot.received_qty === undefined || lot.received_qty === null || Number.isNaN(Number(lot.received_qty))
                                ? '—'
                                : `${Number(lot.received_qty)} ${lot.unit || ''}`.trim();
                            const unitPrice = lot.unit_price === undefined || lot.unit_price === null || Number.isNaN(Number(lot.unit_price))
                                ? '—'
                                : Number(lot.unit_price).toFixed(2);
                            const statusLower = String(lot.qcStatus || '').trim().toLowerCase();
                            const qcTone = statusLower.includes('pass')
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                                : (statusLower.includes('reject') || statusLower.includes('fail'))
                                    ? 'bg-red-50 text-red-700 border-red-100'
                                    : 'bg-amber-50 text-amber-700 border-amber-100';
                            return (
                                <tr key={lot.qc_number} className="hover:bg-slate-50 transition-colors">
                                    <td className="px-4 py-3 align-top">
                                        <div className="text-slate-700 font-medium whitespace-nowrap">{new Date(lot.updatedAt || lot.createdAt || Date.now()).toLocaleDateString()}</div>
                                        <div className="text-xs text-slate-400 font-mono whitespace-nowrap">{new Date(lot.updatedAt || lot.createdAt || Date.now()).toLocaleTimeString()}</div>
                                    </td>
                                    <td className="px-4 py-3 align-top">
                                        <div className="font-medium text-slate-700 break-words leading-snug" title={displayName}>{displayName}</div>
                                        <div className="mt-1 text-[11px] text-slate-500 leading-snug break-words" title={`QC ${lot.qc_number}`}>
                                            <span className="font-mono text-slate-600">{lot.qc_number}</span>
                                        </div>
                                        <div className="text-[11px] text-slate-500 leading-snug break-words" title={supplier}>
                                            {supplier}
                                        </div>
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 align-top whitespace-nowrap">{quantity}</td>
                                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 align-top whitespace-nowrap">{unitPrice}</td>
                                    <td className="px-4 py-3 align-top">
                                        <span className={`inline-flex max-w-full text-[10px] font-black uppercase px-2 py-0.5 rounded border ${qcTone}`}>
                                            {lot.qcStatus || 'On hold'}
                                        </span>
                                    </td>
                                    <td className="px-4 py-3 text-xs text-slate-500 align-top break-words">
                                        {lot.updatedBy || 'System'}
                                    </td>
                                    <td className="px-4 py-3 text-right align-top">
                                        {!isReadOnly && (
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    onClick={() => handleOpenEdit(lot)}
                                                    className="p-1.5 bg-white border border-orange-200 text-orange-600 rounded-lg hover:bg-orange-600 hover:text-white transition shadow-sm"
                                                    title="Edit / QC Check"
                                                    aria-label={`Edit ${lot.qc_number}`}
                                                >
                                                    <Edit className="w-4 h-4" />
                                                </button>
                                                <button
                                                    onClick={() => handleRequestDelete(lot)}
                                                    className="p-1.5 bg-white border border-red-200 text-red-600 rounded-lg hover:bg-red-600 hover:text-white transition shadow-sm"
                                                    title="Delete Record"
                                                    aria-label={`Delete ${lot.qc_number}`}
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                        {sortedRecentQcActivity.length === 0 && (
                            <tr><td colSpan={7} className="py-8 text-center text-slate-400 italic">No recent activity matches your filters.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>

        {/* --- EDIT MODAL (The QC Workstation) --- */}
        {editingLot && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
                <div className="bg-white rounded-none sm:rounded-2xl shadow-2xl max-w-4xl w-full h-[100dvh] sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
                    {/* Modal Header */}
                    <div className="px-4 sm:px-8 py-5 sm:py-6 bg-slate-50 border-b border-slate-200 flex justify-between items-start flex-shrink-0">
                        <div>
                            <div className="flex items-center space-x-3 mb-1">
                                <h3 className="text-xl font-bold text-slate-800">QC & Lot Management</h3>
                                <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded text-[10px] font-bold uppercase tracking-wider">
                                    {editingLot.qc_number}
                                </span>
                            </div>
                            <p className="text-sm text-slate-500 font-medium">
                                {componentLabelById[editingLot.itemId] || editingLot.itemId}
                            </p>
                        </div>
                        <button onClick={() => setEditingLot(null)} className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-200 transition">
                            <X className="w-6 h-6" />
                        </button>
                    </div>

                    {/* Modal Body (Scrollable) */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-8 bg-white">
                        
                        {/* Section 1: Traceability & Origin (ALL ITEMS) */}
                        <div className="space-y-4">
                            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center border-b border-slate-100 pb-2">
                                <Calendar className="w-4 h-4 mr-2" /> Traceability & Origin
                            </h4>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Batch Number (Mfg)</label>
                                    <input className="w-full border-slate-300 rounded-lg text-sm py-2 font-mono" value={editForm.mfgBatch || ''} onChange={e => setEditForm({...editForm, mfgBatch: e.target.value})} placeholder="e.g. B-2023-XYZ" />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Manufacturer</label>
                                    <input className="w-full border-slate-300 rounded-lg text-sm py-2" value={editForm.manufacturer || ''} onChange={e => setEditForm({...editForm, manufacturer: e.target.value})} />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Supplier</label>
                                    <input className="w-full border-slate-300 rounded-lg text-sm py-2" value={editForm.supplier || ''} onChange={e => setEditForm({...editForm, supplier: e.target.value})} />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Delivery Date</label>
                                    <input type="date" className="w-full border-slate-300 rounded-lg text-sm py-2" value={editForm.deliveryDate || ''} onChange={e => setEditForm({...editForm, deliveryDate: e.target.value})} />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Mfg Date</label>
                                    <input type="date" className="w-full border-slate-300 rounded-lg text-sm py-2" value={editForm.mfgDate || ''} onChange={e => setEditForm({...editForm, mfgDate: e.target.value})} />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Expiry Date</label>
                                    <input type="date" className="w-full border-slate-300 rounded-lg text-sm py-2" value={editForm.expDate || ''} onChange={e => setEditForm({...editForm, expDate: e.target.value})} />
                                </div>
                            </div>
                        </div>

                        {/* CONDITIONAL SECTIONS BASED ON TYPE */}
                        {(() => {
                            const itemType = getItemType(editingLot.itemId);
                            return (
                                <>
                                    {/* Section 2: QC Parameters & Docs (INGREDIENT ONLY) */}
                                    {itemType === 'INGREDIENT' && (
                                        <div className="space-y-4">
                                            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center border-b border-slate-100 pb-2">
                                                <Beaker className="w-4 h-4 mr-2" /> QC Parameters & Docs
                                            </h4>
                                            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                                                <div className="space-y-4">
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase">Documents on File?</label>
                                                    <div className="flex flex-col gap-2">
                                                        {['TDS', 'SDS', 'CoA'].map(doc => (
                                                            <div key={doc} className="flex items-center justify-between bg-slate-50 p-2 rounded border border-slate-200">
                                                                <span className="text-xs font-bold text-slate-700">{doc}</span>
                                                                <select 
                                                                    className="text-xs border-slate-300 rounded py-1 px-2"
                                                                    value={(editForm as any)[`${doc.toLowerCase()}Stored`] || 'No'}
                                                                    onChange={e => setEditForm({...editForm, [`${doc.toLowerCase()}Stored`]: e.target.value})}
                                                                >
                                                                    <option value="Yes">Yes</option>
                                                                    <option value="No">No</option>
                                                                </select>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                                <div className="md:col-span-3 grid grid-cols-2 gap-4">
                                                    <div>
                                                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Appearance</label>
                                                        <input className="w-full border-slate-300 rounded-lg text-sm py-2" placeholder="Visual check..." value={editForm.appearance || ''} onChange={e => setEditForm({...editForm, appearance: e.target.value})} />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">pH</label>
                                                        <input className="w-full border-slate-300 rounded-lg text-sm py-2" placeholder="e.g. 7.0" value={editForm.ph || ''} onChange={e => setEditForm({...editForm, ph: e.target.value})} />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Moisture / LOD</label>
                                                        <input className="w-full border-slate-300 rounded-lg text-sm py-2" placeholder="e.g. < 1%" value={editForm.lodMoisture || ''} onChange={e => setEditForm({...editForm, lodMoisture: e.target.value})} />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Micro / CFU</label>
                                                        <input className="w-full border-slate-300 rounded-lg text-sm py-2" placeholder="e.g. < 100" value={editForm.cfu || ''} onChange={e => setEditForm({...editForm, cfu: e.target.value})} />
                                                    </div>
                                                    <div>
                                                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Titration</label>
                                                        <input className="w-full border-slate-300 rounded-lg text-sm py-2" placeholder="Result..." value={editForm.titration || ''} onChange={e => setEditForm({...editForm, titration: e.target.value})} />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Section 2.5: Packaging Checks (PRIMARY PACKAGING & LABEL ONLY) */}
                                    {(itemType === 'PRIMARY_PACKAGING' || itemType === 'LABEL') && (
                                        <div className="space-y-4">
                                            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center border-b border-slate-100 pb-2">
                                                <Box className="w-4 h-4 mr-2" /> Visual & Packaging Checks
                                            </h4>
                                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Material Check</label>
                                                    <select 
                                                        className="w-full border-slate-300 rounded-lg text-sm py-2"
                                                        value={editForm.checkMaterial || 'N/A'}
                                                        onChange={e => setEditForm({...editForm, checkMaterial: e.target.value as any})}
                                                    >
                                                        <option value="N/A">N/A</option>
                                                        <option value="Pass">Pass</option>
                                                        <option value="Fail">Fail</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Printing Check</label>
                                                    <select 
                                                        className="w-full border-slate-300 rounded-lg text-sm py-2"
                                                        value={editForm.checkPrinting || 'N/A'}
                                                        onChange={e => setEditForm({...editForm, checkPrinting: e.target.value as any})}
                                                    >
                                                        <option value="N/A">N/A</option>
                                                        <option value="Pass">Pass</option>
                                                        <option value="Fail">Fail</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Size Check</label>
                                                    <select 
                                                        className="w-full border-slate-300 rounded-lg text-sm py-2"
                                                        value={editForm.checkSize || 'N/A'}
                                                        onChange={e => setEditForm({...editForm, checkSize: e.target.value as any})}
                                                    >
                                                        <option value="N/A">N/A</option>
                                                        <option value="Pass">Pass</option>
                                                        <option value="Fail">Fail</option>
                                                    </select>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Section 2.6: General Item Verification (CONSUMABLE, DISPENSING, SECONDARY, PALLET) */}
                                    {['CONSUMABLE', 'DISPENSING', 'SECONDARY_PACKAGING', 'PALLET', 'PALLET_LOGISTICS'].includes(itemType || '') && (
                                        <div className="space-y-4">
                                            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center border-b border-slate-100 pb-2">
                                                <CheckSquare className="w-4 h-4 mr-2" /> Item Verification
                                            </h4>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Correct Item?</label>
                                                    <select 
                                                        className="w-full border-slate-300 rounded-lg text-sm py-2"
                                                        value={editForm.checkCorrectItem || 'N/A'}
                                                        onChange={e => setEditForm({...editForm, checkCorrectItem: e.target.value as any})}
                                                    >
                                                        <option value="N/A">N/A</option>
                                                        <option value="Pass">Pass</option>
                                                        <option value="Fail">Fail</option>
                                                    </select>
                                                </div>
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Correct Quantity?</label>
                                                    <select 
                                                        className="w-full border-slate-300 rounded-lg text-sm py-2"
                                                        value={editForm.checkCorrectQuantity || 'N/A'}
                                                        onChange={e => setEditForm({...editForm, checkCorrectQuantity: e.target.value as any})}
                                                    >
                                                        <option value="N/A">N/A</option>
                                                        <option value="Pass">Pass</option>
                                                        <option value="Fail">Fail</option>
                                                    </select>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </>
                            );
                        })()}

                        {/* Section 3: Status & Notes (ALL ITEMS) */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">QC Status</label>
                                <select 
                                    className="w-full border-slate-300 rounded-lg text-sm py-2 font-bold"
                                    value={editForm.qcStatus || 'On hold'}
                                    onChange={e => setEditForm({...editForm, qcStatus: e.target.value})}
                                >
                                    <option value="On hold">On Hold (Quarantine)</option>
                                    <option value="QC passed">QC Passed (Release Ready)</option>
                                    <option value="Rejected">Rejected</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Received Quantity</label>
                                <div className="flex items-center gap-2">
                                    <input type="number" className="w-full border-slate-300 rounded-lg text-sm py-2 font-bold" value={editForm.received_qty} onChange={e => setEditForm({...editForm, received_qty: Number(e.target.value)})} />
                                    <span className="text-xs font-bold text-slate-500">{editingLot.unit}</span>
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Unit Price (£)</label>
                                <input
                                    type="number"
                                    step="0.0001"
                                    className="w-full border-slate-300 rounded-lg text-sm py-2 font-bold"
                                    value={editForm.unit_price ?? ''}
                                    onChange={e => setEditForm({...editForm, unit_price: e.target.value === '' ? 0 : Number(e.target.value)})}
                                />
                            </div>
                            <div className="md:col-span-3">
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">QC Notes</label>
                                <textarea className="w-full border-slate-300 rounded-lg text-sm py-2 h-20 resize-none" placeholder="Observations, damage reports, etc..." value={editForm.qcNotes || ''} onChange={e => setEditForm({...editForm, qcNotes: e.target.value})} />
                            </div>
                            {editingLot.history && (
                                <div className="md:col-span-3">
                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Audit History</label>
                                    <div className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-[10px] font-mono text-slate-600 h-24 overflow-y-auto whitespace-pre-wrap">
                                        {editingLot.history}
                                    </div>
                                </div>
                            )}
                        </div>

                    </div>

                    {/* Modal Footer */}
                    <div className="px-4 sm:px-8 py-4 sm:py-5 bg-slate-50 border-t border-slate-200 flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center flex-shrink-0">
                        <div className="flex flex-col sm:flex-row gap-3">
                            <button onClick={() => handleRequestDelete(editingLot)} className="w-full sm:w-auto px-4 py-2.5 border border-red-200 text-red-600 rounded-lg font-bold text-xs uppercase hover:bg-red-50 transition flex items-center justify-center">
                                <Trash2 className="w-4 h-4 mr-2" /> Delete Record
                            </button>
                        </div>
                        <div className="flex flex-col-reverse sm:flex-row gap-3">
                            <button onClick={() => setEditingLot(null)} className="w-full sm:w-auto px-6 py-2.5 text-slate-500 font-bold hover:text-slate-700">Cancel</button>
                            <button onClick={handleSaveEdit} disabled={isSavingEdit} className="w-full sm:w-auto px-8 py-2.5 bg-indigo-600 text-white rounded-lg font-bold shadow-md hover:bg-indigo-700 transition flex items-center justify-center">
                                {isSavingEdit ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                                Update Changes
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        )}

        {/* Confirmation Modals (Delete / Release) */}
        {deleteConfirmLot && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 border border-slate-200">
                    <div className="flex items-center text-red-600 mb-4">
                        <AlertTriangle className="w-6 h-6 mr-3" />
                        <h3 className="text-lg font-bold text-slate-800">Delete Lot?</h3>
                    </div>
                    <p className="text-sm text-slate-600 mb-6">Permanently remove <span className="font-mono font-bold bg-slate-100 px-1 rounded">{deleteConfirmLot.qc_number}</span>? This cannot be undone.</p>
                    <div className="flex justify-end gap-3">
                        <button onClick={() => setDeleteConfirmLot(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition">Cancel</button>
                        <button onClick={handleConfirmDelete} disabled={isProcessingDelete} className="px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-sm transition flex items-center">
                            {isProcessingDelete && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Delete
                        </button>
                    </div>
                </div>
            </div>
        )}

        {releaseConfirmLot && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 border border-slate-200">
                    <div className="flex items-center text-green-600 mb-4">
                        <CheckCircle className="w-6 h-6 mr-3" />
                        <h3 className="text-lg font-bold text-slate-800">Release Stock?</h3>
                    </div>
                    <p className="text-sm text-slate-600 mb-6">
                        Add <strong>{releaseConfirmLot.received_qty} {releaseConfirmLot.unit}</strong> of <span className="font-mono font-bold bg-slate-100 px-1 rounded">{releaseConfirmLot.qc_number}</span> to active inventory?
                    </p>
                    <div className="flex justify-end gap-3">
                        <button onClick={() => setReleaseConfirmLot(null)} className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition">Cancel</button>
                        <button onClick={handleConfirmRelease} disabled={isProcessingRelease} className="px-4 py-2 text-sm font-bold text-white bg-green-600 hover:bg-green-700 rounded-lg shadow-sm transition flex items-center">
                            {isProcessingRelease && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Confirm
                        </button>
                    </div>
                </div>
            </div>
        )}
    </div>
  );
};
