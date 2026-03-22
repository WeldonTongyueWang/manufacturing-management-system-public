/**
 * HARD BOUNDARY: RAW COMPONENT CHANGE REQUEST
 * 
 * AUTHORITY: Primary UI for Raw Component Master Data.
 * RULES:
 * 1. Only raw-component master data may be created or edited.
 * 2. No finished product, inventory movement, or batch logic may be changed.
 * 3. Schema changes must be backward compatible.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { Component, ComponentType, CategoryMaster, Product, BOMItem } from '../../types';
import { Trash2, Plus, Search, ShieldAlert, Info, X, Edit3, User, CheckCircle, Zap, Lock, BookOpen, ChevronUp, ChevronDown, AlertTriangle, Loader2, Copy } from 'lucide-react';
import { generateComponentId, validateCore, extractCoreFromComponentId, buildComponentIdWithCore } from '../../utils/componentIdRules';
import { getTypeConfig, formatCategoryDisplay, RAW_COMPONENT_REGISTRY, NAMING_RULES, CONSUMABLE_DEFINITIONS, DISPENSING_CORE_MAP, PALLET_LOGISTICS_CORE_MAP } from '../../masterdata/rawComponentRegistry';
import { FAMILY_DEFINITIONS } from '../../constants';

interface Props {
  currentUser: string;
  inventory: Component[];
  categories: CategoryMaster[];
  bom: BOMItem[]; // Needed for delete checks
  products: Product[]; // Needed for delete checks (parent names)
  onPersistItem?: (item: Component, originalId?: string) => Promise<{success: boolean, error?: string}>;
  onDeleteItem?: (id: string) => Promise<void> | void;
  onAddCategory?: (cat: Partial<CategoryMaster>) => void;
  isReadOnly?: boolean;
}

const ITEM_TYPE_ORDER: ComponentType[] = [
  'INGREDIENT', 
  'PRIMARY_PACKAGING', 
  'SECONDARY_PACKAGING', 
  'CONSUMABLE', 
  'DISPENSING', 
  'LABEL', 
  'PALLET_LOGISTICS'
];

const VERSION_OPTIONS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];
const DISPENSING_DISPLAY_NAMES = ['Bottles', 'Bottle head', 'Scoops', 'Funnels'];
const PALLET_LOGISTICS_DISPLAY_NAMES = ['Pallet', 'Pallet Pad'];

const cleanName = (name: string | undefined) => {
  if (!name) return "";
  return String(name).trim();
};

const toVersionString = (versionNumber: number): string => {
  if (!Number.isFinite(versionNumber) || versionNumber < 1) return '01';
  return versionNumber.toString().padStart(2, '0');
};

const parseVersionNumber = (value: string | number | undefined | null): number => {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  const parsed = parseInt(digits || '0', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const stripLeadingCode = (val: string | number | undefined | null): string => {
  if (val === undefined || val === null || val === "") return "";
  let str = String(val).trim();
  str = str.replace(/^\s*\d{1,2}\s*[-–]\s*/, '');
  str = str.replace(/^\s*\d+\s+/, '');
  return str.trim();
};

export const RawComponentsView: React.FC<Props> = ({ 
  currentUser, inventory, categories, bom, products,
  onPersistItem, onDeleteItem, onAddCategory, isReadOnly
}) => {
  const [activeItemType, setActiveItemType] = useState<ComponentType>('INGREDIENT');
  const [itemSearch, setItemSearch] = useState('');
  const [itemSortField, setItemSortField] = useState<'name' | 'id'>('name');
  const [itemSortDir, setItemSortDir] = useState<'asc' | 'desc'>('asc');

  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [isNamingRulesOpen, setIsNamingRulesOpen] = useState(false);
  const [newCategoryLabel, setNewCategoryLabel] = useState('');
  const [itemActionError, setItemActionError] = useState<string | null>(null);
  
  const [editingId, setEditingId] = useState<string | null>(null);
  const [duplicateSourceId, setDuplicateSourceId] = useState<string | null>(null);
  const [isEditingCore, setIsEditingCore] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [deleteModal, setDeleteModal] = useState<{ 
    isOpen: boolean, 
    id: string | null, 
    name: string,
    isBlocked: boolean,
    parents: string[]
  }>({ 
    isOpen: false, 
    id: null, 
    name: '',
    isBlocked: false,
    parents: []
  });

  // Merge categories
  const mergedCategoryOptions = useMemo(() => {
    const staticConfig = getTypeConfig(activeItemType);
    const staticOptions = staticConfig?.categoryOptions || [];
    const dynamicOptions = categories
      .filter(c => c.type === activeItemType)
      .map(c => ({ code: c.category_code, label: c.category_label }));
    
    const seen = new Set(staticOptions.map(o => o.code));
    const uniqueDynamic = dynamicOptions.filter(o => !seen.has(o.code));

    return [...staticOptions, ...uniqueDynamic];
  }, [activeItemType, categories]);

  const typeConfig = useMemo(() => {
      const config = getTypeConfig(activeItemType);
      if (!config) return undefined;
      return { ...config, categoryOptions: mergedCategoryOptions };
  }, [activeItemType, mergedCategoryOptions]);

  const [newItem, setNewItem] = useState({ 
    component_id: '', 
    id_core: '',
    component_name: '', 
    subcategory: '', 
    default_unit: 'kg',
    type: 'INGREDIENT' as ComponentType, 
    category: '01', 
    version: '01', 
    notes: '',
    createdAt: ''
  });

  const coreValidation = useMemo(() => {
    if (!isEditingCore || !newItem.id_core) return { ok: true };
    return validateCore(newItem.id_core);
  }, [isEditingCore, newItem.id_core]);

  const idConflict = useMemo(() => {
    if (!newItem.component_id) return null;
    const match = inventory.find(i => 
      i.component_id === newItem.component_id && i.component_id !== editingId
    );
    return match ? match : null;
  }, [newItem.component_id, inventory, editingId]);

  const exactNameMatch = useMemo(() => {
    if (!newItem.component_name) return null;
    const currentInput = cleanName(newItem.component_name).toLowerCase();
    return inventory.find(i => 
      i.type === activeItemType && 
      (!editingId || i.component_id !== editingId) &&
      cleanName(i.component_name).toLowerCase() === currentInput
    );
  }, [newItem.component_name, inventory, activeItemType, editingId]);

  const similarNames = useMemo(() => {
    const currentInput = cleanName(newItem.component_name).toLowerCase();
    if (!currentInput || currentInput.length < 3) return [];
    
    return inventory.filter(item => {
      if (editingId && item.component_id === editingId) return false;
      // Exclude exact match from similar list
      if (exactNameMatch && item.component_id === exactNameMatch.component_id) return false;

      const itemName = (item.component_name || "").toLowerCase();
      return itemName.includes(currentInput) || currentInput.includes(itemName);
    });
  }, [newItem.component_name, inventory, editingId, exactNameMatch]);

  // Suggestion Effect
  useEffect(() => {
    const cleanedName = cleanName(newItem.component_name);

    if (editingId && !isEditingCore && newItem.id_core) {
      try {
        const suggested = buildComponentIdWithCore({
          type: activeItemType,
          name: cleanedName,
          categoryCode: newItem.category,
          subcategory: newItem.subcategory,
          version: newItem.version,
          id_core: newItem.id_core
        });
        
        if (newItem.component_id !== suggested) {
          setNewItem(prev => ({ ...prev, component_id: suggested }));
        }
      } catch (e) { }
      return;
    }

    if (!editingId && !isEditingCore && (!cleanedName || cleanedName.length < 2)) {
      if (newItem.component_id !== '') setNewItem(prev => ({ ...prev, component_id: '' }));
      return;
    }

    try {
      let suggested = "";
      if (isEditingCore && newItem.id_core) {
        suggested = buildComponentIdWithCore({
          type: activeItemType,
          name: cleanedName,
          categoryCode: newItem.category,
          subcategory: newItem.subcategory,
          version: newItem.version,
          id_core: newItem.id_core
        });
      } else {
        suggested = generateComponentId({
          type: activeItemType,
          name: cleanedName,
          categoryCode: newItem.category,
          subcategory: newItem.subcategory,
          version: newItem.version,
          id_core: newItem.id_core 
        }, inventory);
      }
      
      if (newItem.component_id !== suggested) {
        setNewItem(prev => ({ ...prev, component_id: suggested }));
      }
    } catch (e) { }
  }, [newItem.component_name, activeItemType, newItem.category, newItem.subcategory, newItem.version, newItem.id_core, inventory, isEditingCore, editingId]);

  // Reset form on type change
  useEffect(() => {
    if (typeConfig && !editingId) {
      setNewItem(prev => ({
        ...prev,
        type: activeItemType,
        subcategory: (activeItemType === 'DISPENSING' || activeItemType === 'LABEL' || activeItemType === 'PALLET_LOGISTICS') ? '' : (typeConfig.subcategoryOptions[0] || 'unit'),
        default_unit: typeConfig.defaultUnitOptions[0] || 'pcs',
        category: typeConfig.categoryOptions[0]?.code || '01',
        component_id: '',
        id_core: '',
        component_name: '',
        createdAt: ''
      }));
      setIsEditingCore(false);
      setItemActionError(null);
    }
  }, [activeItemType, typeConfig, editingId]);

  const resolveCategoryLabel = (type: ComponentType, categoryValue: string | number | undefined): string => {
    if (categoryValue === undefined || categoryValue === null || categoryValue === "") return "";
    const cvStr = String(categoryValue).trim();
    const config = RAW_COMPONENT_REGISTRY[type];
    if (!config) return stripLeadingCode(cvStr);

    const staticOpt = config.categoryOptions.find(o => 
        o.code === cvStr || 
        parseInt(o.code, 10).toString() === cvStr
    );
    if (staticOpt) return staticOpt.label;
    
    const dynamicOpt = categories.find(c => c.type === type && (c.category_code === cvStr || parseInt(c.category_code, 10).toString() === cvStr));
    if (dynamicOpt) return dynamicOpt.category_label;
    
    return stripLeadingCode(cvStr);
  };

  const formatComponentListLabel = (item: Component): string => {
    const name = item.component_name || "";
    const categoryValue = item.category;
    const subcategory = item.subcategory || "";

    switch(item.type) {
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

  const processedInventory = useMemo(() => {
    let result = inventory.filter(i => i.type === activeItemType);
    if (itemSearch) { 
      const q = itemSearch.toLowerCase(); 
      result = result.filter(i => 
        (i.component_name || "").toLowerCase().includes(q) || 
        (i.component_id || "").toLowerCase().includes(q)
      ); 
    }
    
    result.sort((a, b) => {
      const valA = itemSortField === 'name' ? (a.component_name || "") : (a.component_id || "");
      const valB = itemSortField === 'name' ? (b.component_name || "") : (b.component_id || "");
      const cmp = valA.localeCompare(valB);
      return itemSortDir === 'asc' ? cmp : -cmp;
    });

    return result;
  }, [inventory, activeItemType, itemSearch, itemSortField, itemSortDir]);

  const toggleItemSort = (field: 'name' | 'id') => {
    if (itemSortField === field) {
      setItemSortDir(itemSortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setItemSortField(field);
      setItemSortDir('asc');
    }
  };

  const handleEditItem = (item: Component) => {
    if (isReadOnly) return;
    const core = item.id_core || extractCoreFromComponentId(item.component_id, item.type) || '';
    setEditingId(item.component_id);
    setDuplicateSourceId(null);
    setActiveItemType(item.type);
    setIsEditingCore(false);
    setItemActionError(null);
    setNewItem({
      component_id: item.component_id,
      id_core: core,
      component_name: item.component_name,
      type: item.type,
      category: item.category || '01',
      subcategory: item.subcategory,
      default_unit: item.default_unit || 'kg',
      version: item.version || '01',
      notes: item.notes || '',
      createdAt: item.createdAt || ''
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDuplicateSourceId(null);
    setIsEditingCore(false);
    setItemActionError(null);
    setNewItem({ 
      component_id: '', 
      id_core: '',
      component_name: '', 
      subcategory: (activeItemType === 'DISPENSING' || activeItemType === 'LABEL' || activeItemType === 'PALLET_LOGISTICS') ? '' : (typeConfig?.subcategoryOptions[0] || 'unit'), 
      default_unit: typeConfig?.defaultUnitOptions[0] || 'kg',
      type: activeItemType, 
      category: typeConfig?.categoryOptions[0]?.code || '01', 
      version: '01', 
      notes: '',
      createdAt: ''
    });
  };

  const handleDuplicateItem = (item: Component) => {
    if (isReadOnly) return;
    const core = item.id_core || extractCoreFromComponentId(item.component_id, item.type) || '';

    const relatedItems = inventory.filter(existing => {
      if (existing.type !== item.type) return false;
      const existingCore = existing.id_core || extractCoreFromComponentId(existing.component_id, existing.type) || '';
      return existingCore && core ? existingCore === core : existing.component_id === item.component_id;
    });

    const maxExistingVersion = relatedItems.reduce((maxVersion, existing) => {
      const existingVersion = parseVersionNumber(existing.version);
      return Math.max(maxVersion, existingVersion);
    }, parseVersionNumber(item.version));

    const nextVersion = toVersionString(maxExistingVersion + 1);
    const nextId = core
      ? buildComponentIdWithCore({
          type: item.type,
          name: cleanName(item.component_name),
          categoryCode: item.category || '01',
          subcategory: item.subcategory || '',
          version: nextVersion,
          id_core: core
        })
      : generateComponentId({
          type: item.type,
          name: cleanName(item.component_name),
          categoryCode: item.category || '01',
          subcategory: item.subcategory || '',
          version: nextVersion
        }, inventory);

    setActiveItemType(item.type);
    setEditingId(item.component_id);
    setDuplicateSourceId(item.component_id);
    setIsEditingCore(false);
    setItemActionError(null);
    setNewItem({
      component_id: nextId,
      id_core: core,
      component_name: item.component_name || '',
      type: item.type,
      category: item.category || '01',
      subcategory: item.subcategory || '',
      default_unit: item.default_unit || 'kg',
      version: nextVersion,
      notes: item.notes || '',
      createdAt: ''
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveItem = async () => {
    if (isReadOnly) return;
    if (!coreValidation.ok || idConflict || ((activeItemType === 'LABEL' || activeItemType === 'PALLET_LOGISTICS') && (!newItem.component_name || !newItem.subcategory))) return;

    const cleanedName = cleanName(newItem.component_name);
    if (!cleanedName) {
      alert("Display Name is required.");
      return;
    }

    if (!newItem.component_id) {
      alert("Component ID is required.");
      return;
    }

    const core = newItem.id_core || extractCoreFromComponentId(newItem.component_id, activeItemType) || '';
    const timestamp = new Date().toISOString();
    const isDuplicateMode = Boolean(duplicateSourceId);
    const itemToSave: Component = { 
      component_id: newItem.component_id, 
      id_core: core,
      component_name: cleanedName, 
      type: activeItemType, 
      subcategory: newItem.subcategory, 
      default_unit: newItem.default_unit,
      category: newItem.category, 
      version: newItem.version, 
      notes: newItem.notes, 
      updatedBy: currentUser,
      updatedAt: timestamp,
      createdAt: editingId && !isDuplicateMode ? newItem.createdAt : timestamp
    };

    if (onPersistItem) {
      setIsSaving(true);
      try {
        const result = await onPersistItem(itemToSave, editingId && !isDuplicateMode ? editingId : undefined);
        if (result.success) {
          cancelEdit();
        } else {
          setItemActionError(result.error || "Failed to save component.");
        }
      } catch (e: any) {
        setItemActionError(e.message || "An unexpected error occurred.");
      } finally {
        setIsSaving(false);
      }
    }
  };

  const handleCreateCategory = () => {
      if (isReadOnly) return;
      if (!newCategoryLabel.trim() || !onAddCategory) return;
      const label = newCategoryLabel.trim();
      const isDuplicate = mergedCategoryOptions.some(o => o.label.toLowerCase() === label.toLowerCase());
      if (isDuplicate) {
          alert("A category with this label already exists for this component type.");
          return;
      }
      const dynamicCodes = categories.filter(c => c.type === activeItemType).map(c => parseInt(c.category_code, 10)).filter(n => !isNaN(n) && n >= 90);
      let nextCodeInt = 90;
      if (dynamicCodes.length > 0) nextCodeInt = Math.max(...dynamicCodes) + 1;
      const nextCode = nextCodeInt.toString().padStart(2, '0');
      onAddCategory({ type: activeItemType, category_code: nextCode, category_label: label, updatedBy: currentUser });
      setNewCategoryLabel('');
      setIsAddingCategory(false);
  };

  const initiateDelete = (id: string, name: string) => {
    if (isReadOnly) return;
    const references = bom.filter(b => b.component_id === id);
    const isBlocked = references.length > 0;
    
    const parentIds = Array.from(new Set(references.map(b => b.sku_id)));
    const parentDisplayNames = parentIds.map(pid => {
      const prod = products.find(p => p.sku_id === pid);
      return prod ? `${prod.sku_name} (${pid})` : pid;
    });

    setDeleteModal({
      isOpen: true,
      id,
      name,
      isBlocked,
      parents: parentDisplayNames
    });
  };

  const performDelete = async () => {
    if (!deleteModal.id || deleteModal.isBlocked || isReadOnly) return;
    if (onDeleteItem) {
      setIsDeleting(true);
      try {
        await onDeleteItem(deleteModal.id);
        setDeleteModal({ isOpen: false, id: null, name: '', isBlocked: false, parents: [] });
      } catch (e) {
        console.error("Delete failed", e);
        alert("Failed to delete item. Please check connection.");
      } finally {
        setIsDeleting(false);
      }
    } else {
      setDeleteModal({ isOpen: false, id: null, name: '', isBlocked: false, parents: [] });
    }
  };

  const isSaveDisabled = isReadOnly || !newItem.component_id || !newItem.component_name || !coreValidation.ok || !!idConflict || ((activeItemType === 'LABEL' || activeItemType === 'PALLET_LOGISTICS') && !newItem.subcategory);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-in fade-in h-full min-h-0 items-stretch">
        {/* Delete Modal */}
        {deleteModal.isOpen && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="bg-white rounded-xl shadow-2xl max-md w-full p-8 border border-slate-200">
                    {deleteModal.isBlocked ? (
                        <>
                            <div className="flex items-center text-amber-600 mb-6">
                                <ShieldAlert className="w-8 h-8 mr-3" />
                                <h2 className="text-xl font-bold">Deletion Blocked</h2>
                            </div>
                            <p className="text-slate-600 mb-4 leading-relaxed">
                                Cannot delete <strong>{deleteModal.name}</strong> because it is currently referenced in active product recipes (BOMs).
                            </p>
                            <div className="bg-amber-50 rounded-lg p-4 border border-amber-100 mb-8">
                                <div className="flex items-center text-amber-800 text-xs font-bold uppercase mb-2">
                                    <Info className="w-3 h-3 mr-1" /> Used by {deleteModal.parents.length} products
                                </div>
                                <ul className="text-sm text-amber-900 space-y-1">
                                    {deleteModal.parents.slice(0, 3).map((p, idx) => (
                                        <li key={idx} className="flex items-center">
                                            <span className="w-1.5 h-1.5 bg-amber-400 rounded-full mr-2"></span>
                                            {p}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                            <div className="flex justify-end pt-4 border-t border-slate-100">
                                <button onClick={() => setDeleteModal({ ...deleteModal, isOpen: false })} className="w-full px-5 py-2.5 bg-slate-900 text-white rounded-md font-bold hover:bg-slate-800 transition">Understood</button>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="flex items-center mb-6 text-red-600">
                                <AlertTriangle className="w-8 h-8 mr-3" />
                                <h2 className="text-xl font-bold">Destroy Record?</h2>
                            </div>
                            <p className="text-slate-600 mb-8 leading-relaxed">
                                Permanently delete {deleteModal.name}? This action is irreversible.
                            </p>
                            <div className="flex justify-end space-x-3 pt-4 border-t border-slate-100">
                                <button 
                                    onClick={() => setDeleteModal({ ...deleteModal, isOpen: false })} 
                                    disabled={isDeleting}
                                    className="px-5 py-2.5 bg-slate-100 text-slate-600 rounded-md font-bold hover:bg-slate-200 transition disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button 
                                    onClick={performDelete} 
                                    disabled={isDeleting}
                                    className="px-5 py-2.5 bg-red-600 text-white rounded-md font-bold shadow-md hover:bg-red-700 transition disabled:opacity-50 flex items-center"
                                >
                                    {isDeleting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Deleting...</> : 'Delete Permanently'}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        )}

        {/* Naming Rules Modal */}
        {isNamingRulesOpen && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full p-6 border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
                    <div className="flex justify-between items-center mb-4 pb-4 border-b border-slate-100">
                        <h3 className="font-bold text-slate-800 flex items-center uppercase tracking-tighter">
                            <BookOpen className="w-5 h-5 mr-2 text-indigo-600" /> System Naming Standards
                        </h3>
                        <button onClick={() => setIsNamingRulesOpen(false)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600" /></button>
                    </div>
                    <div className="overflow-y-auto space-y-6 pr-2 scrollbar-thin scrollbar-thumb-slate-200">
                        <div className="bg-amber-50 border border-amber-200 p-3 rounded-md text-xs text-amber-800 leading-relaxed">
                            All component IDs are generated using a strict 5-segment structure to ensure traceability across the facility.
                        </div>
                        {ITEM_TYPE_ORDER.map(type => {
                            const rule = NAMING_RULES[type];
                            const config = RAW_COMPONENT_REGISTRY[type];
                            if (!rule || !config) return null;
                            return (
                                <div key={type} className="space-y-2 group">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-black text-indigo-600 uppercase tracking-widest bg-indigo-50 px-2 py-0.5 rounded">{type.replace('_', ' ')}</span>
                                    <span className="font-mono text-[9px] text-slate-400 uppercase">Static Prefix: {rule.prefix}</span>
                                </div>
                                <div className="bg-slate-50 p-3 rounded border border-slate-100 font-mono text-[11px] text-slate-500 overflow-x-auto whitespace-nowrap">
                                    {rule.structure}
                                </div>
                                <div className="grid grid-cols-2 gap-6">
                                    <div>
                                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">Category Mappings</div>
                                    <div className="space-y-1">
                                        {config.categoryOptions.map(opt => (
                                        <div key={opt.code} className="text-[10px] text-slate-500 border-l-2 border-slate-100 pl-2">
                                            <span className="font-bold text-slate-700">{opt.code}</span>: {opt.label}
                                        </div>
                                        ))}
                                    </div>
                                    </div>
                                    <div>
                                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">ID Sample</div>
                                    <div className="text-[11px] font-mono text-indigo-600 font-bold bg-indigo-50/30 p-2 rounded border border-indigo-100/50">
                                        {rule.prefix}-001{rule.abbrStrategy === 'FROM_KEYWORD_MAP' ? 'GEN' : 'ABC'}-01-KG-01
                                    </div>
                                    <p className="text-[9px] text-slate-400 mt-2 italic">Strategy: {rule.abbrStrategy.replace(/_/g, ' ')}</p>
                                    </div>
                                </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
                        <button onClick={() => setIsNamingRulesOpen(false)} className="px-5 py-2 bg-slate-900 text-white rounded-md text-xs font-bold hover:bg-slate-800 transition">Understood</button>
                    </div>
                </div>
            </div>
        )}

        {/* Add Category Modal */}
        {isAddingCategory && (
            <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
                <div className="bg-white rounded-xl shadow-2xl max-sm w-full p-6 border border-slate-200">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="font-bold text-slate-800">New Category for {activeItemType}</h3>
                        <button onClick={() => setIsAddingCategory(false)}><X className="w-5 h-5 text-slate-400 hover:text-slate-600" /></button>
                    </div>
                    <div className="space-y-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 mb-1 uppercase">Category Label</label>
                            <input type="text" className="w-full border-slate-300 rounded-md text-sm shadow-sm" placeholder="e.g. Special Film" value={newCategoryLabel} onChange={e => setNewCategoryLabel(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleCreateCategory()} autoFocus />
                        </div>
                        <button onClick={handleCreateCategory} className="w-full py-2.5 bg-indigo-600 text-white rounded-md font-bold hover:bg-indigo-700 transition">Add Category</button>
                    </div>
                </div>
            </div>
        )}

        {/* Editor Column */}
        <div className="space-y-6 flex flex-col">
            <div className="bg-slate-50 p-6 rounded-lg border border-slate-200 flex-1">
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-bold text-slate-800 flex items-center uppercase tracking-tighter">
                        {editingId ? <Edit3 className="w-4 h-4 mr-2 text-indigo-600" /> : <Plus className="w-4 h-4 mr-2 text-indigo-600" />}
                        {editingId ? 'Edit Component' : 'New Component'}
                    </h3>
                    {editingId && (
                        <button onClick={cancelEdit} className="text-[10px] font-black text-red-600 uppercase hover:underline">Cancel Edit</button>
                    )}
                </div>
                
                <div className="space-y-4">
                    {itemActionError && (
                        <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start text-xs text-red-700 animate-in slide-in-from-top-1">
                            <ShieldAlert className="w-4 h-4 mr-2 flex-shrink-0" />
                            <span>{itemActionError}</span>
                        </div>
                    )}

                    <div>
                        <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Component Type</label>
                        <select 
                            className="w-full border-slate-300 rounded-md text-sm shadow-sm disabled:bg-slate-100" 
                            value={activeItemType} 
                            disabled={!!editingId || isReadOnly}
                            onChange={e => {
                                const type = e.target.value as ComponentType;
                                setActiveItemType(type);
                            }}
                        >
                            {ITEM_TYPE_ORDER.map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
                        </select>
                    </div>

                    <div>
                        <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Display Name *</label>
                        {activeItemType === 'PRIMARY_PACKAGING' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => setNewItem({...newItem, component_name: e.target.value})}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Product Family --</option>
                                {FAMILY_DEFINITIONS.map(f => (
                                <option key={f.code} value={f.name}>{f.name}</option>
                                ))}
                            </select>
                        ) : activeItemType === 'SECONDARY_PACKAGING' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => setNewItem({...newItem, component_name: e.target.value})}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Secondary Type --</option>
                                <option value="Box">Box</option>
                                <option value="Envelope Mailer">Envelope Mailer</option>
                            </select>
                        ) : activeItemType === 'CONSUMABLE' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => {
                                const val = e.target.value;
                                const match = CONSUMABLE_DEFINITIONS.find(c => c.name === val.toUpperCase());
                                setNewItem({
                                    ...newItem, 
                                    component_name: val, 
                                    id_core: match ? `${match.code}${match.abbr}` : newItem.id_core
                                });
                                }}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Consumable Type --</option>
                                {CONSUMABLE_DEFINITIONS.map(c => (
                                <option key={c.code} value={c.name}>{c.name}</option>
                                ))}
                            </select>
                        ) : activeItemType === 'DISPENSING' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => {
                                const val = e.target.value;
                                const mappedCore = DISPENSING_CORE_MAP[val] || '';
                                setNewItem({
                                    ...newItem,
                                    component_name: val,
                                    id_core: mappedCore
                                });
                                }}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Dispensing Type --</option>
                                {DISPENSING_DISPLAY_NAMES.map(name => (
                                <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                        ) : activeItemType === 'LABEL' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => setNewItem({...newItem, component_name: e.target.value})}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Product Family --</option>
                                {FAMILY_DEFINITIONS.map(f => (
                                <option key={f.code} value={f.name}>{f.name}</option>
                                ))}
                            </select>
                        ) : activeItemType === 'PALLET_LOGISTICS' ? (
                            <select
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                                value={newItem.component_name}
                                onChange={e => {
                                const val = e.target.value;
                                const mappedCore = PALLET_LOGISTICS_CORE_MAP[val] || '';
                                setNewItem({
                                    ...newItem,
                                    component_name: val,
                                    id_core: mappedCore
                                });
                                }}
                                disabled={isReadOnly}
                            >
                                <option value="">-- Select Pallet Type --</option>
                                {PALLET_LOGISTICS_DISPLAY_NAMES.map(name => (
                                <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                        ) : (
                            <input 
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" 
                                placeholder="e.g. Bacteria" 
                                value={newItem.component_name} 
                                onChange={e => setNewItem({...newItem, component_name: e.target.value})}
                                disabled={isReadOnly}
                            />
                        )}
                        
                        {exactNameMatch && !isSaving && (
                          <div className="mt-2 p-2 bg-amber-50 border border-amber-200 rounded-md">
                            <div className="flex items-center text-[9px] font-black text-amber-700 uppercase mb-1">
                              <AlertTriangle className="w-3 h-3 mr-1" /> Duplicate Name
                            </div>
                            <div className="text-[9px] text-amber-800">
                              Exact match found: <span className="font-mono">{exactNameMatch.component_id}</span>
                            </div>
                          </div>
                        )}

                        {similarNames.length > 0 && !isSaving && (
                            <div className="mt-2 p-2 bg-amber-50 border border-amber-200 rounded-md">
                                <div className="flex items-center text-[9px] font-black text-amber-700 uppercase mb-1">
                                <AlertTriangle className="w-3 h-3 mr-1" /> Similar Names Found
                                </div>
                                <div className="text-[9px] text-amber-800 space-y-1">
                                {similarNames.map(match => (
                                    <div key={match.component_id} className="flex justify-between">
                                    <span>{match.component_name}</span>
                                    <span className="font-mono opacity-60">{match.component_id}</span>
                                    </div>
                                ))}
                                </div>
                                <div className="mt-1 text-[8px] text-amber-600 italic">You can still proceed if using a different version.</div>
                            </div>
                        )}
                    </div>

                    <div>
                        <div className="flex justify-between items-end mb-1">
                            <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">Category</label>
                            {!editingId && !isReadOnly && (
                                <button onClick={() => setIsAddingCategory(true)} className="text-[9px] font-bold text-indigo-600 hover:text-indigo-800 transition flex items-center"><Plus className="w-2 h-2 mr-0.5" /> Add Category</button>
                            )}
                        </div>
                        <select 
                            className="w-full border-slate-300 rounded-md text-sm shadow-sm" 
                            value={newItem.category} 
                            onChange={e => setNewItem({...newItem, category: e.target.value})}
                            disabled={isReadOnly}
                        >
                            {typeConfig?.categoryOptions.map(opt => (
                                <option key={opt.code} value={opt.code}>{formatCategoryDisplay(opt)}</option>
                            ))}
                        </select>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">{typeConfig?.subcategoryLabel || 'Subcategory'}</label>
                            {['SECONDARY_PACKAGING', 'CONSUMABLE', 'DISPENSING', 'LABEL', 'PALLET_LOGISTICS'].includes(activeItemType) ? (
                                <input 
                                type="text"
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500" 
                                placeholder={activeItemType === 'CONSUMABLE' ? 'e.g. 500m' : (['DISPENSING', 'LABEL', 'PALLET_LOGISTICS'].includes(activeItemType) ? 'e.g. 500ml' : 'e.g. 15x10x5cm')}
                                value={newItem.subcategory} 
                                onChange={e => setNewItem({...newItem, subcategory: e.target.value})}
                                disabled={isReadOnly}
                                />
                            ) : (
                                <select 
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm" 
                                value={newItem.subcategory} 
                                onChange={e => setNewItem({...newItem, subcategory: e.target.value})}
                                disabled={isReadOnly}
                                >
                                {typeConfig?.subcategoryOptions.map(opt => (
                                    <option key={opt} value={opt}>{opt}</option>
                                ))}
                                </select>
                            )}
                        </div>
                        <div>
                            <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Default Unit</label>
                            <select 
                                className="w-full border-slate-300 rounded-md text-sm shadow-sm" 
                                value={newItem.default_unit} 
                                onChange={e => setNewItem({...newItem, default_unit: e.target.value})}
                                disabled={isReadOnly}
                            >
                                {typeConfig?.defaultUnitOptions.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div>
                        <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Version</label>
                        <select 
                            className="w-full border-slate-300 rounded-md text-sm shadow-sm" 
                            value={newItem.version} 
                            onChange={e => setNewItem({...newItem, version: toVersionString(parseVersionNumber(e.target.value) || 1)})}
                            disabled={isReadOnly}
                        >
                            {Array.from(new Set([...VERSION_OPTIONS, newItem.version]))
                              .sort((a, b) => parseVersionNumber(a) - parseVersionNumber(b))
                              .map(v => <option key={v} value={v}>{v}</option>)}
                        </select>
                    </div>

                    <div>
                        <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Notes (Optional)</label>
                        <textarea 
                            className="w-full border-slate-300 rounded-md text-sm shadow-sm h-16 resize-none" 
                            placeholder="Storage or QC instructions..." 
                            value={newItem.notes} 
                            onChange={e => setNewItem({...newItem, notes: e.target.value})}
                            disabled={isReadOnly}
                        />
                    </div>

                    <div className="space-y-1">
                        <div className="flex justify-between items-center">
                            <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">Component ID</label>
                            <div className="flex items-center space-x-2">
                                <button 
                                    onClick={() => {
                                    if (!isEditingCore && !newItem.id_core) {
                                        const currentCore = extractCoreFromComponentId(newItem.component_id, activeItemType);
                                        if (currentCore) setNewItem(prev => ({ ...prev, id_core: currentCore }));
                                    }
                                    setIsEditingCore(!isEditingCore);
                                    }}
                                    disabled={isReadOnly}
                                    className={`text-[9px] font-bold text-indigo-600 uppercase hover:underline ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                    {isEditingCore ? 'Lock core' : 'Edit core'}
                                </button>
                                {editingId ? (
                                    <span className="flex items-center text-[9px] font-bold text-slate-400 uppercase tracking-wider"><Lock className="w-2.5 h-2.5 mr-1" /> Read Only</span>
                                ) : (
                                    <span className="flex items-center text-[9px] font-bold text-indigo-500 uppercase tracking-wider animate-pulse"><Zap className="w-2.5 h-2.5 mr-1" /> Auto-Suggesting</span>
                                )}
                            </div>
                        </div>

                        {isEditingCore && !isReadOnly && (
                            <div className="mb-2 p-2 bg-indigo-50 border border-indigo-100 rounded flex flex-col gap-1 animate-in slide-in-from-top-1">
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] font-bold text-indigo-400 uppercase whitespace-nowrap">Core segment:</span>
                                    <input 
                                        className={`flex-1 border rounded text-xs font-mono py-1 px-2 uppercase shadow-inner ${!coreValidation.ok ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'}`}
                                        placeholder="e.g. 001BAG"
                                        value={newItem.id_core}
                                        onChange={e => {
                                        const val = e.target.value.toUpperCase();
                                        if (val.length <= 12) {
                                            setNewItem({...newItem, id_core: val});
                                        }
                                        }}
                                    />
                                </div>
                                {!coreValidation.ok && (
                                    <div className="flex items-center text-[9px] font-bold text-red-600 uppercase px-1">
                                    <AlertTriangle className="w-2.5 h-2.5 mr-1" /> {coreValidation.reason}
                                    </div>
                                )}
                            </div>
                        )}

                        <input 
                            className={`w-full border-slate-300 rounded-md text-sm shadow-sm font-mono ${editingId || isReadOnly ? 'bg-slate-100 text-slate-500' : 'bg-indigo-50/30 border-indigo-100'}`}
                            placeholder="IGD-..." 
                            value={newItem.component_id} 
                            readOnly={true}
                        />
                        {idConflict && !isSaving && (
                            <div className="mt-1 flex items-center text-[9px] font-black text-red-600 bg-red-50 p-1.5 rounded border border-red-100 animate-pulse">
                                <ShieldAlert className="w-3 h-3 mr-1" /> ID Conflict: {newItem.component_id} already exists as "{idConflict.component_name}".
                            </div>
                        )}
                        <p className="text-[9px] text-slate-400 mt-1 italic">Segments other than core are driven by dropdown selections.</p>
                    </div>

                    <button 
                        onClick={handleSaveItem} 
                        disabled={isSaveDisabled || isSaving}
                        className="w-full py-3 bg-indigo-600 text-white rounded-md text-sm font-bold shadow-md hover:bg-indigo-700 transition disabled:opacity-50 flex items-center justify-center"
                    >
                        {isSaving ? (
                            <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Processing...</>
                        ) : (
                            editingId ? 'Save Changes' : 'Create Component'
                        )}
                    </button>
                </div>
            </div>
        </div>

        {/* List Column */}
        <div className="lg:col-span-2 space-y-4 flex flex-col min-h-0">
            <div className="flex flex-col space-y-4 mb-2">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                    <h3 className="font-bold text-slate-800">Master Component Registry</h3>
                    <button 
                        onClick={() => setIsNamingRulesOpen(true)}
                        className="flex items-center text-[10px] font-bold text-slate-400 hover:text-indigo-600 transition uppercase tracking-widest"
                    >
                        <Info className="w-3 h-3 mr-1" /> View Standards
                    </button>
                </div>
                <div className="relative w-full sm:w-auto">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input type="text" className="pl-9 pr-4 py-2 border-slate-200 rounded-full text-xs w-full sm:w-48 shadow-sm focus:border-indigo-500 outline-none" placeholder="Filter list..." value={itemSearch} onChange={e => setItemSearch(e.target.value)} />
                </div>
            </div>
            <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-4">
                {ITEM_TYPE_ORDER.map(type => (
                <button
                    key={type}
                    onClick={() => setActiveItemType(type)}
                    className={`px-3 py-1.5 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                    activeItemType === type 
                        ? 'bg-indigo-600 text-white shadow-sm' 
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                >
                    {type.replace('_', ' ')}
                </button>
                ))}
            </div>
            </div>

            <div className="border border-slate-200 rounded-lg shadow-sm min-h-[20rem] md:h-[560px] overflow-hidden">
            <div className="mobile-scroll-hint px-4 pt-3">Swipe sideways to see the full registry table.</div>
            <div className="mobile-table-region h-full overflow-x-auto overflow-y-visible md:overflow-y-auto">
            <table className="w-full min-w-[760px] text-sm text-left">
                <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500 font-bold uppercase text-[10px] tracking-widest border-b border-slate-200">
                    <tr>
                    <th 
                        className="px-4 py-3 cursor-pointer hover:bg-slate-100 transition-colors select-none"
                        onClick={() => toggleItemSort('name')}
                    >
                        <div className="flex items-center">
                        Item Details
                        {itemSortField === 'name' && (itemSortDir === 'asc' ? <ChevronUp className="w-3 h-3 ml-1" /> : <ChevronDown className="w-3 h-3 ml-1" />)}
                        </div>
                    </th>
                    <th 
                        className="px-4 py-3 cursor-pointer hover:bg-slate-100 transition-colors select-none"
                        onClick={() => toggleItemSort('id')}
                    >
                        <div className="flex items-center">
                        ID
                        {itemSortField === 'id' && (itemSortDir === 'asc' ? <ChevronUp className="w-3 h-3 ml-1" /> : <ChevronDown className="w-3 h-3 ml-1" />)}
                        </div>
                    </th>
                    <th className="px-4 py-3">Default Unit</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                    {processedInventory.map(item => (
                    <tr key={item.component_id} className="hover:bg-slate-50/50 transition-colors group">
                        <td className="px-4 py-3">
                        <div className="font-semibold text-slate-700">{formatComponentListLabel(item)}</div>
                        <div className="text-[10px] text-slate-400 font-mono flex items-center">
                            CAT {item.category} • {item.subcategory} • v{item.version}
                            {item.updatedBy && (
                            <span className="ml-2 px-1.5 py-0.5 bg-slate-100 rounded text-slate-500 flex items-center">
                                <User className="w-2 h-2 mr-1" /> {item.updatedBy}
                            </span>
                            )}
                        </div>
                        {item.notes && (
                            <div className="text-[10px] text-slate-500 mt-1 italic border-l-2 border-slate-100 pl-2 max-w-xs truncate" title={item.notes}>
                            {item.notes}
                            </div>
                        )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-400">{item.component_id}</td>
                        <td className="px-4 py-3 text-xs font-bold text-slate-600">{item.default_unit}</td>
                        <td className="px-4 py-3 text-right space-x-1">
                        {!isReadOnly && (
                            <>
                                <button onClick={() => handleEditItem(item)} title="Edit Record" className="p-2 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 rounded-full transition"><Edit3 className="w-4 h-4" /></button>
                                <button onClick={() => handleDuplicateItem(item)} title="Duplicate as New Version" className="p-2 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 rounded-full transition"><Copy className="w-4 h-4" /></button>
                                <button onClick={() => initiateDelete(item.component_id, item.component_name)} title="Delete Record" className="p-2 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded-full transition"><Trash2 className="w-4 h-4" /></button>
                            </>
                        )}
                        </td>
                    </tr>
                    ))}
                    {processedInventory.length === 0 && (
                    <tr><td colSpan={4} className="py-20 text-center text-slate-400 italic">No components found for this selection.</td></tr>
                    )}
                </tbody>
            </table>
            </div>
            </div>
        </div>
    </div>
  );
};
