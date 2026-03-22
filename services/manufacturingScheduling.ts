import { BOMItem, Component, PlanningReport, Product } from '../types';
import { getBomLinesForSkuVariant, getDefaultBomVariantIdForSku, normalizeLineKindForSectioning } from './bomVariants';

export const MANUFACTURING_SCHEDULING_REPORT_TYPE = 'MANUFACTURING_SCHEDULING';
export const MANUFACTURING_SCHEDULING_PRODUCT_SKU = 'MFG-SCHEDULING';
export const MANUFACTURING_SCHEDULING_PRODUCT_NAME = 'Manufacturing Scheduling';
export const MANUFACTURING_SCHEDULING_HORIZON_WEEKS = 8;

const CELL_KEY_SEPARATOR = '::';
const FLOAT_EPSILON = 0.000001;

export type ManufacturingSchedulingSnapshotStatus = 'SAVED' | 'DONE';
export type ManufacturingSchedulingMaterialGroup = 'INGREDIENT' | 'CONSUMABLE';
export type ManufacturingSchedulingRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ManufacturingSchedulingWeek {
  startDate: string;
  endDate: string;
}

export interface ManufacturingSchedulingSnapshotSummary {
  total_forecast: number;
  total_production: number;
  total_material_cost: number;
  negative_materials: number;
  at_risk_materials: number;
}

export interface ManufacturingSchedulingSnapshotPayload {
  type: typeof MANUFACTURING_SCHEDULING_REPORT_TYPE;
  version: number;
  status: ManufacturingSchedulingSnapshotStatus;
  horizon_start: string;
  horizon_end: string;
  week_starts: string[];
  forecast_by_cell: Record<string, number>;
  production_by_cell: Record<string, number>;
  summary: ManufacturingSchedulingSnapshotSummary;
  done_at?: string;
  done_by?: string;
}

export interface ManufacturingSchedulingSnapshot {
  report_id: string;
  product_name: string;
  created_at: string;
  created_by: string;
  total_cost: number;
  batch_size: number;
  status: ManufacturingSchedulingSnapshotStatus;
  payload: ManufacturingSchedulingSnapshotPayload;
}

export interface ManufacturingSchedulingProductCell {
  weekStart: string;
  committedForecast: number;
  committedProduction: number;
  draftForecast: number;
  suggestedProduction: number;
  plannedProduction: number;
  startingStock: number;
  stockAfterCommitted: number;
  endingStock: number;
}

export interface ManufacturingSchedulingProductRow {
  sku_id: string;
  sku_name: string;
  family: string;
  unit: string;
  currentStock: number;
  hasBom: boolean;
  totalCommittedForecast: number;
  totalCommittedProduction: number;
  totalDraftForecast: number;
  totalDraftProduction: number;
  endingStock: number;
  cells: ManufacturingSchedulingProductCell[];
}

export interface ManufacturingSchedulingMaterialCell {
  weekStart: string;
  required: number;
  remaining: number;
  risk: ManufacturingSchedulingRiskLevel;
}

export interface ManufacturingSchedulingMaterialRow {
  component_id: string;
  component_name: string;
  materialGroup: ManufacturingSchedulingMaterialGroup;
  componentType: string;
  unit: string;
  onHand: number;
  committedRequired: number;
  draftRequired: number;
  totalRequired: number;
  remainingAfterPlan: number;
  shortage: number;
  unitCost: number;
  committedCost: number;
  draftCost: number;
  totalCost: number;
  cells: ManufacturingSchedulingMaterialCell[];
}

export interface ManufacturingSchedulingSummary {
  activeSnapshotCount: number;
  totalDraftForecast: number;
  totalDraftProduction: number;
  totalCommittedForecast: number;
  totalCommittedProduction: number;
  committedMaterialCost: number;
  draftMaterialCost: number;
  totalMaterialCost: number;
  negativeMaterialCount: number;
  atRiskMaterialCount: number;
  shortageSkuCount: number;
  ingredientLineCount: number;
  ingredientRequired: number;
  consumableLineCount: number;
  consumableRequired: number;
}

export interface ManufacturingSchedulingResult {
  productRows: ManufacturingSchedulingProductRow[];
  materialRows: ManufacturingSchedulingMaterialRow[];
  draftForecastByCell: Record<string, number>;
  draftProductionByCell: Record<string, number>;
  missingBomSkuIds: string[];
  summary: ManufacturingSchedulingSummary;
}

interface ManufacturingSchedulingCalculationArgs {
  products: Product[];
  inventory: Component[];
  bom: BOMItem[];
  weeks: ManufacturingSchedulingWeek[];
  stockByItemId: Record<string, number>;
  costByItemId: Record<string, number>;
  forecastInputsByCell: Record<string, string>;
  productionInputsByCell: Record<string, string>;
  activeSnapshots: ManufacturingSchedulingSnapshot[];
}

interface SnapshotAggregate {
  forecastByCell: Record<string, number>;
  productionByCell: Record<string, number>;
}

interface MaterialAccumulator {
  component_id: string;
  component_name: string;
  materialGroup: ManufacturingSchedulingMaterialGroup;
  componentType: string;
  unit: string;
  onHand: number;
  committedRequired: number;
  draftRequired: number;
  totalRequired: number;
  unitCost: number;
  committedCost: number;
  draftCost: number;
  totalCost: number;
  weeklyRequired: Record<string, number>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const roundQty = (value: number): number => {
  const numeric = Number(value) || 0;
  return Math.abs(numeric) < FLOAT_EPSILON ? 0 : Number(numeric.toFixed(3));
};

const formatLocalDate = (value: Date): string => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const toNonNegativeNumber = (value: unknown): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return roundQty(numeric);
};

const toOptionalNonNegativeNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null) return undefined;
  const raw = String(value).trim();
  if (!raw) return undefined;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return roundQty(numeric);
};

const compactQuantityMap = (source: Record<string, number>): Record<string, number> => {
  const compact: Record<string, number> = {};
  Object.entries(source).forEach(([key, value]) => {
    const normalized = roundQty(value);
    if (normalized > 0) compact[key] = normalized;
  });
  return compact;
};

const normalizeSnapshotQuantityMap = (value: unknown): Record<string, number> => {
  if (!isRecord(value)) return {};
  const normalized: Record<string, number> = {};
  Object.entries(value).forEach(([key, rawValue]) => {
    const qty = toNonNegativeNumber(rawValue);
    if (qty > 0) normalized[String(key)] = qty;
  });
  return normalized;
};

export const makeManufacturingSchedulingCellKey = (skuId: string, weekStart: string): string =>
  `${String(skuId || '').trim()}${CELL_KEY_SEPARATOR}${String(weekStart || '').trim()}`;

export const buildManufacturingSchedulingWeeks = (
  fromDate: Date = new Date(),
  horizonWeeks = MANUFACTURING_SCHEDULING_HORIZON_WEEKS
): ManufacturingSchedulingWeek[] => {
  const base = new Date(fromDate);
  base.setHours(0, 0, 0, 0);

  const day = base.getDay();
  const daysUntilNextMonday = day === 0 ? 1 : 8 - day;
  base.setDate(base.getDate() + daysUntilNextMonday);

  return Array.from({ length: horizonWeeks }, (_, index) => {
    const start = new Date(base);
    start.setDate(base.getDate() + (index * 7));
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return {
      startDate: formatLocalDate(start),
      endDate: formatLocalDate(end),
    };
  });
};

export const buildManufacturingSchedulingSnapshotPayload = (
  weeks: ManufacturingSchedulingWeek[],
  forecastByCell: Record<string, number>,
  productionByCell: Record<string, number>,
  summary: ManufacturingSchedulingSnapshotSummary,
  status: ManufacturingSchedulingSnapshotStatus = 'SAVED'
): ManufacturingSchedulingSnapshotPayload => ({
  type: MANUFACTURING_SCHEDULING_REPORT_TYPE,
  version: 1,
  status,
  horizon_start: weeks[0]?.startDate || '',
  horizon_end: weeks[weeks.length - 1]?.endDate || '',
  week_starts: weeks.map((week) => week.startDate),
  forecast_by_cell: compactQuantityMap(forecastByCell),
  production_by_cell: compactQuantityMap(productionByCell),
  summary,
});

export const parseManufacturingSchedulingSnapshot = (
  report: PlanningReport
): ManufacturingSchedulingSnapshot | null => {
  const rawPayload = (report as any)?.breakdown_json;
  const payloadSource = typeof rawPayload === 'string'
    ? (() => {
        try {
          return JSON.parse(rawPayload);
        } catch {
          return null;
        }
      })()
    : rawPayload;

  if (!isRecord(payloadSource)) return null;
  if (String(payloadSource.type || '').trim() !== MANUFACTURING_SCHEDULING_REPORT_TYPE) return null;

  const status = String(payloadSource.status || '').trim().toUpperCase() === 'DONE' ? 'DONE' : 'SAVED';
  const summarySource = isRecord(payloadSource.summary) ? payloadSource.summary : {};

  return {
    report_id: String(report.report_id || '').trim(),
    product_name: String(report.product_name || MANUFACTURING_SCHEDULING_PRODUCT_NAME).trim(),
    created_at: String(report.created_at || '').trim(),
    created_by: String(report.created_by || '').trim(),
    total_cost: roundQty(Number(report.total_cost || 0)),
    batch_size: roundQty(Number(report.batch_size || 0)),
    status,
    payload: {
      type: MANUFACTURING_SCHEDULING_REPORT_TYPE,
      version: Number(payloadSource.version || 1),
      status,
      horizon_start: String(payloadSource.horizon_start || '').trim(),
      horizon_end: String(payloadSource.horizon_end || '').trim(),
      week_starts: Array.isArray(payloadSource.week_starts)
        ? payloadSource.week_starts.map((week) => String(week || '').trim()).filter(Boolean)
        : [],
      forecast_by_cell: normalizeSnapshotQuantityMap(payloadSource.forecast_by_cell),
      production_by_cell: normalizeSnapshotQuantityMap(payloadSource.production_by_cell),
      summary: {
        total_forecast: roundQty(Number(summarySource.total_forecast || 0)),
        total_production: roundQty(Number(summarySource.total_production || 0)),
        total_material_cost: roundQty(Number(summarySource.total_material_cost || report.total_cost || 0)),
        negative_materials: Math.max(0, Number(summarySource.negative_materials || 0)),
        at_risk_materials: Math.max(0, Number(summarySource.at_risk_materials || 0)),
      },
      done_at: String(payloadSource.done_at || '').trim() || undefined,
      done_by: String(payloadSource.done_by || '').trim() || undefined,
    },
  };
};

export const aggregateActiveManufacturingSchedulingSnapshots = (
  snapshots: ManufacturingSchedulingSnapshot[]
): SnapshotAggregate => {
  return snapshots
    .filter((snapshot) => snapshot.status === 'SAVED')
    .reduce<SnapshotAggregate>(
      (aggregate, snapshot) => {
        Object.entries(snapshot.payload.forecast_by_cell || {}).forEach(([key, value]) => {
          aggregate.forecastByCell[key] = roundQty((aggregate.forecastByCell[key] || 0) + toNonNegativeNumber(value));
        });
        Object.entries(snapshot.payload.production_by_cell || {}).forEach(([key, value]) => {
          aggregate.productionByCell[key] = roundQty((aggregate.productionByCell[key] || 0) + toNonNegativeNumber(value));
        });
        return aggregate;
      },
      { forecastByCell: {}, productionByCell: {} }
    );
};

export const calculateManufacturingScheduling = ({
  products,
  inventory,
  bom,
  weeks,
  stockByItemId,
  costByItemId,
  forecastInputsByCell,
  productionInputsByCell,
  activeSnapshots,
}: ManufacturingSchedulingCalculationArgs): ManufacturingSchedulingResult => {
  const inventoryById = new Map(inventory.map((item) => [item.component_id, item]));
  const productById = new Map(products.map((product) => [product.sku_id, product]));
  const activeAggregate = aggregateActiveManufacturingSchedulingSnapshots(activeSnapshots);
  const materialMap = new Map<string, MaterialAccumulator>();
  const draftForecastByCell: Record<string, number> = {};
  const draftProductionByCell: Record<string, number> = {};

  const getMaterialAccumulator = (line: BOMItem): MaterialAccumulator => {
    const existing = materialMap.get(line.component_id);
    if (existing) return existing;

    const component = inventoryById.get(line.component_id);
    const product = productById.get(line.component_id);
    const lineKind = normalizeLineKindForSectioning(line);
    const accumulator: MaterialAccumulator = {
      component_id: line.component_id,
      component_name: component?.component_name || product?.sku_name || line.component_id,
      materialGroup: lineKind === 'INGREDIENT' ? 'INGREDIENT' : 'CONSUMABLE',
      componentType: component?.type || (product ? 'INTERMEDIATE' : String(line.component_type || 'UNKNOWN').trim() || 'UNKNOWN'),
      unit: String(line.unit || component?.default_unit || product?.default_unit || 'kg').trim(),
      onHand: roundQty(Number(stockByItemId[line.component_id] || 0)),
      committedRequired: 0,
      draftRequired: 0,
      totalRequired: 0,
      unitCost: roundQty(
        Number(costByItemId[line.component_id] || component?.unitCost || product?.unitProductionCost || 0)
      ),
      committedCost: 0,
      draftCost: 0,
      totalCost: 0,
      weeklyRequired: {},
    };
    materialMap.set(line.component_id, accumulator);
    return accumulator;
  };

  const applyMaterialDemand = (
    skuId: string,
    quantityKg: number,
    weekStart: string,
    planKind: 'committed' | 'draft'
  ) => {
    const plannedQty = toNonNegativeNumber(quantityKg);
    if (plannedQty <= 0) return;

    const defaultVariantId = getDefaultBomVariantIdForSku(bom, skuId);
    const bomLines = getBomLinesForSkuVariant(bom, skuId, defaultVariantId);
    bomLines.forEach((line) => {
      const requiredQty = roundQty(plannedQty * Number(line.qty_per_kg || 0));
      if (requiredQty <= 0) return;

      const material = getMaterialAccumulator(line);
      material.totalRequired = roundQty(material.totalRequired + requiredQty);
      const requiredCost = roundQty(requiredQty * material.unitCost);
      material.totalCost = roundQty(material.totalCost + requiredCost);
      material.weeklyRequired[weekStart] = roundQty((material.weeklyRequired[weekStart] || 0) + requiredQty);
      if (planKind === 'committed') {
        material.committedRequired = roundQty(material.committedRequired + requiredQty);
        material.committedCost = roundQty(material.committedCost + requiredCost);
      } else {
        material.draftRequired = roundQty(material.draftRequired + requiredQty);
        material.draftCost = roundQty(material.draftCost + requiredCost);
      }
    });
  };

  const productRows = [...products]
    .sort((left, right) => {
      const familyCompare = String(left.family || '').localeCompare(String(right.family || ''));
      if (familyCompare !== 0) return familyCompare;
      return String(left.sku_name || left.sku_id).localeCompare(String(right.sku_name || right.sku_id));
    })
    .map<ManufacturingSchedulingProductRow>((product) => {
      const hasBom = bom.some((line) => line.sku_id === product.sku_id);
      const cells: ManufacturingSchedulingProductCell[] = [];
      let runningStock = roundQty(Number(stockByItemId[product.sku_id] || 0));
      let totalCommittedForecast = 0;
      let totalCommittedProduction = 0;
      let totalDraftForecast = 0;
      let totalDraftProduction = 0;

      weeks.forEach((week) => {
        const cellKey = makeManufacturingSchedulingCellKey(product.sku_id, week.startDate);
        const committedForecast = roundQty(Number(activeAggregate.forecastByCell[cellKey] || 0));
        const committedProduction = roundQty(Number(activeAggregate.productionByCell[cellKey] || 0));
        const draftForecast = toNonNegativeNumber(forecastInputsByCell[cellKey]);
        const draftProductionOverride = toOptionalNonNegativeNumber(productionInputsByCell[cellKey]);
        const startingStock = runningStock;
        const stockAfterCommitted = roundQty(startingStock + committedProduction - committedForecast);
        const suggestedProduction = roundQty(Math.max(0, draftForecast - stockAfterCommitted));
        const plannedProduction = roundQty(
          draftProductionOverride !== undefined ? draftProductionOverride : suggestedProduction
        );
        const endingStock = roundQty(stockAfterCommitted + plannedProduction - draftForecast);

        if (draftForecast > 0) {
          draftForecastByCell[cellKey] = draftForecast;
        }
        if (plannedProduction > 0) {
          draftProductionByCell[cellKey] = plannedProduction;
        }
        if (committedProduction > 0 && hasBom) {
          applyMaterialDemand(product.sku_id, committedProduction, week.startDate, 'committed');
        }
        if (plannedProduction > 0 && hasBom) {
          applyMaterialDemand(product.sku_id, plannedProduction, week.startDate, 'draft');
        }

        totalCommittedForecast = roundQty(totalCommittedForecast + committedForecast);
        totalCommittedProduction = roundQty(totalCommittedProduction + committedProduction);
        totalDraftForecast = roundQty(totalDraftForecast + draftForecast);
        totalDraftProduction = roundQty(totalDraftProduction + plannedProduction);

        cells.push({
          weekStart: week.startDate,
          committedForecast,
          committedProduction,
          draftForecast,
          suggestedProduction,
          plannedProduction,
          startingStock,
          stockAfterCommitted,
          endingStock,
        });

        runningStock = endingStock;
      });

      return {
        sku_id: product.sku_id,
        sku_name: product.sku_name,
        family: product.family,
        unit: product.default_unit || 'kg',
        currentStock: roundQty(Number(stockByItemId[product.sku_id] || 0)),
        hasBom,
        totalCommittedForecast,
        totalCommittedProduction,
        totalDraftForecast,
        totalDraftProduction,
        endingStock: runningStock,
        cells,
      };
    })
    .sort((left, right) => {
      const leftActivity = Number(
        left.totalDraftForecast > 0 ||
        left.totalDraftProduction > 0 ||
        left.totalCommittedForecast > 0 ||
        left.totalCommittedProduction > 0 ||
        left.currentStock > 0
      );
      const rightActivity = Number(
        right.totalDraftForecast > 0 ||
        right.totalDraftProduction > 0 ||
        right.totalCommittedForecast > 0 ||
        right.totalCommittedProduction > 0 ||
        right.currentStock > 0
      );
      if (leftActivity !== rightActivity) return rightActivity - leftActivity;
      const familyCompare = String(left.family || '').localeCompare(String(right.family || ''));
      if (familyCompare !== 0) return familyCompare;
      return String(left.sku_name || left.sku_id).localeCompare(String(right.sku_name || right.sku_id));
    });

  const materialRows = Array.from(materialMap.values())
    .map<ManufacturingSchedulingMaterialRow>((material) => {
      let runningStock = material.onHand;
      const cells = weeks.map<ManufacturingSchedulingMaterialCell>((week) => {
        const required = roundQty(Number(material.weeklyRequired[week.startDate] || 0));
        runningStock = roundQty(runningStock - required);
        const lowThreshold = Math.max(required, material.onHand * 0.1);
        const risk: ManufacturingSchedulingRiskLevel =
          runningStock < 0
            ? 'HIGH'
            : required > 0 && runningStock <= lowThreshold
              ? 'MEDIUM'
              : 'LOW';

        return {
          weekStart: week.startDate,
          required,
          remaining: runningStock,
          risk,
        };
      });

      const remainingAfterPlan = roundQty(runningStock);
      const shortage = remainingAfterPlan < 0 ? roundQty(Math.abs(remainingAfterPlan)) : 0;

      return {
        component_id: material.component_id,
        component_name: material.component_name,
        materialGroup: material.materialGroup,
        componentType: material.componentType,
        unit: material.unit,
        onHand: material.onHand,
        committedRequired: material.committedRequired,
        draftRequired: material.draftRequired,
        totalRequired: material.totalRequired,
        remainingAfterPlan,
        shortage,
        unitCost: material.unitCost,
        committedCost: material.committedCost,
        draftCost: material.draftCost,
        totalCost: material.totalCost,
        cells,
      };
    })
    .sort((left, right) => {
      if (left.shortage !== right.shortage) return right.shortage - left.shortage;
      if (left.remainingAfterPlan !== right.remainingAfterPlan) return left.remainingAfterPlan - right.remainingAfterPlan;
      return left.component_name.localeCompare(right.component_name);
    });

  const missingBomSkuIds = productRows
    .filter((row) => !row.hasBom && (row.totalDraftForecast > 0 || row.totalDraftProduction > 0))
    .map((row) => row.sku_id);

  const ingredientRows = materialRows.filter((row) => row.materialGroup === 'INGREDIENT');
  const consumableRows = materialRows.filter((row) => row.materialGroup === 'CONSUMABLE');

  return {
    productRows,
    materialRows,
    draftForecastByCell: compactQuantityMap(draftForecastByCell),
    draftProductionByCell: compactQuantityMap(draftProductionByCell),
    missingBomSkuIds,
    summary: {
      activeSnapshotCount: activeSnapshots.filter((snapshot) => snapshot.status === 'SAVED').length,
      totalDraftForecast: roundQty(productRows.reduce((sum, row) => sum + row.totalDraftForecast, 0)),
      totalDraftProduction: roundQty(productRows.reduce((sum, row) => sum + row.totalDraftProduction, 0)),
      totalCommittedForecast: roundQty(productRows.reduce((sum, row) => sum + row.totalCommittedForecast, 0)),
      totalCommittedProduction: roundQty(productRows.reduce((sum, row) => sum + row.totalCommittedProduction, 0)),
      committedMaterialCost: roundQty(materialRows.reduce((sum, row) => sum + row.committedCost, 0)),
      draftMaterialCost: roundQty(materialRows.reduce((sum, row) => sum + row.draftCost, 0)),
      totalMaterialCost: roundQty(materialRows.reduce((sum, row) => sum + row.totalCost, 0)),
      negativeMaterialCount: materialRows.filter((row) => row.shortage > 0).length,
      atRiskMaterialCount: materialRows.filter((row) => row.cells.some((cell) => cell.risk !== 'LOW')).length,
      shortageSkuCount: productRows.filter((row) => row.cells.some((cell) => cell.endingStock < 0)).length,
      ingredientLineCount: ingredientRows.length,
      ingredientRequired: roundQty(ingredientRows.reduce((sum, row) => sum + row.totalRequired, 0)),
      consumableLineCount: consumableRows.length,
      consumableRequired: roundQty(consumableRows.reduce((sum, row) => sum + row.totalRequired, 0)),
    },
  };
};
