import React, { useMemo } from 'react';
import { Product, ProductionPlanItem, Component, BOMItem, OpenPO, InventoryTransaction, RawComponentLot, ProductBatch, BatchRecord } from '../types';
import { checkFeasibility } from '../services/logic';
import { buildBatchSkuDefaults, FALLBACK_DEFAULT_BATCH_KG } from '../services/batchSkuDefaults';
import { listBomVariantsForSku, getDefaultBomVariantIdForSku } from '../services/bomVariants';
import { AlertTriangle, CheckCircle, Package } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, ReferenceLine } from 'recharts';

interface Props {
  plan: ProductionPlanItem[];
  setPlan: (plan: ProductionPlanItem[]) => void;
  products: Product[];
  inventory: Component[];
  bom: BOMItem[];
  openPos: OpenPO[];
  transactions?: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  productBatches?: ProductBatch[];
  batchRecords?: BatchRecord[];
}

export const FeasibilityView: React.FC<Props> = ({ 
  plan, setPlan, products, inventory, bom, openPos, transactions = [], rawComponentLots = [], productBatches = [], batchRecords = [] 
}) => {
  const skuDefaults = useMemo(() => buildBatchSkuDefaults(batchRecords).bySku, [batchRecords]);
  const variantMap = useMemo(() => {
    const map: Record<string, ReturnType<typeof listBomVariantsForSku>> = {};
    products.forEach(product => {
      map[product.sku_id] = listBomVariantsForSku(bom, product.sku_id);
    });
    return map;
  }, [bom, products]);
  
  const result = useMemo(() => 
    checkFeasibility(plan, inventory, bom, openPos, products, transactions, rawComponentLots, productBatches), 
  [plan, inventory, bom, openPos, products, transactions, rawComponentLots, productBatches]);

  const addPlanItem = () => {
    const defaultProduct = products[0];
    const defaultVariantId = getDefaultBomVariantIdForSku(bom, defaultProduct.sku_id);
    const defaultVariantName = (variantMap[defaultProduct.sku_id] || []).find(v => v.bomVariantId === defaultVariantId)?.bomVariantName;
    const newItem: ProductionPlanItem = {
      id: Math.random().toString(36).substr(2, 9),
      sku_id: defaultProduct.sku_id,
      bomVariantId: defaultVariantId,
      bomVariantName: defaultVariantName,
      quantity_kg: skuDefaults[defaultProduct.sku_id]?.default_batch_kg || FALLBACK_DEFAULT_BATCH_KG
    };
    setPlan([...plan, newItem]);
  };

  const removePlanItem = (id: string) => {
    setPlan(plan.filter(i => i.id !== id));
  };

  const updateItem = (id: string, field: keyof ProductionPlanItem, value: any) => {
    setPlan(plan.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  // Prepare chart data for constraints
  const chartData = result.requirements.map(req => {
    const comp = inventory.find(c => c.component_id === req.component_id);
    const prod = products.find(p => p.sku_id === req.component_id);
    const compName = comp ? comp.component_name : (prod ? prod.sku_name : req.component_id);
    
    return {
      name: compName,
      required: req.required_qty,
      available: req.on_hand + req.incoming,
      deficit: req.deficit
    };
  }).filter(d => d.required > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      
      {/* Left Column: Plan Input */}
      <div className="space-y-6">
        <div className="bg-white p-6 rounded-lg shadow border border-slate-200">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-lg font-semibold text-slate-800">Planned Production</h2>
            <button 
              onClick={addPlanItem}
              className="px-3 py-1 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 transition"
            >
              + Add Batch
            </button>
          </div>

          <div className="space-y-3">
            {plan.length === 0 && (
              <p className="text-slate-400 italic text-center py-4">No items in plan. Add one to start.</p>
            )}
            {plan.map((item) => (
              <div key={item.id} className="flex items-center space-x-3 bg-slate-50 p-3 rounded border border-slate-200">
                <select 
                  className="flex-1 bg-white border border-slate-300 rounded px-2 py-1 text-sm focus:ring-2 focus:ring-blue-500"
                  value={item.sku_id}
                  onChange={(e) => {
                    const nextSku = e.target.value;
                    const defaultVariantId = getDefaultBomVariantIdForSku(bom, nextSku);
                    const defaultVariantName = (variantMap[nextSku] || []).find(v => v.bomVariantId === defaultVariantId)?.bomVariantName;
                    setPlan(plan.map(planItem => planItem.id === item.id
                      ? { ...planItem, sku_id: nextSku, bomVariantId: defaultVariantId, bomVariantName: defaultVariantName }
                      : planItem
                    ));
                  }}
                >
                  {products.map(p => (
                    <option key={p.sku_id} value={p.sku_id}>{p.sku_name} ({p.default_unit})</option>
                  ))}
                </select>
                <select
                  className="w-40 bg-white border border-slate-300 rounded px-2 py-1 text-sm focus:ring-2 focus:ring-blue-500"
                  value={item.bomVariantId || getDefaultBomVariantIdForSku(bom, item.sku_id)}
                  onChange={(e) => {
                    const selectedVariantId = e.target.value;
                    const selectedVariantName = (variantMap[item.sku_id] || []).find(v => v.bomVariantId === selectedVariantId)?.bomVariantName;
                    setPlan(plan.map(planItem => planItem.id === item.id
                      ? { ...planItem, bomVariantId: selectedVariantId, bomVariantName: selectedVariantName }
                      : planItem
                    ));
                  }}
                >
                  {(variantMap[item.sku_id] || listBomVariantsForSku(bom, item.sku_id)).map(variant => (
                    <option key={variant.bomVariantId} value={variant.bomVariantId}>
                      {variant.bomVariantName}{variant.isDefaultVariant ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
                <div className="flex items-center space-x-1 w-32">
                  <input 
                    type="number" 
                    className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-sm text-right"
                    value={item.quantity_kg}
                    onChange={(e) => updateItem(item.id, 'quantity_kg', Number(e.target.value))}
                  />
                  <span className="text-xs text-slate-500">kg</span>
                </div>
                <button 
                  onClick={() => removePlanItem(item.id)}
                  className="text-red-400 hover:text-red-600 px-2"
                >
                  &times;
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Overall Status Card */}
        <div className={`p-6 rounded-lg shadow border-l-4 ${result.feasible ? 'bg-green-50 border-green-500' : 'bg-red-50 border-red-500'}`}>
            <div className="flex items-center mb-2">
              {result.feasible ? <CheckCircle className="text-green-600 w-6 h-6 mr-2" /> : <AlertTriangle className="text-red-600 w-6 h-6 mr-2" />}
              <h3 className={`text-lg font-bold ${result.feasible ? 'text-green-800' : 'text-red-800'}`}>
                {result.feasible ? 'Plan Feasible' : 'Plan Infeasible'}
              </h3>
            </div>
            {!result.feasible && (
              <div className="text-red-700 text-sm mt-2">
                <p><strong>Limiting Factor:</strong> {result.limiting_component}</p>
                <p>Only <strong>{(result.max_producible_ratio * 100).toFixed(0)}%</strong> of this plan can be completed.</p>
              </div>
            )}
        </div>
      </div>

      {/* Right Column: Analysis Details */}
      <div className="bg-white p-6 rounded-lg shadow border border-slate-200 flex flex-col">
        <h2 className="text-lg font-semibold text-slate-800 mb-4">Material Analysis</h2>
        
        {/* Simple Chart */}
        <div className="h-48 w-full mb-6">
           <ResponsiveContainer width="100%" height="100%">
             <BarChart data={chartData} layout="vertical" margin={{top: 5, right: 30, left: 40, bottom: 5}}>
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" width={100} tick={{fontSize: 10}} />
                <Tooltip cursor={{fill: 'transparent'}} contentStyle={{fontSize: '12px'}} />
                <Bar dataKey="available" stackId="a" fill="#cbd5e1" name="Available" barSize={20} />
                <Bar dataKey="deficit" stackId="a" fill="#ef4444" name="Deficit" barSize={20} />
                <ReferenceLine x={0} stroke="#000" />
             </BarChart>
           </ResponsiveContainer>
        </div>

        {/* Table */}
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-100 text-slate-600 uppercase font-bold text-xs">
              <tr>
                <th className="px-3 py-2">Component</th>
                <th className="px-3 py-2 text-right">Required</th>
                <th className="px-3 py-2 text-right">Avail</th>
                <th className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {result.requirements.filter(r => r.required_qty > 0).map(req => {
                const comp = inventory.find(c => c.component_id === req.component_id);
                const prod = products.find(p => p.sku_id === req.component_id);
                const compName = comp ? comp.component_name : (prod ? prod.sku_name : req.component_id);

                return (
                  <tr key={req.component_id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-700">{compName}</td>
                    <td className="px-3 py-2 text-right">{req.required_qty.toFixed(0)}</td>
                    <td className="px-3 py-2 text-right text-slate-500">{(req.on_hand + req.incoming).toFixed(0)}</td>
                    <td className="px-3 py-2 text-right">
                      {req.deficit > 0 ? (
                        <span className="text-red-600 font-bold">-{req.deficit.toFixed(0)}</span>
                      ) : (
                        <span className="text-green-600">OK</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
