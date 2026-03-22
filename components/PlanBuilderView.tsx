import React, { useState } from 'react';
import { Demand, Product, ProductionPlanItem, AppSettings, Component, BOMItem, OpenPO, ScoredDemandItem, InventoryTransaction, RawComponentLot, ProductBatch, BatchRecord } from '../types';
import { buildSuggestedSchedule } from '../services/logic';
import { getDefaultBomVariantIdForSku, listBomVariantsForSku } from '../services/bomVariants';
import { ArrowRight, Calendar, Plus, Wand2, CheckSquare, XCircle, Info, Clock } from 'lucide-react';

interface Props {
  demand: Demand[];
  products: Product[];
  currentPlan: ProductionPlanItem[];
  addToPlan: (item: ProductionPlanItem) => void;
  setPlan: (plan: ProductionPlanItem[]) => void;
  inventory: Component[];
  bom: BOMItem[];
  openPos: OpenPO[];
  settings: AppSettings;
  transactions?: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  productBatches?: ProductBatch[];
  batchRecords?: BatchRecord[];
}

export const PlanBuilderView: React.FC<Props> = ({ 
    demand, products, currentPlan, addToPlan, setPlan,
    inventory, bom, openPos, settings, transactions = [], rawComponentLots = [], productBatches = [], batchRecords = []
}) => {
  
  const [suggestionResult, setSuggestionResult] = useState<ScoredDemandItem[] | null>(null);
  const getDefaultVariantName = (skuId: string, variantId: string): string | undefined =>
    listBomVariantsForSku(bom, skuId).find(v => v.bomVariantId === variantId)?.bomVariantName;

  const handleManualAdd = (d: Demand) => {
    const product = products.find(p => p.sku_id === d.sku_id);
    if (!product) return;
    const bomVariantId = getDefaultBomVariantIdForSku(bom, d.sku_id);
    
    addToPlan({
      id: Math.random().toString(36).substr(2, 9),
      sku_id: d.sku_id,
      bomVariantId,
      bomVariantName: getDefaultVariantName(d.sku_id, bomVariantId),
      quantity_kg: d.qty_required
    });
  };

  const handleAutoSuggest = () => {
    const result = buildSuggestedSchedule(
      demand,
      products,
      inventory,
      bom,
      openPos,
      settings,
      transactions,
      rawComponentLots,
      productBatches,
      batchRecords
    );
    setSuggestionResult(result);
  };

  const applySuggestedPlan = () => {
      if (!suggestionResult) return;
      const newPlanItems = suggestionResult
        .filter(i => i.status === 'Selected')
        .map(i => {
            const bomVariantId = getDefaultBomVariantIdForSku(bom, i.sku_id);
            return {
              id: Math.random().toString(36).substr(2, 9),
              sku_id: i.sku_id,
              bomVariantId,
              bomVariantName: getDefaultVariantName(i.sku_id, bomVariantId),
              quantity_kg: i.qty_required
            };
        });
      setPlan(newPlanItems);
      setSuggestionResult(null); // Clear suggestion after applying
  };

  const getPriorityColor = (p: string) => {
    switch(p) {
      case 'High': return 'text-red-600 bg-red-100';
      case 'Medium': return 'text-orange-600 bg-orange-100';
      default: return 'text-slate-600 bg-slate-100';
    }
  };

  return (
    <div className="space-y-8">
        
        {/* Module 3: Auto-Scheduler Section */}
        <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4">
                <div>
                    <h2 className="text-lg font-bold text-indigo-900 flex items-center">
                        <Wand2 className="w-5 h-5 mr-2" />
                        Smart Plan Builder (Module 3)
                    </h2>
                    <p className="text-sm text-indigo-700 mt-1">
                        Automatically rank orders by urgency, priority, and capacity ({settings.capacityHoursPerShift} hrs).
                    </p>
                </div>
                <button 
                    onClick={handleAutoSuggest}
                    className="mt-3 md:mt-0 px-4 py-2 bg-indigo-600 text-white font-medium rounded shadow hover:bg-indigo-700 transition"
                >
                    Run Optimization
                </button>
            </div>

            {suggestionResult && (
                <div className="bg-white rounded border border-slate-200 overflow-hidden">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-100 text-slate-600 font-bold">
                            <tr>
                                <th className="px-4 py-2">Status</th>
                                <th className="px-4 py-2">Order</th>
                                <th className="px-4 py-2 text-right">Score</th>
                                <th className="px-4 py-2">Explanation</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {suggestionResult.map(item => {
                                let statusIcon = <CheckSquare className="w-4 h-4 text-green-500" />;
                                let statusClass = "bg-green-50";
                                if (item.status === 'Skipped (Capacity)') {
                                    statusIcon = <Clock className="w-4 h-4 text-orange-500" />; 
                                    statusClass = "bg-orange-50 opacity-75";
                                } else if (item.status === 'Skipped (Material)') {
                                    statusIcon = <XCircle className="w-4 h-4 text-red-500" />;
                                    statusClass = "bg-red-50 opacity-75";
                                }

                                return (
                                    <tr key={item.sku_id} className={statusClass}>
                                        <td className="px-4 py-2 flex items-center space-x-2 font-medium">
                                            {statusIcon}
                                            <span>{item.status}</span>
                                        </td>
                                        <td className="px-4 py-2">
                                            <span className="font-bold block">{item.sku_id}</span>
                                            <span className="text-xs text-slate-500">{item.qty_required}kg • {item.due_date}</span>
                                        </td>
                                        <td className="px-4 py-2 text-right font-mono text-indigo-600 font-bold">
                                            {item.score.toFixed(0)}
                                        </td>
                                        <td className="px-4 py-2 text-xs text-slate-600">
                                            <div>{item.score_breakdown}</div>
                                            {item.status === 'Skipped (Material)' && (
                                                <div className="text-red-600 font-bold mt-1">Missing: {item.limiting_factor}</div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                    <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end">
                        <button 
                            onClick={applySuggestedPlan}
                            className="text-sm px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 font-medium"
                        >
                            Apply This Schedule
                        </button>
                    </div>
                </div>
            )}
        </div>

        {/* Manual Plan Building (Original) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        
            {/* List of Open Demand */}
            <div className="bg-white rounded-lg shadow border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-6 py-4 border-b border-slate-200">
                    <h2 className="font-semibold text-slate-800">Manual Selection (Open Demand)</h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {demand.map(d => {
                        const product = products.find(p => p.sku_id === d.sku_id);
                        return (
                        <div key={d.sku_id} className="p-4 flex items-center justify-between hover:bg-slate-50">
                            <div>
                            <div className="flex items-center space-x-2">
                                <span className={`text-xs px-2 py-0.5 rounded-full font-bold ${getPriorityColor(d.priority)}`}>
                                {d.priority}
                                </span>
                                <span className="font-medium text-slate-800">{product?.sku_name || d.sku_id}</span>
                            </div>
                            <div className="text-sm text-slate-500 mt-1 flex items-center">
                                <Calendar className="w-3 h-3 mr-1"/> Due: {d.due_date}
                            </div>
                            </div>
                            <div className="flex items-center space-x-4">
                            <span className="text-sm font-bold">{d.qty_required} kg</span>
                            <button 
                                onClick={() => handleManualAdd(d)}
                                className="p-2 bg-blue-100 text-blue-600 rounded-full hover:bg-blue-200 transition"
                                title="Add to Plan"
                            >
                                <Plus className="w-4 h-4" />
                            </button>
                            </div>
                        </div>
                        )
                    })}
                </div>
            </div>

            {/* Current Plan Preview */}
            <div className="bg-slate-800 text-slate-200 rounded-lg shadow p-6 relative">
                <h2 className="font-semibold text-white mb-4">Current Staged Plan</h2>
                {currentPlan.length === 0 ? (
                <div className="text-center py-12 text-slate-500 border-2 border-dashed border-slate-600 rounded-lg">
                    Plan is empty. Use Smart Builder or Add Manually.
                </div>
                ) : (
                <ul className="space-y-3">
                    {currentPlan.map((item, idx) => {
                    const product = products.find(p => p.sku_id === item.sku_id);
                    return (
                        <li key={item.id} className="flex items-center justify-between bg-slate-700 p-3 rounded">
                        <div className="flex items-center">
                            <span className="bg-slate-900 text-xs w-6 h-6 flex items-center justify-center rounded-full mr-3 text-slate-400">
                            {idx + 1}
                            </span>
                            <span>{product?.sku_name}</span>
                        </div>
                        <span className="font-mono text-blue-300">{item.quantity_kg} kg</span>
                        </li>
                    )
                    })}
                </ul>
                )}
                
                <div className="mt-8 pt-6 border-t border-slate-700">
                <p className="text-sm text-slate-400 mb-2">Total Volume: {currentPlan.reduce((a,b) => a + b.quantity_kg, 0)} kg</p>
                <div className="flex items-center text-blue-400 text-sm">
                    <ArrowRight className="w-4 h-4 mr-2" />
                    Go to Feasibility tab to validate this plan.
                </div>
                </div>
            </div>

        </div>
    </div>
  );
};
