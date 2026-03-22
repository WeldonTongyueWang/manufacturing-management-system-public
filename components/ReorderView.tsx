import React, { useMemo } from 'react';
import { Component, OpenPO, Supplier, AppSettings, Demand, BOMItem, InventoryTransaction, RawComponentLot, ProductBatch } from '../types';
import { generateReorderSuggestions } from '../services/logic';
import { getBomLinesForSkuVariant } from '../services/bomVariants';
import { ShoppingCart, AlertTriangle, Clock } from 'lucide-react';

interface Props {
  inventory: Component[];
  openPos: OpenPO[];
  suppliers: Supplier[];
  settings: AppSettings;
  demand: Demand[];
  bom: BOMItem[];
  transactions?: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  productBatches?: ProductBatch[];
}

export const ReorderView: React.FC<Props> = ({
  inventory,
  openPos,
  suppliers,
  settings,
  demand,
  bom,
  transactions = [],
  rawComponentLots = [],
  productBatches = []
}) => {
  
  // Helper: Estimate component usage from Demand to feed into Module 2
  // We sum up all demand requirements and divide by 30 (assuming demand file represents roughly a month)
  // In a real app, this would come from a forecast file.
  const usageMap = useMemo(() => {
    const map: Record<string, number> = {};
    demand.forEach(d => {
        const productBOM = getBomLinesForSkuVariant(bom, d.sku_id);
        productBOM.forEach(b => {
            const req = d.qty_required * b.qty_per_kg;
            map[b.component_id] = (map[b.component_id] || 0) + req;
        });
    });
    // Convert monthly total to daily avg (approx)
    Object.keys(map).forEach(k => {
        map[k] = map[k] / 30; 
    });
    return map;
  }, [demand, bom]);

  const suggestions = useMemo(() => 
    generateReorderSuggestions(
      inventory,
      openPos,
      suppliers,
      settings,
      usageMap,
      transactions,
      rawComponentLots,
      productBatches
    ), 
  [inventory, openPos, suppliers, settings, usageMap, transactions, rawComponentLots, productBatches]);

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-lg shadow border border-slate-200">
        <div className="flex items-center justify-between mb-4">
            <div>
                <h2 className="text-lg font-semibold text-slate-800 flex items-center">
                <ShoppingCart className="w-5 h-5 mr-2 text-blue-600"/>
                Reorder Suggestions
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                    Based on {settings.targetDaysOfCover} days coverage target.
                </p>
            </div>
        </div>

        {suggestions.length === 0 ? (
          <div className="text-center py-12 text-slate-400 bg-slate-50 rounded-lg">
            <p>No reorders needed. Inventory levels are healthy.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-100 text-slate-600 uppercase font-bold text-xs">
                <tr>
                  <th className="px-4 py-3">Risk</th>
                  <th className="px-4 py-3">Component</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3 text-right">Coverage</th>
                  <th className="px-4 py-3 text-right">Order Qty</th>
                  <th className="px-4 py-3">Latest Order Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suggestions.map((sug) => {
                   const compName = inventory.find(c => c.component_id === sug.component_id)?.component_name;
                   
                   let riskBadge = <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded">Low</span>;
                   if (sug.risk_level === 'High') riskBadge = <span className="bg-red-100 text-red-800 text-xs px-2 py-1 rounded font-bold flex items-center"><AlertTriangle className="w-3 h-3 mr-1"/>High</span>;
                   if (sug.risk_level === 'Medium') riskBadge = <span className="bg-orange-100 text-orange-800 text-xs px-2 py-1 rounded flex items-center"><Clock className="w-3 h-3 mr-1"/>Med</span>;

                   return (
                    <tr key={sug.component_id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-4 py-3">{riskBadge}</td>
                      <td className="px-4 py-3">
                          <div className="font-medium text-slate-800">{compName}</div>
                          <div className="text-xs text-slate-400">{sug.component_id}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{sug.supplier}</td>
                      <td className="px-4 py-3 text-right text-slate-600">
                          {sug.current_coverage.toFixed(0)} <span className="text-xs text-slate-400">units</span>
                          <div className="text-xs text-slate-400">({sug.days_until_stockout.toFixed(1)} days left)</div>
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-blue-600">{sug.suggested_order_qty}</td>
                      <td className="px-4 py-3 text-slate-700">
                          {sug.latest_order_date}
                          <div className="text-xs text-slate-500 italic">{sug.reason}</div>
                      </td>
                    </tr>
                   );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      
      {/* Help Card */}
      <div className="bg-blue-50 p-4 rounded-md border border-blue-200 text-sm text-blue-800">
        <p className="font-semibold mb-1">Module 2 Logic:</p>
        <ul className="list-disc pl-5 space-y-1">
            <li><strong>Latest Order Date:</strong> Projected stock-out date minus Supplier Lead Time.</li>
            <li><strong>Risk:</strong> High if Latest Order Date is within 48 hours.</li>
            <li><strong>Daily Usage:</strong> Estimated derived from BOM explosion of all open demand orders / 30 days.</li>
        </ul>
      </div>
    </div>
  );
};
