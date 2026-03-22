
import React, { useState, useMemo, useEffect } from 'react';
import { 
    Product, Component, BOMItem, IngredientBatch, BatchRecord, 
    BatchStageEvent, BatchCostPosting, InventoryTransaction, 
    Operator, BatchStatus, BPRItem, BatchCostCategory, RawComponentLot
} from '../types';
import { allocateIngredients } from '../services/logic';
import { deriveBatchStatus, calculateBatchUnitCost, getBatchStockLevel } from '../services/batchBusinessLogic';
import { getTemplateForSku } from '../services/qcRegistry';
import { FAMILY_DEFINITIONS } from '../constants';
import { 
    Plus, Factory, CheckCircle, AlertTriangle, Play, 
    ClipboardList, Package, MapPin, Save, FileText,
    ArrowRight, History, X, User, Beaker, Truck, 
    Thermometer, ShieldCheck, DollarSign, Archive,
    Info, RotateCcw, AlertCircle, Lock
} from 'lucide-react';
import { getBomLinesForSkuVariant, getDefaultBomVariantIdForSku, listBomVariantsForSku } from '../services/bomVariants';

interface Props {
    products: Product[];
    inventory: Component[];
    bom: BOMItem[];
    ingredientBatches: IngredientBatch[];
    batchRecords: BatchRecord[];
    events: BatchStageEvent[];
    costs: BatchCostPosting[];
    bprSnapshots: any[];
    transactions: InventoryTransaction[];
    rawComponentLots: RawComponentLot[];
    operators: Operator[];
    onUpdateBatch: (batch: BatchRecord) => void;
    onCreateBatch: (batch: Partial<BatchRecord>) => void;
    onReleaseBatch: (batch: BatchRecord) => void;
    onBatchEvent: (event: Omit<BatchStageEvent, 'id' | 'createdAt' | 'updatedAt'>) => void;
    onInventoryTx: (tx: Omit<InventoryTransaction, 'id' | 'date' | 'itemName' | 'unit'> & { unit?: string }) => void;
    onSaveSnapshot: (snapshot: any) => void;
    currentUser: string;
    isReadOnly?: boolean;
}

export const BatchProductionRecordView: React.FC<Props> = ({
    products, inventory, bom, ingredientBatches, batchRecords,
    events, costs, transactions, rawComponentLots, onUpdateBatch,
    onCreateBatch, onReleaseBatch, onBatchEvent, onInventoryTx,
    currentUser, isReadOnly
}) => {
    const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const [costModalOpen, setCostModalOpen] = useState(false);
    const [newCost, setNewCost] = useState<{category: BatchCostCategory, amount: number, description: string}>({
        category: 'LABOUR', amount: 0, description: ''
    });
    
    // New Batch State
    const [newBatch, setNewBatch] = useState({
        skuId: '',
        bomVariantId: '',
        quantity: 250,
        location: 'Northgate' as any,
        zz: ''
    });

    const [calculatedForSku, setCalculatedForSku] = useState("");

    // Material Prep Interactive State
    const [prepSelections, setPrepSelections] = useState<Record<string, string>>({}); // lineKey -> qc_number

    // Derived values for the currently selected product in modal
    const selectedProductInModal = useMemo(() => 
        products.find(p => p.sku_id === newBatch.skuId), 
    [newBatch.skuId, products]);
    const variantOptionsInModal = useMemo(
        () => (newBatch.skuId ? listBomVariantsForSku(bom, newBatch.skuId) : []),
        [bom, newBatch.skuId]
    );

    const batchIdParts = useMemo(() => {
        const now = new Date();
        const xx = now.getDate().toString().padStart(2, '0');
        const mm = (now.getMonth() + 1).toString().padStart(2, '0');
        const famDef = FAMILY_DEFINITIONS.find(f => f.name === selectedProductInModal?.family);
        const yy = famDef ? famDef.code.slice(-2) : "00";
        return { xx, mm, yy };
    }, [selectedProductInModal]);

    // Construct Batch ID for Collision Check
    const constructedBatchId = useMemo(() => {
        if (!newBatch.skuId || !newBatch.zz) return "";
        return `${batchIdParts.xx} ${batchIdParts.yy}${newBatch.zz.padStart(2, '0')} ${batchIdParts.mm}`;
    }, [newBatch.skuId, newBatch.zz, batchIdParts]);

    const isBatchIdCollision = useMemo(() => 
        batchRecords.some(b => b.id === constructedBatchId), 
    [constructedBatchId, batchRecords]);

    // Auto-initialize zz when SKU changes
    useEffect(() => {
        if (!isCreateModalOpen) {
            setCalculatedForSku("");
            setNewBatch(prev => ({ ...prev, zz: '' }));
            return;
        }

        if (newBatch.skuId && newBatch.skuId !== calculatedForSku) {
            const prefix = `${batchIdParts.xx} ${batchIdParts.yy}`;
            const suffix = ` ${batchIdParts.mm}`;
            const matches = batchRecords.filter(b => b.id.startsWith(prefix) && b.id.endsWith(suffix));
            
            let initialZz = "";
            if (matches.length > 0) {
                const counters = matches.map(b => {
                    const mid = b.id.split(' ')[1];
                    return (mid && mid.length >= 4) ? parseInt(mid.substring(2), 10) : 0;
                });
                initialZz = (Math.max(...counters) + 1).toString().padStart(2, '0');
            } else {
                const starting = prompt(`Enter starting counter (zz) for pattern "${prefix}zz${suffix}":`, "01");
                initialZz = (starting || "01").padStart(2, '0');
            }
            
            setNewBatch(prev => ({ ...prev, zz: initialZz }));
            setCalculatedForSku(newBatch.skuId);
        }
    }, [newBatch.skuId, isCreateModalOpen, batchRecords, batchIdParts, calculatedForSku]);

    useEffect(() => {
        if (!newBatch.skuId) return;
        const defaultVariantId = getDefaultBomVariantIdForSku(bom, newBatch.skuId);
        if (newBatch.bomVariantId !== defaultVariantId) {
            setNewBatch(prev => ({ ...prev, bomVariantId: defaultVariantId }));
        }
    }, [bom, newBatch.bomVariantId, newBatch.skuId]);

    const activeBatch = useMemo(() => 
        batchRecords.find(b => b.id === activeBatchId), 
    [batchRecords, activeBatchId]);

    const batchStatus = useMemo(() => 
        activeBatch ? deriveBatchStatus(activeBatch, events, transactions) : null,
    [activeBatch, events, transactions]);

    const isIssueCommitted = useMemo(() => 
        activeBatch && events.some(e => e.batch_id === activeBatch.id && e.stage_code === 'ISSUE_COMMITTED'),
    [activeBatch, events]);

    const batchUnitCost = useMemo(() => 
        activeBatch ? calculateBatchUnitCost(activeBatch, transactions, costs, rawComponentLots, inventory) : 0,
    [activeBatch, transactions, costs, rawComponentLots, inventory]);

    const filteredBatches = useMemo(() => 
        batchRecords.filter(b => b.status !== 'Released' && b.status !== 'Archived'),
    [batchRecords]);

    const historyBatches = useMemo(() => 
        batchRecords.filter(b => b.status === 'Released' || b.status === 'Archived'),
    [batchRecords]);

    const handleCreateBatch = () => {
        if (isReadOnly) return;
        if (!newBatch.skuId || !constructedBatchId || newBatch.quantity <= 0 || isBatchIdCollision) return;
        const selectedVariantName = variantOptionsInModal.find(v => v.bomVariantId === newBatch.bomVariantId)?.bomVariantName;
        const record: Partial<BatchRecord> = {
            id: constructedBatchId,
            productSku: newBatch.skuId,
            productName: selectedProductInModal?.sku_name || 'Unknown',
            bomVariantId: newBatch.bomVariantId || getDefaultBomVariantIdForSku(bom, newBatch.skuId),
            bomVariantName: selectedVariantName,
            plannedQuantity: newBatch.quantity,
            status: 'preparation',
            location: newBatch.location,
            actualYield: 0,
            unitProductionCost: 0
        };
        onCreateBatch(record);
        setIsCreateModalOpen(false);
        setActiveBatchId(constructedBatchId); // Automatically navigate to the newly created batch workspace
    };

    const handleConfirmIssue = () => {
        if (!activeBatch || isReadOnly) return;
        const recipeLines = getBomLinesForSkuVariant(bom, activeBatch.productSku, activeBatch.bomVariantId);
        
        // Final Validation
        for (const line of recipeLines) {
            const selectedQc = prepSelections[line.component_id];
            if (!selectedQc) {
                alert(`Please select a lot for ${line.component_id}`);
                return;
            }
            const lot = ingredientBatches.find(l => l.qc_number === selectedQc);
            const required = line.qty_per_kg * activeBatch.plannedQuantity;
            if (!lot || lot.qty_remaining < required) {
                alert(`Insufficient stock in selected lot for ${line.component_id}`);
                return;
            }
        }

        // Post Transactions
        recipeLines.forEach(line => {
            const required = line.qty_per_kg * activeBatch.plannedQuantity;
            const selectedQc = prepSelections[line.component_id];
            onInventoryTx({
                type: 'OUT',
                category: 'COMPONENT',
                itemId: line.component_id,
                quantity: required,
                batchNumber: selectedQc,
                location: activeBatch.location,
                reason: `BPR_ISSUE: Batch ${activeBatch.id}`,
                user: currentUser
            });
        });

        onBatchEvent({
            batch_id: activeBatch.id,
            stage_code: 'ISSUE_COMMITTED',
            status_after: 'preparation',
            operator_name: currentUser,
            timestamp: new Date().toISOString(),
            notes: 'Manual material issue committed to ledger'
        });
    };

    const handleCancelIssue = () => {
        if (!activeBatch || !isIssueCommitted || isReadOnly) return;
        if (!confirm("Reverse material issue and cancel this batch?")) return;

        // Write Compensating Transactions
        const recipeLines = getBomLinesForSkuVariant(bom, activeBatch.productSku, activeBatch.bomVariantId);
        recipeLines.forEach(line => {
            const required = line.qty_per_kg * activeBatch.plannedQuantity;
            const selectedQc = prepSelections[line.component_id];
            if (selectedQc) {
                onInventoryTx({
                    type: 'IN',
                    category: 'COMPONENT',
                    itemId: line.component_id,
                    quantity: required,
                    batchNumber: selectedQc,
                    location: activeBatch.location,
                    reason: `BPR_REVERSAL: Batch ${activeBatch.id}`,
                    user: currentUser
                });
            }
        });

        onBatchEvent({
            batch_id: activeBatch.id,
            stage_code: 'ISSUE_REVERSED',
            status_after: 'Archived',
            operator_name: currentUser,
            timestamp: new Date().toISOString(),
            notes: 'Material issue reversed and batch canceled'
        });
        onUpdateBatch({ ...activeBatch, status: 'Archived' });
        setActiveBatchId(null);
    };

    const handleAdvanceStatus = (nextStatus: BatchStatus, stageCode: string, notes: string) => {
        if (!activeBatch || isReadOnly) return;
        onBatchEvent({
            batch_id: activeBatch.id,
            stage_code: stageCode,
            status_after: nextStatus,
            operator_name: currentUser,
            timestamp: new Date().toISOString(),
            notes
        });
        onUpdateBatch({ ...activeBatch, status: nextStatus });
    };

    const handlePostCost = async () => {
        if (!activeBatch || newCost.amount <= 0 || isReadOnly) return;
        alert(`Posting £${newCost.amount} to ${activeBatch.id}`);
        setCostModalOpen(false);
        setNewCost({category: 'LABOUR', amount: 0, description: ''});
    };

    const handleFinalRelease = () => {
        if (!activeBatch || isReadOnly) return;
        const yieldQty = prompt("Enter Actual Yield (kg):", activeBatch.plannedQuantity.toString());
        if (yieldQty === null) return;

        const finalBatch = { 
            ...activeBatch, 
            status: 'Released' as const, 
            actualYield: Number(yieldQty),
            unitProductionCost: batchUnitCost 
        };
        onReleaseBatch(finalBatch);
        setActiveBatchId(null);
    };

    const renderStageControls = () => {
        if (!activeBatch) return null;

        switch (batchStatus) {
            case 'preparation':
                const recipeLines = getBomLinesForSkuVariant(bom, activeBatch.productSku, activeBatch.bomVariantId);
                return (
                    <div className="space-y-6">
                        <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl flex items-start text-indigo-800 text-sm">
                            <Info className="w-5 h-5 mr-3 text-indigo-500 mt-0.5" />
                            <div>
                                <h5 className="font-black uppercase tracking-tight text-xs mb-1">Step 1: Material Preparation</h5>
                                <p className="opacity-80">Select lot numbers for each required ingredient. Stock will be issued upon confirmation.</p>
                            </div>
                        </div>

                        <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                            <table className="w-full text-left text-xs">
                                <thead className="bg-slate-50 font-black text-slate-500 uppercase tracking-widest border-b border-slate-200">
                                    <tr>
                                        <th className="px-6 py-4">Required Material</th>
                                        <th className="px-6 py-4 text-right">Qty</th>
                                        <th className="px-6 py-4">Lot Selection</th>
                                        <th className="px-6 py-4">Availability</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {recipeLines.map(line => {
                                        const required = line.qty_per_kg * activeBatch.plannedQuantity;
                                        const selectedQc = prepSelections[line.component_id];
                                        const lot = ingredientBatches.find(l => l.qc_number === selectedQc);
                                        const isInsufficient = lot && lot.qty_remaining < required;

                                        return (
                                            <tr key={line.component_id} className="hover:bg-slate-50/50">
                                                <td className="px-6 py-4 font-bold text-slate-700">
                                                    {inventory.find(i => i.component_id === line.component_id)?.component_name || line.component_id}
                                                </td>
                                                <td className="px-6 py-4 text-right font-mono text-indigo-600 font-bold">
                                                    {required.toFixed(3)} {line.unit}
                                                </td>
                                                <td className="px-6 py-4">
                                                    <select 
                                                        disabled={isIssueCommitted || isReadOnly}
                                                        className="w-full border-slate-300 rounded-md text-xs py-1.5 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-400"
                                                        value={selectedQc || ""}
                                                        onChange={e => setPrepSelections({...prepSelections, [line.component_id]: e.target.value})}
                                                    >
                                                        <option value="">-- Choose Lot --</option>
                                                        {ingredientBatches
                                                            .filter(l => l.component_id === line.component_id && l.location === activeBatch.location && l.qty_remaining > 0)
                                                            .map(l => (
                                                                <option key={l.qc_number} value={l.qc_number}>
                                                                    {l.qc_number} ({l.qty_remaining.toFixed(2)} left)
                                                                </option>
                                                            ))}
                                                    </select>
                                                </td>
                                                <td className="px-6 py-4">
                                                    {isInsufficient ? (
                                                        <span className="text-red-600 flex items-center font-bold uppercase text-[9px]"><AlertCircle className="w-3 h-3 mr-1" /> Shortage</span>
                                                    ) : selectedQc ? (
                                                        <span className="text-green-600 flex items-center font-bold uppercase text-[9px]"><CheckCircle className="w-3 h-3 mr-1" /> Ready</span>
                                                    ) : (
                                                        <span className="text-slate-300 font-bold uppercase text-[9px]">Select Lot</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {!isIssueCommitted ? (
                            <div className="flex justify-end">
                                <button 
                                    onClick={handleConfirmIssue}
                                    disabled={isReadOnly}
                                    className={`px-8 py-3 bg-indigo-600 text-white rounded-xl font-black uppercase tracking-widest shadow-xl hover:bg-indigo-700 transition transform hover:-translate-y-0.5 flex items-center ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                    <ShieldCheck className="w-5 h-5 mr-2" /> Confirm Material Issue
                                </button>
                            </div>
                        ) : (
                            <div className="flex justify-between items-center bg-green-50 p-6 rounded-xl border border-green-100 animate-in zoom-in-95">
                                <div className="flex items-center text-green-700">
                                    <CheckCircle className="w-6 h-6 mr-3" />
                                    <div>
                                        <div className="font-black uppercase tracking-tight text-xs">Materials Deducted</div>
                                        <div className="text-xs opacity-80 font-medium">Traceability records added to ledger. Proceed or Cancel?</div>
                                    </div>
                                </div>
                                <div className="flex space-x-3">
                                    <button 
                                        onClick={handleCancelIssue}
                                        disabled={isReadOnly}
                                        className={`px-4 py-2 border border-red-200 text-red-600 rounded-lg font-bold uppercase text-[10px] tracking-widest hover:bg-red-50 transition ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        <RotateCcw className="w-3.5 h-3.5 inline mr-1" /> Cancel & Put Back
                                    </button>
                                    <button 
                                        onClick={() => handleAdvanceStatus('blending', 'PRODUCTION_START', 'Material issue finalized, starting blending')}
                                        disabled={isReadOnly}
                                        className={`px-6 py-2 bg-green-600 text-white rounded-lg font-black uppercase text-[10px] tracking-widest hover:bg-green-700 shadow-md transition ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        Release to Blending
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                );
            case 'blending':
                return (
                    <div className="space-y-6">
                        <div className="flex items-center space-x-4">
                            <div className="w-12 h-12 bg-indigo-100 rounded-full flex items-center justify-center animate-pulse">
                                <Factory className="w-6 h-6 text-indigo-600" />
                            </div>
                            <h4 className="font-bold text-slate-800">Blending in Progress</h4>
                        </div>
                        <div className="flex justify-end">
                            <button 
                                onClick={() => handleAdvanceStatus('QC_in_progress', 'BLENDING_COMPLETE', 'Blending finished, moved to QC')}
                                disabled={isReadOnly}
                                className={`px-8 py-3 bg-indigo-600 text-white rounded-lg font-black uppercase tracking-widest shadow-lg hover:bg-indigo-700 transition flex items-center ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <Beaker className="w-5 h-5 mr-2" /> Complete Blending
                            </button>
                        </div>
                    </div>
                );
            case 'QC_in_progress':
                const qcTemplate = getTemplateForSku(activeBatch.productSku);
                return (
                    <div className="space-y-6">
                        <div className="bg-slate-50 p-6 rounded-xl border border-slate-200">
                            <h4 className="font-black text-[10px] text-slate-400 uppercase tracking-widest mb-4 flex items-center">
                                <Thermometer className="w-4 h-4 mr-1" /> Quality Inspection: {qcTemplate.name}
                            </h4>
                            <div className="space-y-4">
                                {qcTemplate.parameters.map(p => (
                                    <div key={p.id} className="flex justify-between items-center border-b border-slate-100 pb-2">
                                        <span className="text-sm font-bold text-slate-700">{p.label} <span className="text-xs text-slate-400 font-normal">(Target: {p.target})</span></span>
                                        <input type="text" disabled={isReadOnly} className="border-slate-300 rounded text-sm px-2 py-1 w-32 disabled:bg-slate-100" placeholder="Actual" />
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="flex justify-end space-x-4">
                             <button 
                                onClick={() => handleAdvanceStatus('QC_rejected', 'QC_FAILED', 'Batch failed QC inspection')}
                                disabled={isReadOnly}
                                className={`px-6 py-3 bg-red-100 text-red-700 rounded-lg font-black uppercase tracking-widest hover:bg-red-200 transition ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                Reject
                            </button>
                            <button 
                                onClick={() => handleAdvanceStatus('QC_passed', 'QC_PASSED', 'Batch passed QC inspection')}
                                disabled={isReadOnly}
                                className={`px-8 py-3 bg-green-600 text-white rounded-lg font-black uppercase tracking-widest shadow-lg hover:bg-green-700 transition flex items-center ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <CheckCircle className="w-5 h-5 mr-2" /> Pass QC
                            </button>
                        </div>
                    </div>
                );
            case 'QC_passed':
                return (
                    <div className="space-y-6 text-center py-6">
                        <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto mb-4">
                            <CheckCircle className="w-8 h-8" />
                        </div>
                        <h4 className="text-xl font-bold">Ready for Filling</h4>
                        <button 
                            onClick={() => handleAdvanceStatus('filling_packaging', 'FILLING_START', 'Filling and packaging initiated')}
                            disabled={isReadOnly}
                            className={`px-8 py-3 bg-indigo-600 text-white rounded-lg font-black uppercase tracking-widest shadow-lg hover:bg-indigo-700 transition flex items-center mx-auto ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <Truck className="w-5 h-5 mr-2" /> Start Packaging
                        </button>
                    </div>
                );
            case 'filling_packaging':
                return (
                    <div className="space-y-6">
                        <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-lg text-indigo-800 text-sm">
                            <h5 className="font-bold mb-1 uppercase tracking-tight text-xs">Packaging Checklist</h5>
                            <p className="opacity-80">Ensure primary containers and labels are correctly applied. Finished product QC is the next step.</p>
                        </div>
                        <div className="flex justify-end">
                            <button 
                                onClick={() => handleAdvanceStatus('finished_QC', 'PACKAGING_COMPLETE', 'Packaging complete, final QC pending')}
                                disabled={isReadOnly}
                                className={`px-8 py-3 bg-indigo-600 text-white rounded-lg font-black uppercase tracking-widest shadow-lg hover:bg-indigo-700 transition flex items-center ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <ArrowRight className="w-5 h-5 mr-2" /> Finish Packaging
                            </button>
                        </div>
                    </div>
                );
            case 'finished_QC':
                 return (
                    <div className="space-y-6 text-center py-6">
                        <div className="w-16 h-16 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-4">
                            <ShieldCheck className="w-8 h-8" />
                        </div>
                        <h4 className="text-xl font-bold">Final Review</h4>
                        <p className="text-slate-500 mb-6">Review all logs and cost entries before final release.</p>
                        <button 
                            onClick={handleFinalRelease}
                            disabled={isReadOnly}
                            className={`px-10 py-4 bg-slate-900 text-white rounded-xl font-black uppercase tracking-widest shadow-2xl hover:bg-slate-800 transition transform hover:-translate-y-1 ${isReadOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            Release to Stock
                        </button>
                    </div>
                );
            default:
                return null;
        }
    };

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-3 items-center mb-4">
                <div className="justify-self-start">
                    <h2 className="text-xl font-bold text-slate-800 flex items-center">
                        <Factory className="w-6 h-6 mr-2 text-indigo-600" />
                        Batch Production Records
                    </h2>
                </div>
                
                <div className="justify-self-center">
                    <button 
                        onClick={() => setIsCreateModalOpen(true)} 
                        disabled={isReadOnly}
                        className={`flex items-center px-8 py-3 bg-indigo-600 text-white rounded-full font-black uppercase tracking-widest text-xs shadow-xl hover:bg-indigo-700 transition transform hover:scale-105 active:scale-95 ${isReadOnly ? 'opacity-50 cursor-not-allowed pointer-events-none' : ''}`}
                    >
                        {isReadOnly ? <Lock className="w-4 h-4 mr-2" /> : <Plus className="w-4 h-4 mr-2" />} New BPR
                    </button>
                </div>

                <div className="justify-self-end flex bg-slate-100 rounded-lg p-1">
                    <button onClick={() => setShowHistory(false)} className={`px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-md transition ${!showHistory ? 'bg-white shadow text-indigo-600' : 'text-slate-500'}`}>Active</button>
                    <button onClick={() => setShowHistory(true)} className={`px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-md transition ${showHistory ? 'bg-white shadow text-indigo-600' : 'text-slate-500'}`}>History</button>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                <div className="lg:col-span-1 space-y-4">
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-widest text-slate-500">
                            {showHistory ? 'Archived Records' : 'Active Batches'}
                        </div>
                        <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
                            {(showHistory ? historyBatches : filteredBatches).map(batch => (
                                <button key={batch.id} onClick={() => setActiveBatchId(batch.id)} className={`w-full p-4 text-left transition-colors flex justify-between items-start ${activeBatchId === batch.id ? 'bg-indigo-50 border-r-4 border-indigo-600' : 'hover:bg-slate-50'}`}>
                                    <div>
                                        <div className="font-bold text-slate-800">{batch.id}</div>
                                        <div className="text-[10px] text-slate-400 uppercase font-bold truncate w-32">{batch.productName}</div>
                                        <div className="mt-2 flex items-center space-x-1.5">
                                            <span className="text-[9px] font-black text-indigo-600 uppercase bg-indigo-50 px-1.5 py-0.5 rounded">{deriveBatchStatus(batch, events, transactions).replace('_', ' ')}</span>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className="text-xs font-black text-slate-700">{batch.plannedQuantity}kg</div>
                                        {activeBatchId === batch.id && <ArrowRight className="w-4 h-4 mt-2 ml-auto text-indigo-600" />}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-3">
                    {activeBatch ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 space-y-10 animate-in fade-in">
                            <div className="flex justify-between items-start">
                                <div className="space-y-2">
                                    <div className="flex items-center space-x-3">
                                        <h3 className="text-3xl font-black text-slate-900 tracking-tighter">{activeBatch.id}</h3>
                                        <span className="px-2 py-1 bg-slate-900 text-white rounded text-[10px] font-black uppercase tracking-widest">{batchStatus?.replace('_', ' ')}</span>
                                    </div>
                                    <p className="text-slate-500 font-bold uppercase text-xs tracking-tight">{activeBatch.productName} • {activeBatch.productSku}</p>
                                    <div className="flex items-center text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                                        <MapPin className="w-3 h-3 mr-1" /> {activeBatch.location} • <User className="w-3 h-3 mx-1 ml-3" /> {currentUser}
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-8 text-right">
                                    <div>
                                        <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Unit Cost</div>
                                        <div className="text-2xl font-black text-indigo-600">£{batchUnitCost.toFixed(2)}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Target</div>
                                        <div className="text-2xl font-black text-slate-900">{activeBatch.plannedQuantity}kg</div>
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                <div className="md:col-span-2 space-y-8">
                                    {renderStageControls()}
                                    
                                    <div className="space-y-4">
                                        <h4 className="font-black text-[10px] text-slate-400 uppercase tracking-widest border-b pb-2">Batch Specification Traceability</h4>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                                                <div className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Recipe SKU</div>
                                                <div className="text-sm font-bold text-slate-700">{activeBatch.productSku}</div>
                                            </div>
                                            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                                                <div className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Planned Weight</div>
                                                <div className="text-sm font-bold text-slate-700">{activeBatch.plannedQuantity} kg</div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-6">
                                    <div className="bg-slate-50 p-6 rounded-2xl border border-slate-200">
                                        <div className="flex justify-between items-center mb-4">
                                            <h4 className="font-black text-[10px] text-slate-400 uppercase tracking-widest">Cost Summary</h4>
                                            {!isReadOnly && (
                                                <button onClick={() => setCostModalOpen(true)} className="text-[10px] font-black text-indigo-600 hover:underline">Add Posting</button>
                                            )}
                                        </div>
                                        <div className="space-y-3">
                                            {costs.filter(c => c.batch_id === activeBatch.id).map((c, i) => (
                                                <div key={i} className="flex justify-between text-xs">
                                                    <span className="text-slate-500">{c.category}</span>
                                                    <span className="font-bold">£{c.amount.toFixed(2)}</span>
                                                </div>
                                            ))}
                                            <div className="pt-2 border-t flex justify-between font-black text-sm text-indigo-700">
                                                <span>Total Overhead</span>
                                                <span>£{costs.filter(c => c.batch_id === activeBatch.id).reduce((s,c) => s+c.amount, 0).toFixed(2)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-inner">
                                        <h4 className="font-black text-[10px] text-slate-400 uppercase tracking-widest mb-4">Activity Log</h4>
                                        <div className="space-y-4">
                                            {events.filter(e => e.batch_id === activeBatch.id).reverse().map((e, i) => (
                                                <div key={i} className="flex space-x-3">
                                                    <div className="w-1.5 h-1.5 bg-indigo-500 rounded-full mt-1 flex-shrink-0"></div>
                                                    <div>
                                                        <div className="text-[10px] font-black text-slate-800 uppercase tracking-tight">{e.stage_code}</div>
                                                        <div className="text-[9px] text-slate-400">{new Date(e.timestamp).toLocaleTimeString()} • {e.operator_name}</div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-8 border-t border-slate-100 flex justify-between items-center">
                                <div className="flex space-x-6">
                                    <button className="flex items-center text-[10px] font-black text-slate-400 hover:text-indigo-600 uppercase tracking-widest transition"><FileText className="w-4 h-4 mr-1" /> View BPR</button>
                                    <button className="flex items-center text-[10px] font-black text-slate-400 hover:text-indigo-600 uppercase tracking-widest transition"><History className="w-4 h-4 mr-1" /> Audit Trail</button>
                                </div>
                                <button onClick={() => setActiveBatchId(null)} className="text-[10px] font-black text-slate-300 hover:text-slate-600 uppercase tracking-widest">Close Workspace</button>
                            </div>
                        </div>
                    ) : (
                        <div className="h-full flex flex-col items-center justify-center text-center p-20 border-2 border-dashed border-slate-200 rounded-3xl bg-white/50">
                            <Factory className="w-16 h-16 text-slate-100 mb-6" />
                            <h3 className="text-xl font-bold text-slate-400">Select a batch from the timeline</h3>
                            <p className="text-slate-300 max-w-xs mt-2 text-sm font-medium">Monitor process flow, verify materials, and release stock from this terminal.</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Initialization Modal */}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in">
                    <div className="bg-white rounded-2xl shadow-2xl max-md w-full p-10 border border-slate-200">
                        <div className="flex justify-between items-center mb-8">
                            <h3 className="text-xl font-bold text-slate-800 flex items-center uppercase tracking-tighter"><Plus className="w-5 h-5 mr-2 text-indigo-600" /> Initialize BPR</h3>
                            <button onClick={() => setIsCreateModalOpen(false)}><X className="w-8 h-8 text-slate-300 hover:text-slate-600" /></button>
                        </div>
                        <div className="space-y-6">
                            <div>
                                <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Finished Good SKU</label>
                                <select
                                    className="w-full border-slate-300 rounded-xl text-sm py-3 focus:ring-indigo-500 transition-all font-medium"
                                    value={newBatch.skuId}
                                    onChange={e => {
                                        const skuId = e.target.value;
                                        const defaultVariantId = skuId ? getDefaultBomVariantIdForSku(bom, skuId) : '';
                                        setNewBatch({ ...newBatch, skuId, bomVariantId: defaultVariantId });
                                    }}
                                >
                                    <option value="">-- Choose Product --</option>
                                    {products.map(p => <option key={p.sku_id} value={p.sku_id}>{p.sku_name}</option>)}
                                </select>
                                {selectedProductInModal && (
                                    <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-100">
                                        <div className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Product Details</div>
                                        <div className="text-xs font-bold text-slate-600">ID: {selectedProductInModal.sku_id}</div>
                                        {selectedProductInModal.notes && (
                                            <div className="text-[10px] text-slate-400 mt-1 italic leading-tight">"{selectedProductInModal.notes}"</div>
                                        )}
                                    </div>
                                )}
                            </div>
                            {newBatch.skuId && (
                                <div>
                                    <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">BOM Variant</label>
                                    <select
                                        className="w-full border-slate-300 rounded-xl text-sm py-3 focus:ring-indigo-500 transition-all font-medium"
                                        value={newBatch.bomVariantId || getDefaultBomVariantIdForSku(bom, newBatch.skuId)}
                                        onChange={e => setNewBatch({ ...newBatch, bomVariantId: e.target.value })}
                                    >
                                        {variantOptionsInModal.map(variant => (
                                            <option key={variant.bomVariantId} value={variant.bomVariantId}>
                                                {variant.bomVariantName}{variant.isDefaultVariant ? ' (Default)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                            
                            {newBatch.skuId && (
                                <div className={`p-5 rounded-xl border transition-all ${isBatchIdCollision ? 'bg-red-50 border-red-100' : 'bg-indigo-50 border-indigo-100'}`}>
                                    <label className={`block text-[10px] font-black uppercase tracking-widest mb-2 ${isBatchIdCollision ? 'text-red-400' : 'text-indigo-400'}`}>Generated Batch Number</label>
                                    <div className="flex items-center space-x-2 font-mono text-xl font-black tracking-widest">
                                        <span className="text-slate-400">{batchIdParts.xx} {batchIdParts.yy}</span>
                                        <input 
                                            type="text" 
                                            maxLength={2}
                                            className={`w-12 bg-white border border-indigo-200 rounded px-1 py-0.5 text-center focus:outline-none focus:ring-2 focus:ring-indigo-400 ${isBatchIdCollision ? 'text-red-600 border-red-300' : 'text-indigo-700'}`}
                                            value={newBatch.zz}
                                            onChange={e => {
                                                const val = e.target.value.replace(/[^0-9]/g, '');
                                                setNewBatch({...newBatch, zz: val});
                                            }}
                                        />
                                        <span className="text-slate-400">{batchIdParts.mm}</span>
                                    </div>
                                    {isBatchIdCollision && (
                                        <div className="mt-2 text-[10px] font-black text-red-600 uppercase flex items-center">
                                            <AlertTriangle className="w-3 h-3 mr-1" /> Duplicate Detected
                                        </div>
                                    )}
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-6">
                                <div>
                                    <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Target Weight (kg)</label>
                                    <input type="number" className="w-full border-slate-300 rounded-xl text-sm font-mono py-3" value={newBatch.quantity} onChange={e => setNewBatch({...newBatch, quantity: Number(e.target.value)})}/>
                                </div>
                                <div>
                                    <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Facility</label>
                                    <select className="w-full border-slate-300 rounded-xl text-sm py-3" value={newBatch.location} onChange={e => setNewBatch({...newBatch, location: e.target.value as any})}>
                                        <option value="Northgate">Northgate</option>
                                        <option value="Middlegate">Middlegate</option>
                                    </select>
                                </div>
                            </div>
                            <button 
                                onClick={handleCreateBatch} 
                                disabled={!newBatch.skuId || !newBatch.zz || isBatchIdCollision} 
                                className="w-full py-5 bg-indigo-600 text-white rounded-2xl font-black uppercase tracking-widest shadow-2xl hover:bg-indigo-700 transition disabled:opacity-50 mt-4 transform hover:-translate-y-1 active:scale-95"
                            >
                                Material Preparation
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {costModalOpen && (
                <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-2xl shadow-2xl max-sm w-full p-10 border border-slate-200">
                        <h3 className="text-xl font-bold text-slate-800 mb-8 flex items-center uppercase tracking-tighter"><DollarSign className="w-5 h-5 mr-2 text-indigo-600" /> Post Overhead</h3>
                        <div className="space-y-5">
                            <div>
                                <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Category</label>
                                <select className="w-full border-slate-300 rounded-xl text-sm py-3" value={newCost.category} onChange={e => setNewCost({...newCost, category: e.target.value as BatchCostCategory})}>
                                    <option value="LABOUR">LABOUR</option>
                                    <option value="ENERGY">ENERGY</option>
                                    <option value="WATER">WATER</option>
                                    <option value="PPE">PPE</option>
                                    <option value="OTHER">OTHER</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Amount (£)</label>
                                <input type="number" className="w-full border-slate-300 rounded-xl text-sm font-mono py-3" value={newCost.amount} onChange={e => setNewCost({...newCost, amount: Number(e.target.value)})}/>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-slate-500 mb-1 uppercase tracking-widest">Description</label>
                                <input type="text" className="w-full border-slate-300 rounded-xl text-sm py-3" value={newCost.description} onChange={e => setNewCost({...newCost, description: e.target.value})} placeholder="e.g. 3hrs Operator Time"/>
                            </div>
                            <div className="flex space-x-4 pt-6">
                                <button onClick={() => setCostModalOpen(false)} className="flex-1 py-3 text-slate-400 font-bold uppercase text-xs tracking-widest hover:text-slate-600">Cancel</button>
                                <button onClick={handlePostCost} className="flex-1 py-3 bg-indigo-600 text-white rounded-xl font-black uppercase text-xs tracking-widest shadow-lg hover:bg-indigo-700">Post Cost</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
