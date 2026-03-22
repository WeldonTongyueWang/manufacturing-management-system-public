
import React, { useState, useMemo } from 'react';
import { Product, Component, BOMItem, InventoryTransaction, Supplier, AppSettings, ProductionPlanItem, RawComponentLot, ProductBatch, BatchRecord } from '../../types';
import { runPlanningEngine } from '../../services/logic';
import { buildBatchSkuDefaults, FALLBACK_TIME_PER_KG } from '../../services/batchSkuDefaults';
import { generatePlanningBrief } from '../../services/geminiService';
import { buildLatestComponentUnitCostMap } from '../../services/ledgerPricing';
import { listBomVariantsForSku, getDefaultBomVariantIdForSku } from '../../services/bomVariants';
import { BrainCircuit, Clock, AlertTriangle, CheckCircle, TrendingUp, Plus, Trash2, Loader2, Gauge, ShoppingCart, Wallet } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';

interface Props {
  products: Product[];
  inventory: Component[];
  bom: BOMItem[];
  transactions: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  productBatches?: ProductBatch[];
  batchRecords?: BatchRecord[];
  suppliers: Supplier[];
  settings: AppSettings;
}

export const ScenarioDecisionTool: React.FC<Props> = ({ 
  products, inventory, bom, transactions, rawComponentLots = [], productBatches = [], batchRecords = [], suppliers, settings 
}) => {
  // State
  const [plan, setPlan] = useState<ProductionPlanItem[]>([]);
  const [selectedSku, setSelectedSku] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [selectedQty, setSelectedQty] = useState(100);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const variantMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof listBomVariantsForSku>> = {};
    products.forEach(product => {
      map[product.sku_id] = listBomVariantsForSku(bom, product.sku_id);
    });
    return map;
  }, [bom, products]);

  // --- Calculations ---

  // 1. Cost Map (Latest Price)
  const costMap = useMemo(() => {
    return buildLatestComponentUnitCostMap(transactions, rawComponentLots);
  }, [transactions, rawComponentLots]);

  // 2. Planning Engine Result
  const planResult = useMemo(() => {
    return runPlanningEngine(plan, inventory, bom, products, costMap, transactions, rawComponentLots, productBatches);
  }, [plan, inventory, bom, products, costMap, transactions, rawComponentLots, productBatches]);
  const skuDefaults = useMemo(() => buildBatchSkuDefaults(batchRecords).bySku, [batchRecords]);

  // 3. Capacity Calculation
  const capacityMetrics = useMemo(() => {
    let totalHours = 0;
    plan.forEach(item => {
      const rate = skuDefaults[item.sku_id]?.time_per_kg || FALLBACK_TIME_PER_KG;
      totalHours += item.quantity_kg * rate;
    });
    
    const maxCapacity = settings.capacityHoursPerShift || 8;
    const utilization = (totalHours / maxCapacity) * 100;
    
    return { totalHours, maxCapacity, utilization };
  }, [plan, products, settings]);

  // 4. Procurement Risk (Lead Times)
  const procurementData = useMemo(() => {
    const missingItems = planResult.requirements.filter(r => r.shortage > 0);
    let maxLeadTime = 0;
    const actions = missingItems.map(req => {
      const supplier = suppliers.find(s => s.component_id === req.component_id);
      const lead = supplier?.lead_time_days || 7; // Default 7 days
      if (lead > maxLeadTime) maxLeadTime = lead;
      
      return {
        component_name: req.component_name,
        shortage: req.shortage.toFixed(2),
        unit: req.unit,
        leadTime: lead,
        estCost: req.shortage * req.unit_cost
      };
    });

    return { actions, maxLeadTime };
  }, [planResult, suppliers]);

  const totalShortageCost = useMemo(() => {
    return procurementData.actions.reduce((sum, item) => sum + item.estCost, 0);
  }, [procurementData]);

  // --- Handlers ---

  const addItem = () => {
    if (!selectedSku || selectedQty <= 0) return;
    const defaultVariantId = selectedVariantId || getDefaultBomVariantIdForSku(bom, selectedSku);
    const variantName = (variantMap[selectedSku] || []).find(v => v.bomVariantId === defaultVariantId)?.bomVariantName;
    setPlan([...plan, {
      id: Math.random().toString(36).substr(2, 9),
      sku_id: selectedSku,
      bomVariantId: defaultVariantId,
      bomVariantName: variantName,
      quantity_kg: selectedQty
    }]);
    setAiAnalysis(null); // Reset analysis when plan changes
  };

  const removeItem = (id: string) => {
    setPlan(plan.filter(p => p.id !== id));
    setAiAnalysis(null);
  };

  const runAiAnalysis = async () => {
    if (plan.length === 0) return;
    setIsAnalyzing(true);
    try {
      const text = await generatePlanningBrief(
        plan, 
        planResult, 
        procurementData, 
        capacityMetrics, 
        products
      );
      setAiAnalysis(text);
    } catch (e) {
      console.error(e);
      setAiAnalysis("Analysis service unavailable.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
      
      {/* LEFT: Scenario Builder */}
      <div className="space-y-6">
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h3 className="font-bold text-slate-800 mb-4 flex items-center uppercase tracking-wider text-xs">
            <TrendingUp className="w-4 h-4 mr-2 text-indigo-600" /> 1. Define Scenario
          </h3>
          
          <div className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Product</label>
              <select 
                className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2"
                value={selectedSku}
                onChange={e => {
                  const skuId = e.target.value;
                  const defaultVariantId = skuId ? getDefaultBomVariantIdForSku(bom, skuId) : '';
                  setSelectedSku(skuId);
                  setSelectedVariantId(defaultVariantId);
                }}
              >
                <option value="">-- Select Product --</option>
                {products.map(p => (
                  <option key={p.sku_id} value={p.sku_id}>{p.sku_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">BOM Variant</label>
              <select
                className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2"
                value={selectedVariantId || (selectedSku ? getDefaultBomVariantIdForSku(bom, selectedSku) : '')}
                onChange={e => setSelectedVariantId(e.target.value)}
                disabled={!selectedSku}
              >
                {(selectedSku ? (variantMap[selectedSku] || listBomVariantsForSku(bom, selectedSku)) : []).map(variant => (
                  <option key={variant.bomVariantId} value={variant.bomVariantId}>
                    {variant.bomVariantName}{variant.isDefaultVariant ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>
            
            <div className="flex gap-2 items-end">
              <div className="flex-1">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Quantity (kg)</label>
                <input 
                  type="number" 
                  className="w-full border-slate-300 rounded-lg text-sm shadow-sm py-2"
                  value={selectedQty}
                  onChange={e => setSelectedQty(Number(e.target.value))}
                />
              </div>
              <button 
                onClick={addItem}
                disabled={!selectedSku}
                className="bg-indigo-600 text-white p-2.5 rounded-lg hover:bg-indigo-700 transition disabled:opacity-50"
              >
                <Plus className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="mt-6 space-y-2">
            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100 pb-2">Current Plan</h4>
            {plan.length === 0 ? (
              <div className="text-xs text-slate-400 italic py-4 text-center">No items in scenario.</div>
            ) : (
              plan.map(item => {
                const prod = products.find(p => p.sku_id === item.sku_id);
                const variantLabel = item.bomVariantName
                  || (variantMap[item.sku_id] || []).find(v => v.bomVariantId === item.bomVariantId)?.bomVariantName
                  || item.bomVariantId
                  || 'Default';
                return (
                  <div key={item.id} className="flex justify-between items-center bg-slate-50 p-2 rounded border border-slate-100 text-sm">
                    <span className="font-bold text-slate-700">
                      {prod?.sku_name}
                      <span className="ml-2 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                        {variantLabel}
                      </span>
                    </span>
                    <div className="flex items-center space-x-3">
                      <span className="font-mono text-xs">{item.quantity_kg} kg</span>
                      <button onClick={() => removeItem(item.id)} className="text-slate-400 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <button 
          onClick={runAiAnalysis}
          disabled={plan.length === 0 || isAnalyzing}
          className="w-full py-4 bg-slate-900 text-white rounded-xl font-bold uppercase tracking-widest shadow-lg hover:bg-slate-800 transition flex items-center justify-center disabled:opacity-50"
        >
          {isAnalyzing ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : <BrainCircuit className="w-5 h-5 mr-2" />}
          Generate Decision Brief
        </button>
      </div>

      {/* RIGHT: Engineering Dashboard */}
      <div className="lg:col-span-2 space-y-6">
        
        {/* Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Feasibility */}
          <div className={`p-5 rounded-xl border ${planResult.feasible ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
            <div className="flex items-center mb-2">
              {planResult.feasible ? <CheckCircle className="w-5 h-5 text-green-600 mr-2" /> : <AlertTriangle className="w-5 h-5 text-red-600 mr-2" />}
              <span className={`text-xs font-black uppercase tracking-widest ${planResult.feasible ? 'text-green-800' : 'text-red-800'}`}>Material Status</span>
            </div>
            <div className={`text-2xl font-black ${planResult.feasible ? 'text-green-700' : 'text-red-700'}`}>
              {planResult.feasible ? 'Ready' : 'Shortage'}
            </div>
            {!planResult.feasible && (
              <div className="text-[10px] text-red-600 font-bold mt-1">Limiter: {planResult.limiting_factor}</div>
            )}
          </div>

          {/* Capacity */}
          <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center mb-2 text-indigo-600">
              <Gauge className="w-5 h-5 mr-2" />
              <span className="text-xs font-black uppercase tracking-widest">Capacity Load</span>
            </div>
            <div className="flex items-end justify-between mb-1">
                <div className="text-2xl font-black text-slate-800">{capacityMetrics.utilization.toFixed(0)}%</div>
                <div className="text-xs font-mono text-slate-400 mb-1">{capacityMetrics.totalHours.toFixed(1)} / {capacityMetrics.maxCapacity} hrs</div>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2">
              <div 
                className={`h-2 rounded-full ${capacityMetrics.utilization > 100 ? 'bg-red-500' : 'bg-indigo-500'}`} 
                style={{ width: `${Math.min(capacityMetrics.utilization, 100)}%` }}
              ></div>
            </div>
            {capacityMetrics.utilization > 100 && (
                <div className="mt-2 text-[10px] text-red-600 font-bold flex items-center">
                    <AlertTriangle className="w-3 h-3 mr-1" /> 
                    Over capacity by {(capacityMetrics.totalHours - capacityMetrics.maxCapacity).toFixed(1)} hrs
                </div>
            )}
          </div>

          {/* Procurement Cost (New) */}
          <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center mb-2 text-slate-600">
              <Wallet className="w-5 h-5 mr-2" />
              <span className="text-xs font-black uppercase tracking-widest">Est. Cost</span>
            </div>
            <div className="text-2xl font-black text-slate-800">
                £{totalShortageCost.toLocaleString(undefined, {minimumFractionDigits: 0, maximumFractionDigits: 0})}
            </div>
            <div className="text-xs text-slate-400 mt-1 font-medium">To Clear Shortages</div>
          </div>

          {/* Critical Path */}
          <div className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center mb-2 text-amber-600">
              <Clock className="w-5 h-5 mr-2" />
              <span className="text-xs font-black uppercase tracking-widest">Critical Path</span>
            </div>
            <div className="text-2xl font-black text-slate-800">
                {planResult.feasible ? '0 Days' : `${procurementData.maxLeadTime} Days`}
            </div>
            <div className="text-xs text-slate-400 mt-1 font-medium">Procurement Delay</div>
          </div>
        </div>

        {/* Procurement Requirements (Visible when shortage exists) */}
        {procurementData.actions.length > 0 && (
            <div className="bg-white border border-amber-200 rounded-xl shadow-sm overflow-hidden animate-in fade-in">
                <div className="bg-amber-50 px-6 py-3 border-b border-amber-100 flex justify-between items-center">
                    <h4 className="font-bold text-amber-800 text-xs uppercase tracking-wider flex items-center">
                        <ShoppingCart className="w-4 h-4 mr-2" /> Required Purchases
                    </h4>
                    <span className="text-[10px] font-bold bg-white text-amber-600 px-2 py-0.5 rounded border border-amber-200">
                        {procurementData.actions.length} Items
                    </span>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-white text-slate-500 font-bold text-[10px] uppercase tracking-widest border-b border-slate-100">
                            <tr>
                                <th className="px-6 py-3">Component</th>
                                <th className="px-6 py-3 text-right">Shortage</th>
                                <th className="px-6 py-3 text-right">Lead Time</th>
                                <th className="px-6 py-3 text-right">Est Cost</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50">
                            {procurementData.actions.map((action, idx) => (
                                <tr key={idx} className="hover:bg-slate-50">
                                    <td className="px-6 py-2 font-medium text-slate-700">{action.component_name}</td>
                                    <td className="px-6 py-2 text-right font-mono text-red-600 font-bold">-{action.shortage} {action.unit}</td>
                                    <td className="px-6 py-2 text-right text-xs">
                                        <span className={`px-2 py-1 rounded ${action.leadTime > 7 ? 'bg-red-100 text-red-700 font-bold' : 'bg-slate-100 text-slate-600'}`}>
                                            {action.leadTime} Days
                                        </span>
                                    </td>
                                    <td className="px-6 py-2 text-right font-mono text-xs text-slate-600">£{action.estCost.toFixed(2)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        )}

        {/* AI Brief Section */}
        {aiAnalysis ? (
          <div className="bg-slate-800 text-slate-200 p-8 rounded-xl shadow-lg border border-slate-700 animate-in fade-in slide-in-from-bottom-4">
            <div className="flex items-center mb-6 text-indigo-400 border-b border-slate-700 pb-4">
              <BrainCircuit className="w-6 h-6 mr-3" />
              <h3 className="text-lg font-bold uppercase tracking-widest">Process Engineer's Decision Note</h3>
            </div>
            <div className="prose prose-invert prose-sm max-w-none font-mono leading-relaxed whitespace-pre-wrap">
              {aiAnalysis}
            </div>
          </div>
        ) : (
          <div className="h-64 bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl flex flex-col items-center justify-center text-slate-400">
            <BrainCircuit className="w-12 h-12 mb-4 opacity-20" />
            <p className="font-medium text-sm">Build a plan and run analysis to generate report.</p>
          </div>
        )}

      </div>
    </div>
  );
};
