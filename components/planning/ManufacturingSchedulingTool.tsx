import React, { startTransition, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarRange, CheckCircle2, Clock3, Loader2, RefreshCcw, RotateCcw, Save } from 'lucide-react';
import {
  BOMItem,
  Component,
  InventoryTransaction,
  PlanningReport,
  Product,
  ProductBatch,
  RawComponentLot,
} from '../../types';
import { computeLedgerStockLevels } from '../../services/ledgerStock';
import { buildLatestComponentUnitCostMap } from '../../services/ledgerPricing';
import { getPlanningReports, savePlanningReport, updatePlanningReport } from '../../services/sheetsApi';
import {
  MANUFACTURING_SCHEDULING_HORIZON_WEEKS,
  MANUFACTURING_SCHEDULING_PRODUCT_NAME,
  MANUFACTURING_SCHEDULING_PRODUCT_SKU,
  ManufacturingSchedulingSnapshot,
  buildManufacturingSchedulingSnapshotPayload,
  buildManufacturingSchedulingWeeks,
  calculateManufacturingScheduling,
  makeManufacturingSchedulingCellKey,
  parseManufacturingSchedulingSnapshot,
} from '../../services/manufacturingScheduling';

interface Props {
  currentUser: string;
  products: Product[];
  inventory: Component[];
  bom: BOMItem[];
  transactions: InventoryTransaction[];
  rawComponentLots: RawComponentLot[];
  productBatches?: ProductBatch[];
  isReadOnly?: boolean;
}

const quantityFormatter = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const currencyFormatter = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const weekFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
});

const snapshotFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const formatQuantity = (value: number): string => quantityFormatter.format(Number(value || 0));

const formatCurrency = (value: number): string => currencyFormatter.format(Number(value || 0));

const parseLocalDate = (value: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatDateLabel = (value: string): string => {
  const parsed = parseLocalDate(value);
  if (!parsed) return value;
  return weekFormatter.format(parsed);
};

const formatSnapshotLabel = (value: string): string => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value || 'Unknown time';
  return snapshotFormatter.format(parsed);
};

const buildSnapshotSummary = (calculation: ReturnType<typeof calculateManufacturingScheduling>) => ({
  total_forecast: calculation.summary.totalDraftForecast,
  total_production: calculation.summary.totalDraftProduction,
  total_material_cost: calculation.summary.draftMaterialCost,
  negative_materials: calculation.summary.negativeMaterialCount,
  at_risk_materials: calculation.summary.atRiskMaterialCount,
});

const readErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return 'Unexpected error.';
};

export const ManufacturingSchedulingTool: React.FC<Props> = ({
  currentUser,
  products,
  inventory,
  bom,
  transactions,
  rawComponentLots,
  productBatches = [],
  isReadOnly,
}) => {
  const [forecastInputsByCell, setForecastInputsByCell] = useState<Record<string, string>>({});
  const [productionInputsByCell, setProductionInputsByCell] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [savedSnapshots, setSavedSnapshots] = useState<ManufacturingSchedulingSnapshot[]>([]);
  const [isLoadingSnapshots, setIsLoadingSnapshots] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [isSavingSnapshot, setIsSavingSnapshot] = useState(false);
  const [snapshotActionId, setSnapshotActionId] = useState<string | null>(null);

  const deferredSearchQuery = useDeferredValue(searchQuery.trim().toLowerCase());
  const weeks = useMemo(
    () => buildManufacturingSchedulingWeeks(new Date(), MANUFACTURING_SCHEDULING_HORIZON_WEEKS),
    []
  );

  const loadSnapshots = async () => {
    setIsLoadingSnapshots(true);
    setSnapshotError(null);
    try {
      const reports = await getPlanningReports();
      const parsed = reports
        .map((report) => parseManufacturingSchedulingSnapshot(report))
        .filter((report): report is ManufacturingSchedulingSnapshot => Boolean(report?.report_id))
        .sort((left, right) => new Date(right.created_at).getTime() - new Date(left.created_at).getTime());
      setSavedSnapshots(parsed);
    } catch (error) {
      console.error('Failed to load manufacturing scheduling snapshots:', error);
      setSnapshotError(readErrorMessage(error));
    } finally {
      setIsLoadingSnapshots(false);
    }
  };

  useEffect(() => {
    void loadSnapshots();
  }, []);

  const stockLevels = useMemo(
    () => computeLedgerStockLevels(transactions, rawComponentLots, productBatches),
    [transactions, rawComponentLots, productBatches]
  );

  const stockByItemId = useMemo(() => {
    return Object.fromEntries(
      Object.entries(stockLevels).map(([itemId, position]) => [itemId, Number(position.totalAvailable || 0)])
    ) as Record<string, number>;
  }, [stockLevels]);

  const costByItemId = useMemo(
    () => buildLatestComponentUnitCostMap(transactions, rawComponentLots, inventory),
    [transactions, rawComponentLots, inventory]
  );

  const calculation = useMemo(
    () =>
      calculateManufacturingScheduling({
        products,
        inventory,
        bom,
        weeks,
        stockByItemId,
        costByItemId,
        forecastInputsByCell,
        productionInputsByCell,
        activeSnapshots: savedSnapshots,
      }),
    [products, inventory, bom, weeks, stockByItemId, costByItemId, forecastInputsByCell, productionInputsByCell, savedSnapshots]
  );

  const draftHasValues =
    calculation.summary.totalDraftForecast > 0 || calculation.summary.totalDraftProduction > 0;
  const validationMessages = useMemo(() => {
    const messages: string[] = [];
    if (!draftHasValues) {
      messages.push('Enter weekly forecast values to generate a draft plan and save a snapshot.');
    }
    if (calculation.missingBomSkuIds.length > 0) {
      messages.push(
        `Missing formulation / consumable lines for: ${calculation.missingBomSkuIds.join(', ')}. Add BOM coverage or remove draft quantities before saving.`
      );
    }
    return messages;
  }, [calculation.missingBomSkuIds, draftHasValues]);

  const visibleProductRows = useMemo(() => {
    if (!deferredSearchQuery) return calculation.productRows;
    return calculation.productRows.filter((row) => {
      const haystack = `${row.sku_id} ${row.sku_name} ${row.family}`.toLowerCase();
      return haystack.includes(deferredSearchQuery);
    });
  }, [calculation.productRows, deferredSearchQuery]);

  const activeSnapshots = savedSnapshots.filter((snapshot) => snapshot.status === 'SAVED');

  const handleCellInputChange = (
    setter: React.Dispatch<React.SetStateAction<Record<string, string>>>,
    skuId: string,
    weekStart: string,
    nextValue: string
  ) => {
    const cellKey = makeManufacturingSchedulingCellKey(skuId, weekStart);
    setter((current) => {
      const next = { ...current };
      if (!String(nextValue).trim()) {
        delete next[cellKey];
      } else {
        next[cellKey] = nextValue;
      }
      return next;
    });
  };

  const handleResetDraft = () => {
    startTransition(() => {
      setForecastInputsByCell({});
      setProductionInputsByCell({});
    });
  };

  const handleSaveSnapshot = async () => {
    if (isReadOnly || isSavingSnapshot || !draftHasValues || calculation.missingBomSkuIds.length > 0) return;

    setIsSavingSnapshot(true);
    try {
      const createdAt = new Date().toISOString();
      const payload = buildManufacturingSchedulingSnapshotPayload(
        weeks,
        calculation.draftForecastByCell,
        calculation.draftProductionByCell,
        buildSnapshotSummary(calculation),
        'SAVED'
      );

      const report: PlanningReport = {
        report_id: `RPT-SCHED-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        product_sku: MANUFACTURING_SCHEDULING_PRODUCT_SKU,
        product_name: `${MANUFACTURING_SCHEDULING_PRODUCT_NAME} · ${formatSnapshotLabel(createdAt)}`,
        batch_size: calculation.summary.totalDraftProduction,
        total_cost: calculation.summary.draftMaterialCost,
        cost_per_unit:
          calculation.summary.totalDraftProduction > 0
            ? calculation.summary.draftMaterialCost / calculation.summary.totalDraftProduction
            : 0,
        breakdown_json: JSON.stringify(payload),
        created_at: createdAt,
        created_by: currentUser,
      };

      await savePlanningReport(report);
      startTransition(() => {
        setForecastInputsByCell({});
        setProductionInputsByCell({});
      });
      await loadSnapshots();
      alert('Manufacturing scheduling snapshot saved.');
    } catch (error) {
      console.error('Failed to save manufacturing scheduling snapshot:', error);
      alert(`Failed to save scheduling snapshot. ${readErrorMessage(error)}`);
    } finally {
      setIsSavingSnapshot(false);
    }
  };

  const handleMarkDone = async (snapshot: ManufacturingSchedulingSnapshot) => {
    if (isReadOnly || snapshot.status === 'DONE' || snapshotActionId) return;
    if (!window.confirm('Mark this saved plan as Done? Future scheduling calculations will stop including it.')) {
      return;
    }

    setSnapshotActionId(snapshot.report_id);
    try {
      const nextPayload = {
        ...snapshot.payload,
        status: 'DONE' as const,
        done_at: new Date().toISOString(),
        done_by: currentUser,
      };
      await updatePlanningReport(snapshot.report_id, {
        breakdown_json: JSON.stringify(nextPayload),
      });
      await loadSnapshots();
      alert('Plan marked Done. Future scheduling now excludes it.');
    } catch (error) {
      console.error('Failed to mark manufacturing scheduling snapshot done:', error);
      alert(`Failed to mark plan Done. ${readErrorMessage(error)}`);
    } finally {
      setSnapshotActionId(null);
    }
  };

  const saveDisabled =
    Boolean(isReadOnly) ||
    isSavingSnapshot ||
    !draftHasValues ||
    calculation.missingBomSkuIds.length > 0;

  if (products.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-slate-400 border-2 border-dashed border-slate-200 rounded-xl min-h-[400px]">
        <CalendarRange className="w-12 h-12 mb-4 text-slate-300" />
        <p>No finished products available for scheduling.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-slate-50 border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full bg-indigo-100 px-3 py-1 text-xs font-black uppercase tracking-widest text-indigo-700">
                <CalendarRange className="w-3.5 h-3.5" />
                Scheduling (Mid Term)
              </span>
              <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">
                Simulation only. No inventory ledger writes.
              </span>
              {activeSnapshots.length > 0 && (
                <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">
                  {activeSnapshots.length} saved plan{activeSnapshots.length === 1 ? '' : 's'} included in baseline
                </span>
              )}
            </div>
            <div>
              <h3 className="text-xl font-black text-slate-900">Scheduling (Mid Term)</h3>
              <p className="text-sm text-slate-600">
                Week starts run from <span className="font-semibold">{formatDateLabel(weeks[0]?.startDate || '')}</span> to{' '}
                <span className="font-semibold">{formatDateLabel(weeks[weeks.length - 1]?.startDate || '')}</span>.
                Forecast stays manual on this page; production stays editable.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleResetDraft}
              disabled={isSavingSnapshot}
              className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4 mr-2" />
              Reset Draft
            </button>
            <button
              onClick={handleSaveSnapshot}
              disabled={saveDisabled}
              className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {isSavingSnapshot ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
              Save Plan Snapshot
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 xl:grid-cols-5 gap-3 mt-5">
          <div className="rounded-xl bg-white border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Draft forecast</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{formatQuantity(calculation.summary.totalDraftForecast)}</div>
            <div className="text-xs text-slate-500">Finished product units across the horizon</div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Draft production</div>
            <div className="text-2xl font-black text-indigo-700 mt-1">{formatQuantity(calculation.summary.totalDraftProduction)}</div>
            <div className="text-xs text-slate-500">Editable simulated production total</div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Committed saved plans</div>
            <div className="text-2xl font-black text-sky-700 mt-1">{formatQuantity(calculation.summary.totalCommittedProduction)}</div>
            <div className="text-xs text-slate-500">Saved production still counted until marked Done</div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Projected material gaps</div>
            <div className={`text-2xl font-black mt-1 ${calculation.summary.negativeMaterialCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
              {calculation.summary.negativeMaterialCount}
            </div>
            <div className="text-xs text-slate-500">Negative remaining material balances after the plan</div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Draft material cost</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{formatCurrency(calculation.summary.draftMaterialCost)}</div>
            <div className="text-xs text-slate-500">Current draft only, using latest available component costs</div>
          </div>
        </div>

        {validationMessages.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="space-y-1">
                {validationMessages.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </div>
            </div>
          </div>
        )}

        {(calculation.summary.shortageSkuCount > 0 || calculation.summary.atRiskMaterialCount > 0) && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {calculation.summary.shortageSkuCount > 0 && (
              <p>{calculation.summary.shortageSkuCount} product row{calculation.summary.shortageSkuCount === 1 ? '' : 's'} still end negative in the current draft.</p>
            )}
            {calculation.summary.atRiskMaterialCount > 0 && (
              <p>{calculation.summary.atRiskMaterialCount} material line{calculation.summary.atRiskMaterialCount === 1 ? '' : 's'} show weekly low-stock or shortage risk.</p>
            )}
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h4 className="text-base font-black text-slate-900">Saved plan snapshots</h4>
            <p className="text-sm text-slate-500">Saved plans remain in planning calculations until marked Done. Done only updates planning status.</p>
          </div>
          <button
            onClick={() => void loadSnapshots()}
            disabled={isLoadingSnapshots}
            className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            {isLoadingSnapshots ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCcw className="w-4 h-4 mr-2" />}
            Refresh
          </button>
        </div>

        {snapshotError && (
          <div className="px-5 pt-4">
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              Failed to load saved snapshots. {snapshotError}
            </div>
          </div>
        )}

        <div className="p-5">
          {isLoadingSnapshots ? (
            <div className="h-32 flex items-center justify-center text-slate-500">
              <Loader2 className="w-5 h-5 mr-2 animate-spin" />
              Loading saved plan snapshots...
            </div>
          ) : savedSnapshots.length === 0 ? (
            <div className="h-32 flex items-center justify-center rounded-xl border-2 border-dashed border-slate-200 text-slate-400">
              No scheduling snapshots saved yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {savedSnapshots.map((snapshot) => {
                const isDone = snapshot.status === 'DONE';
                const isActing = snapshotActionId === snapshot.report_id;
                return (
                  <div
                    key={snapshot.report_id}
                    className={`rounded-2xl border p-4 ${isDone ? 'border-slate-200 bg-slate-50/80' : 'border-sky-200 bg-sky-50/60'}`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-widest ${isDone ? 'bg-slate-200 text-slate-700' : 'bg-sky-100 text-sky-700'}`}>
                            {snapshot.status}
                          </span>
                          <span className="text-xs text-slate-500">{snapshot.report_id}</span>
                        </div>
                        <h5 className="font-black text-slate-900">{snapshot.product_name}</h5>
                        <p className="text-sm text-slate-500">
                          Saved by <span className="font-semibold text-slate-700">{snapshot.created_by || 'Unknown user'}</span> on{' '}
                          <span className="font-semibold text-slate-700">{formatSnapshotLabel(snapshot.created_at)}</span>
                        </p>
                        {snapshot.payload.done_at && (
                          <p className="text-xs text-slate-500">
                            Done on {formatSnapshotLabel(snapshot.payload.done_at)} by {snapshot.payload.done_by || 'Unknown user'}
                          </p>
                        )}
                      </div>

                      {!isDone && !isReadOnly && (
                        <button
                          onClick={() => void handleMarkDone(snapshot)}
                          disabled={isActing}
                          className="inline-flex items-center justify-center rounded-xl border border-emerald-300 bg-white px-3 py-2 text-sm font-bold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
                        >
                          {isActing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
                          Done
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
                      <div className="rounded-xl bg-white border border-slate-200 p-3">
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Forecast</div>
                        <div className="text-lg font-black text-slate-900">{formatQuantity(snapshot.payload.summary.total_forecast)}</div>
                      </div>
                      <div className="rounded-xl bg-white border border-slate-200 p-3">
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Production</div>
                        <div className="text-lg font-black text-indigo-700">{formatQuantity(snapshot.payload.summary.total_production)}</div>
                      </div>
                      <div className="rounded-xl bg-white border border-slate-200 p-3">
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Material gaps</div>
                        <div className={`text-lg font-black ${snapshot.payload.summary.negative_materials > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                          {snapshot.payload.summary.negative_materials}
                        </div>
                      </div>
                      <div className="rounded-xl bg-white border border-slate-200 p-3">
                        <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Material cost</div>
                        <div className="text-lg font-black text-slate-900">{formatCurrency(snapshot.payload.summary.total_material_cost)}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h4 className="text-base font-black text-slate-900">Weekly production plan</h4>
            <p className="text-sm text-slate-500">Current stock is read-only from backend. Forecast is manual. Plan input overrides the suggested production when needed.</p>
          </div>
          <div className="relative w-full lg:w-72">
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-700 shadow-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              placeholder="Search SKU or product name"
            />
          </div>
        </div>

        {visibleProductRows.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-slate-400">No products match the current search.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[1680px] w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-500 min-w-[280px]">Product</th>
                  <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-500 text-right min-w-[120px]">Current stock</th>
                  <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-500 text-right min-w-[120px]">Draft total</th>
                  {weeks.map((week) => (
                    <th key={week.startDate} className="px-3 py-3 text-[10px] font-black uppercase tracking-widest text-slate-500 min-w-[180px] border-l border-slate-200">
                      <div className="flex items-center gap-2">
                        <Clock3 className="w-3 h-3" />
                        Week of {formatDateLabel(week.startDate)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleProductRows.map((row) => (
                  <tr key={row.sku_id} className="align-top">
                    <td className="px-4 py-4">
                      <div className="space-y-2">
                        <div className="font-black text-slate-900">{row.sku_name}</div>
                        <div className="text-xs text-slate-500">{row.sku_id} • {row.family || 'Unclassified'}</div>
                        <div className="flex flex-wrap gap-2">
                          {!row.hasBom && (
                            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-red-700">
                              No formulation
                            </span>
                          )}
                          {row.totalCommittedProduction > 0 && (
                            <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-sky-700">
                              Saved plan baseline active
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="font-black text-slate-900">{formatQuantity(row.currentStock)}</div>
                      <div className="text-xs text-slate-500">{row.unit}</div>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="font-black text-indigo-700">{formatQuantity(row.totalDraftProduction)}</div>
                      <div className="text-xs text-slate-500">Forecast {formatQuantity(row.totalDraftForecast)}</div>
                      <div className={`text-xs ${row.endingStock < 0 ? 'text-red-600 font-bold' : 'text-slate-500'}`}>
                        End {formatQuantity(row.endingStock)}
                      </div>
                    </td>
                    {row.cells.map((cell) => {
                      const cellKey = makeManufacturingSchedulingCellKey(row.sku_id, cell.weekStart);
                      const endNegative = cell.endingStock < 0;
                      const hasCommittedPlan = cell.committedForecast > 0 || cell.committedProduction > 0;
                      const cardTone = endNegative
                        ? 'border-red-200 bg-red-50/70'
                        : cell.plannedProduction > 0
                          ? 'border-indigo-200 bg-indigo-50/60'
                          : 'border-slate-200 bg-slate-50/70';
                      return (
                        <td key={cell.weekStart} className="px-3 py-3 border-l border-slate-100">
                          <div className={`rounded-xl border p-3 space-y-2 ${cardTone}`}>
                            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-500">
                              <span>Forecast</span>
                              <span>{row.unit}</span>
                            </div>
                            <input
                              type="number"
                              min="0"
                              step="0.1"
                              value={forecastInputsByCell[cellKey] ?? ''}
                              onChange={(event) =>
                                handleCellInputChange(setForecastInputsByCell, row.sku_id, cell.weekStart, event.target.value)
                              }
                              disabled={isReadOnly}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
                              placeholder="0"
                            />

                            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-500">
                              <span>Plan</span>
                              <span>{productionInputsByCell[cellKey] ? 'Manual' : 'Auto'}</span>
                            </div>
                            <input
                              type="number"
                              min="0"
                              step="0.1"
                              value={productionInputsByCell[cellKey] ?? ''}
                              onChange={(event) =>
                                handleCellInputChange(setProductionInputsByCell, row.sku_id, cell.weekStart, event.target.value)
                              }
                              disabled={isReadOnly}
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-100"
                              placeholder={String(cell.suggestedProduction || 0)}
                            />

                            <div className="grid grid-cols-2 gap-2 text-[11px]">
                              <div className="rounded-lg bg-white/70 px-2 py-1 text-slate-600">
                                <div className="uppercase tracking-widest text-[9px] font-black text-slate-400">Start</div>
                                <div className="font-bold">{formatQuantity(cell.startingStock)}</div>
                              </div>
                              <div className={`rounded-lg px-2 py-1 ${endNegative ? 'bg-red-100 text-red-700' : 'bg-white/70 text-slate-600'}`}>
                                <div className="uppercase tracking-widest text-[9px] font-black text-slate-400">End</div>
                                <div className="font-bold">{formatQuantity(cell.endingStock)}</div>
                              </div>
                            </div>

                            <div className="text-[11px] text-slate-600">
                              Suggested: <span className="font-bold text-indigo-700">{formatQuantity(cell.suggestedProduction)}</span>
                            </div>

                            {hasCommittedPlan && (
                              <div className="text-[11px] text-sky-700">
                                Saved baseline: +{formatQuantity(cell.committedProduction)} / -{formatQuantity(cell.committedForecast)}
                              </div>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h4 className="text-base font-black text-slate-900">Material impact summary</h4>
          <p className="text-sm text-slate-500">Required ingredients and consumables come from backend formulation and consumable lines only. Remaining stock is simulated, not posted.</p>
        </div>

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 px-5 pt-5">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Ingredients</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{calculation.summary.ingredientLineCount}</div>
            <div className="text-xs text-slate-500">{formatQuantity(calculation.summary.ingredientRequired)} total required</div>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Consumables</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{calculation.summary.consumableLineCount}</div>
            <div className="text-xs text-slate-500">{formatQuantity(calculation.summary.consumableRequired)} total required</div>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Negative balances</div>
            <div className={`text-2xl font-black mt-1 ${calculation.summary.negativeMaterialCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
              {calculation.summary.negativeMaterialCount}
            </div>
            <div className="text-xs text-slate-500">Materials projected below zero</div>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">At risk by week</div>
            <div className="text-2xl font-black text-amber-700 mt-1">{calculation.summary.atRiskMaterialCount}</div>
            <div className="text-xs text-slate-500">Low stock or shortage visibility in the heat map</div>
          </div>
        </div>

        {calculation.materialRows.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-slate-400 px-5">
            Add forecast or production values to simulate material impact.
          </div>
        ) : (
          <div className="p-5">
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="min-w-[980px] w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 text-left text-[10px] font-black uppercase tracking-widest text-slate-500">Material</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">On hand</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">Saved plans</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">This draft</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">Total required</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">Remaining</th>
                    <th className="px-4 py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-500">Material cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {calculation.materialRows.map((row) => (
                    <tr key={row.component_id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{row.component_name}</div>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-widest ${row.materialGroup === 'INGREDIENT' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                            {row.materialGroup}
                          </span>
                          <span className="text-xs text-slate-500">{row.component_id} • {row.componentType}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">
                        {formatQuantity(row.onHand)} {row.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sky-700">
                        {formatQuantity(row.committedRequired)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-indigo-700">
                        {formatQuantity(row.draftRequired)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">
                        {formatQuantity(row.totalRequired)}
                      </td>
                      <td className={`px-4 py-3 text-right font-mono font-bold ${row.remainingAfterPlan < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                        {formatQuantity(row.remainingAfterPlan)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">
                        {row.totalCost > 0 ? formatCurrency(row.totalCost) : '£0.00'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h4 className="text-base font-black text-slate-900">Material heat map</h4>
          <p className="text-sm text-slate-500">Each cell shows projected remaining stock after that week’s combined saved and draft plan.</p>
        </div>

        {calculation.materialRows.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-slate-400 px-5">
            Material heat map will appear once the plan has production to simulate.
          </div>
        ) : (
          <div className="overflow-x-auto p-5">
            <table className="min-w-[1240px] w-full text-sm">
              <thead className="bg-slate-50 border border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left text-[10px] font-black uppercase tracking-widest text-slate-500 min-w-[300px]">Material</th>
                  {weeks.map((week) => (
                    <th key={week.startDate} className="px-3 py-3 text-left text-[10px] font-black uppercase tracking-widest text-slate-500 border-l border-slate-200 min-w-[150px]">
                      Week of {formatDateLabel(week.startDate)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="border-x border-b border-slate-200 divide-y divide-slate-100">
                {calculation.materialRows.map((row) => (
                  <tr key={row.component_id}>
                    <td className="px-4 py-4">
                      <div className="font-bold text-slate-900">{row.component_name}</div>
                      <div className="text-xs text-slate-500">{row.component_id} • {row.unit}</div>
                    </td>
                    {row.cells.map((cell) => {
                      const tone =
                        cell.risk === 'HIGH'
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : cell.risk === 'MEDIUM'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800';
                      return (
                        <td key={cell.weekStart} className="px-3 py-3 border-l border-slate-100">
                          <div className={`rounded-xl border px-3 py-3 ${tone}`} title={`Required ${formatQuantity(cell.required)} · Remaining ${formatQuantity(cell.remaining)}`}>
                            <div className="text-[10px] font-black uppercase tracking-widest opacity-80">Remaining</div>
                            <div className="text-base font-black mt-1">{formatQuantity(cell.remaining)}</div>
                            <div className="text-[11px] mt-1">Req {formatQuantity(cell.required)}</div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
