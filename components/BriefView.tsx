import React, { useState } from 'react';
import { Product, ProductionPlanItem, Component, BOMItem, OpenPO, Supplier, AppSettings, InventoryTransaction, RawComponentLot, ProductBatch } from '../types';
import { checkFeasibility, generateReorderSuggestions } from '../services/logic';
import { generateOpsBrief } from '../services/geminiService';
import { Sparkles, Copy, RefreshCw } from 'lucide-react';

interface Props {
  plan: ProductionPlanItem[];
  products: Product[];
  inventory: Component[];
  bom: BOMItem[];
  openPos: OpenPO[];
  suppliers: Supplier[];
  settings: AppSettings;
  transactions?: InventoryTransaction[];
  rawComponentLots?: RawComponentLot[];
  productBatches?: ProductBatch[];
}

export const BriefView: React.FC<Props> = ({ 
  plan, products, inventory, bom, openPos, suppliers, settings, transactions = [], rawComponentLots = [], productBatches = [] 
}) => {
  const [brief, setBrief] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  React.useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((response) => (response.ok ? response.json() : { configured: false }))
      .then((data) => {
        if (active) setAiConfigured(Boolean(data?.configured));
      })
      .catch(() => {
        if (active) setAiConfigured(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleGenerate = async () => {
    setLoading(true);
    // 1. Run Calculations just in case (with products list for intermediate check)
    const feasibility = checkFeasibility(plan, inventory, bom, openPos, products, transactions, rawComponentLots, productBatches);
    const reorders = generateReorderSuggestions(inventory, openPos, suppliers, settings, {}, transactions, rawComponentLots, productBatches);
    
    // 2. Call API
    const text = await generateOpsBrief(plan, feasibility, reorders, products);
    setBrief(text);
    setLoading(false);
  };

  const copyToClipboard = () => {
    navigator.clipboard.writeText(brief);
    alert("Copied to clipboard!");
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="bg-white p-6 rounded-lg shadow border border-slate-200">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800">Ops Daily Brief (Module 4)</h2>
            <p className="text-slate-500 text-sm mt-1">Generate a shift hand-over email using AI.</p>
          </div>
          <button
            onClick={handleGenerate}
            disabled={loading}
            className={`flex items-center px-4 py-2 rounded-md text-white font-medium shadow-sm transition-all
              ${loading ? 'bg-indigo-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700'}
            `}
          >
            {loading ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            {loading ? "Generating..." : "Generate with Gemini"}
          </button>
        </div>

        <div className="relative">
          <textarea
            className="w-full h-96 p-4 bg-slate-50 border border-slate-300 rounded-md font-mono text-sm leading-relaxed text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            value={brief}
            readOnly
            placeholder="Click generate to create the brief..."
          />
          {brief && (
            <button
              onClick={copyToClipboard}
              className="absolute top-2 right-2 p-2 bg-white text-slate-500 border border-slate-200 rounded hover:bg-slate-100 hover:text-slate-800 transition"
              title="Copy to Clipboard"
            >
              <Copy className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      
      {aiConfigured === false && (
        <div className="bg-amber-50 border-l-4 border-amber-400 p-4">
          <div className="flex">
            <div className="ml-3">
              <p className="text-sm text-amber-700">
                <strong>Note:</strong> API Key not found. The Generate button might return a simulated or error message. Ensure <code>GEMINI_API_KEY</code> is set on the server environment.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
