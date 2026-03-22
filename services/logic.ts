
import {
  Product,
  Component,
  BOMItem,
  OpenPO,
  ProductionPlanItem,
  FeasibilityResult,
  ComponentRequirement,
  ReorderSuggestion,
  Supplier,
  Demand,
  AppSettings,
  ScoredDemandItem,
  IngredientBatch,
  BatchProductionRecord,
  BPRItem,
  PlanningResult,
  PlanningRequirement,
  PlanAllocation,
  LocationName,
  InventoryTransaction,
  RawComponentLot,
  ProductBatch,
  BatchRecord
} from '../types';
import { computeLedgerStockLevels } from './ledgerStock';
import { buildBatchSkuDefaults, FALLBACK_TIME_PER_KG } from './batchSkuDefaults';
import { getBomLinesForSkuVariant, normalizeBomVariantId } from './bomVariants';

/**
 * SHARED PLANNING ENGINE (Module 3 Core)
 * Used by BPR Generator, Short-Term Schedule, and Long-Term Budgeting.
 */
export const runPlanningEngine = (
  plan: ProductionPlanItem[],
  inventory: Component[],
  bom: BOMItem[],
  products: Product[],
  costs: Record<string, number>,
  transactions: InventoryTransaction[] = [],
  rawComponentLots: RawComponentLot[] = [],
  productBatches: ProductBatch[] = []
): PlanningResult => {
  const reqMap = new Map<string, PlanningRequirement>();
  const stockLevels = computeLedgerStockLevels(transactions, rawComponentLots, productBatches);

  // Helper to get or create requirement
  const getReq = (compId: string, compName: string, unit: string, cat: string) => {
      if (!reqMap.has(compId)) {
          // Source-of-truth rule:
          // products_master.on_hand_qty/stock_by_location are deprecated for planning.
          // Operational stock must be derived from inventory_ledger (with QC/status filtering).
          const stock = Number(stockLevels[compId]?.total || 0);

          reqMap.set(compId, {
              component_id: compId,
              component_name: compName,
              category: cat,
              unit: unit,
              total_required: 0,
              start_stock: stock,
              end_stock: stock,
              shortage: 0,
              unit_cost: Number(costs[compId] || 0),
              total_cost: 0,
              allocations: []
          });
      }
      return reqMap.get(compId)!;
  };

  // 1. Explode Plan
  plan.forEach(planItem => {
      const product = products.find(p => p.sku_id === planItem.sku_id);
      const productBOM = getBomLinesForSkuVariant(bom, planItem.sku_id, planItem.bomVariantId);
      const resolvedVariantId = productBOM[0]?.bomVariantId || normalizeBomVariantId(planItem.bomVariantId);
      const resolvedVariantName = productBOM[0]?.bomVariantName || planItem.bomVariantName;
      
      productBOM.forEach(b => {
          const qtyNeeded = Number(planItem.quantity_kg) * Number(b.qty_per_kg);
          
          // Resolve Name & Category
          let name = b.component_id;
          let cat = 'Unknown';
          const comp = inventory.find(c => c.component_id === b.component_id);
          if (comp) {
              name = comp.component_name;
              cat = comp.type;
          } else {
              const prod = products.find(p => p.sku_id === b.component_id);
              if (prod) {
                  name = prod.sku_name;
                  cat = 'Intermediate';
              }
          }

          const req = getReq(b.component_id, name, b.unit, cat);
          
          // Add Requirement
          req.total_required += qtyNeeded;
          
          // Add Allocation Trace
          req.allocations.push({
              planItemId: planItem.id,
              productSku: planItem.sku_id,
              productName: product?.sku_name || planItem.sku_id,
              bomVariantId: resolvedVariantId,
              bomVariantName: resolvedVariantName,
              qtyRequired: qtyNeeded
          });
      });
  });

  // 2. Calculate Shortages & Costs
  let globalFeasible = true;
  let globalLimiter: string | null = null;
  let totalPlanCost = 0;

  const finalRequirements: PlanningRequirement[] = [];

  reqMap.forEach(req => {
      req.end_stock = req.start_stock - req.total_required;
      req.shortage = req.end_stock < 0 ? Math.abs(req.end_stock) : 0;
      req.total_cost = req.total_required * req.unit_cost;
      
      totalPlanCost += req.total_cost;

      if (req.shortage > 0.001) { // tolerance
          globalFeasible = false;
          if (!globalLimiter) globalLimiter = req.component_name;
      }
      
      finalRequirements.push(req);
  });

  return {
      feasible: globalFeasible,
      limiting_factor: globalLimiter,
      total_cost: totalPlanCost,
      requirements: finalRequirements.sort((a,b) => {
          // Sort: Shortages first, then by name
          if (a.shortage > 0 && b.shortage <= 0) return -1;
          if (b.shortage > 0 && a.shortage <= 0) return 1;
          return (a.component_name || "").localeCompare(b.component_name || "");
      })
  };
};

/**
 * REORDER CALCULATION (Module 2)
 */
export const generateReorderSuggestions = (
  inventory: Component[],
  openPos: OpenPO[],
  suppliers: Supplier[],
  settings: AppSettings,
  usageMap: Record<string, number> = {},
  transactions: InventoryTransaction[] = [],
  rawComponentLots: RawComponentLot[] = [],
  productBatches: ProductBatch[] = []
): ReorderSuggestion[] => {
  const suggestions: ReorderSuggestion[] = [];
  const today = new Date();
  const stockLevels = computeLedgerStockLevels(transactions, rawComponentLots, productBatches);

  inventory.forEach(comp => {
    // Reorders are driven by daily usage. If not provided (like in Daily Brief), we skip.
    const avgDailyUsage = usageMap[comp.component_id] || 0;
    if (avgDailyUsage <= 0) return;

    const onHand = Number(stockLevels[comp.component_id]?.totalAvailable || 0);
    const incoming = openPos
      .filter(po => po.component_id === comp.component_id)
      .reduce((sum, po) => sum + Number(po.incoming_qty || 0), 0);

    const totalAvailable = onHand + incoming;
    const daysUntilStockout = avgDailyUsage > 0 ? totalAvailable / avgDailyUsage : 999;

    if (daysUntilStockout < settings.targetDaysOfCover) {
      const supplier = suppliers.find(s => s.component_id === comp.component_id);
      const leadTime = supplier?.lead_time_days || 7;
      const supplierName = supplier?.supplier_name || 'Generic Supplier';
      
      const deficitDays = settings.targetDaysOfCover - daysUntilStockout;
      let orderQty = deficitDays * avgDailyUsage;
      
      if (supplier) {
        if (orderQty < supplier.moq) orderQty = supplier.moq;
        if (supplier.pack_size > 0) {
          orderQty = Math.ceil(orderQty / supplier.pack_size) * supplier.pack_size;
        }
      }

      const stockoutDate = new Date(today.getTime() + (daysUntilStockout * 24 * 60 * 60 * 1000));
      const latestOrderDate = new Date(stockoutDate.getTime() - (leadTime * 24 * 60 * 60 * 1000));
      
      // Risk Calculation based on buffer to order deadline
      const msUntilOrder = latestOrderDate.getTime() - today.getTime();
      const daysUntilOrder = msUntilOrder / (1000 * 60 * 60 * 24);
      
      let risk: 'High' | 'Medium' | 'Low' = 'Low';
      if (daysUntilOrder <= 2) risk = 'High';
      else if (daysUntilOrder <= 7) risk = 'Medium';

      suggestions.push({
        component_id: comp.component_id,
        current_coverage: totalAvailable,
        suggested_order_qty: Math.ceil(orderQty),
        reason: `Current stock (${totalAvailable.toFixed(1)} ${comp.default_unit}) lasts ${daysUntilStockout.toFixed(1)} days. Target is ${settings.targetDaysOfCover} days.`,
        supplier: supplierName,
        risk_level: risk,
        latest_order_date: latestOrderDate.toISOString().split('T')[0],
        days_until_stockout: daysUntilStockout
      });
    }
  });

  return suggestions.sort((a, b) => a.days_until_stockout - b.days_until_stockout);
};

/**
 * EXECUTION SPECIFIC: Batch Allocation (FIFO)
 */
export const allocateIngredients = (
  skuId: string,
  batchSize: number,
  bom: BOMItem[],
  batches: IngredientBatch[],
  inventory: Component[],
  location: LocationName
): BatchProductionRecord => {
    const productBOM = getBomLinesForSkuVariant(bom, skuId);
    let fullyAllocated = true;

    const items: BPRItem[] = productBOM.map(b => {
        const required = Number((Number(b.qty_per_kg) * batchSize).toFixed(4));
        const comp = inventory.find(i => i.component_id === b.component_id);
        const compName = comp ? comp.component_name : b.component_id;
        
        // Filter Batches by Component AND Location
        const relevantBatches = batches
            .filter(batch => 
              batch.component_id === b.component_id && 
              batch.location === location &&
              batch.qty_remaining > 0
            )
            .sort((a,b) => new Date(a.date_received).getTime() - new Date(b.date_received).getTime()); // FIFO

        let allocatedSoFar = 0;
        const allocations = [];

        for (const batch of relevantBatches) {
            if (allocatedSoFar >= required) break;
            
            const needed = required - allocatedSoFar;
            const take = Math.min(needed, batch.qty_remaining);
            
            allocations.push({
                batchId: batch.id,
                qcNumber: batch.qc_number,
                location: batch.location,
                qtyAllocated: Number(take.toFixed(4))
            });
            allocatedSoFar += take;
        }

        const shortage = Math.max(0, required - allocatedSoFar);
        if (shortage > 0.001) fullyAllocated = false;

        return {
            component_id: b.component_id,
            component_name: compName,
            required_qty: required,
            unit: b.unit,
            allocated_batches: allocations,
            shortage: Number(shortage.toFixed(4))
        };
    });

    return {
        product_sku: skuId,
        batch_size: batchSize,
        items: items,
        is_fully_allocated: fullyAllocated
    };
};

/**
 * LEGACY / SUPPORT FUNCTIONS
 */

export const checkFeasibility = (
  plan: ProductionPlanItem[],
  inventory: Component[],
  bom: BOMItem[],
  openPos: OpenPO[],
  products: Product[] = [],
  transactions: InventoryTransaction[] = [],
  rawComponentLots: RawComponentLot[] = [],
  productBatches: ProductBatch[] = []
): FeasibilityResult => {
  const engineResult = runPlanningEngine(
    plan,
    inventory,
    bom,
    products,
    {},
    transactions,
    rawComponentLots,
    productBatches
  );
  
  return {
    feasible: engineResult.feasible,
    limiting_component: engineResult.limiting_factor,
    max_producible_ratio: engineResult.feasible ? 1 : 0,
    requirements: engineResult.requirements.map(r => ({
        component_id: r.component_id,
        required_qty: r.total_required,
        on_hand: r.start_stock,
        incoming: 0,
        deficit: r.shortage,
        limiting: r.shortage > 0,
        unit: r.unit
    }))
  };
};

const getDaysDifference = (d1: string, d2: string): number => {
  const date1 = new Date(d1);
  const date2 = new Date(d2);
  const diffTime = Math.abs(date2.getTime() - date1.getTime());
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24)); 
};

export const buildSuggestedSchedule = (
  demand: Demand[],
  products: Product[],
  inventory: Component[],
  bom: BOMItem[],
  openPos: OpenPO[],
  settings: AppSettings,
  transactions: InventoryTransaction[] = [],
  rawComponentLots: RawComponentLot[] = [],
  productBatches: ProductBatch[] = [],
  batchRecords: BatchRecord[] = []
): ScoredDemandItem[] => {
  const today = new Date().toISOString().split('T')[0];
  let remainingCapacity = settings.capacityHoursPerShift;
  const skuDefaults = buildBatchSkuDefaults(batchRecords).bySku;
  
  const scoredItems = demand.map(d => {
    const product = products.find(p => p.sku_id === d.sku_id);
    if (!product) return null;

    let score = 0;
    const breakdownParts: string[] = [];
    const daysToDue = getDaysDifference(today, d.due_date);
    const urgencyVal = Math.max(0, 30 - daysToDue);
    score += urgencyVal * settings.weights.urgency;
    breakdownParts.push(`Urgency(${urgencyVal}*${settings.weights.urgency})`);

    const prioMap: Record<string, number> = { 'High': 3, 'Medium': 2, 'Low': 1 };
    score += prioMap[d.priority] * settings.weights.priority;
    breakdownParts.push(`Priority(${d.priority}*${settings.weights.priority})`);

    const tempPlan: ProductionPlanItem[] = [{ id: 'temp', sku_id: d.sku_id, quantity_kg: d.qty_required }];
    const feasibility = checkFeasibility(
      tempPlan,
      inventory,
      bom,
      openPos,
      products,
      transactions,
      rawComponentLots,
      productBatches
    );

    return {
      ...d,
      score: score,
      score_breakdown: breakdownParts.join(' + '),
      feasible: feasibility.feasible,
      limiting_factor: feasibility.limiting_component || undefined,
      capacity_cost: d.qty_required * Number(skuDefaults[d.sku_id]?.time_per_kg || FALLBACK_TIME_PER_KG),
      status: 'Skipped (Material)' as const
    } as ScoredDemandItem;
  }).filter((item): item is ScoredDemandItem => item !== null);

  scoredItems.sort((a, b) => b.score - a.score);

  return scoredItems.map(item => {
    if (!item.feasible) return { ...item, status: 'Skipped (Material)' as const };
    if (remainingCapacity >= item.capacity_cost) {
      remainingCapacity -= item.capacity_cost;
      return { ...item, status: 'Selected' as const };
    }
    return { ...item, status: 'Skipped (Capacity)' as const };
  });
};
