import { z } from 'zod';
import { InventoryTransaction } from '../types';
import { normalizeLedgerTransactionTimes, resolveLedgerAuditTime, resolveLedgerEventTime } from './ledgerTime';

const coerceOptionalTrimmedString = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return undefined;
  return String(value).trim();
}, z.string().optional());

function toRequiredString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function toOptionalString(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  return String(value).trim();
}

const TransactionSchema = z.object({
  id: z.preprocess((value) => {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }, z.string().min(1)),
  type: z.enum(['IN', 'OUT']),
  category: z.enum(['COMPONENT', 'PRODUCT']),
  itemId: z.preprocess((value) => {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }, z.string().min(1)),
  quantity: z.coerce.number(),
  unit: z.preprocess((value) => {
    if (value === null || value === undefined) return '';
    return String(value);
  }, z.string()),
  location: z.preprocess((value) => {
    if (value === null || value === undefined) return '';
    return String(value);
  }, z.string()),
  itemName: coerceOptionalTrimmedString,
  supplier: coerceOptionalTrimmedString,
  unitCost: z.preprocess((value) => {
    if (value === null || value === undefined || value === '') return undefined;
    return value;
  }, z.coerce.number().optional()),
  unitSalePrice: z.preprocess((value) => {
    if (value === null || value === undefined || value === '') return undefined;
    return value;
  }, z.coerce.number().optional()),
  batchNumber: coerceOptionalTrimmedString,
  reason: coerceOptionalTrimmedString,
  notes: coerceOptionalTrimmedString,
  reference: coerceOptionalTrimmedString,
  user: coerceOptionalTrimmedString,
  updatedBy: coerceOptionalTrimmedString,
  editReason: coerceOptionalTrimmedString,
  sourceTab: coerceOptionalTrimmedString,
  updatedAt: coerceOptionalTrimmedString,
  createdAt: coerceOptionalTrimmedString,
}).passthrough();

export function validateAndNormalizeTransactions(rows: unknown[]): InventoryTransaction[] {
  if (!Array.isArray(rows)) return [];

  return rows.map((row, index) => {
      const parsed = TransactionSchema.safeParse(row);
      if (parsed.success) {
        return normalizeLedgerTransactionTimes(parsed.data as InventoryTransaction);
      }

      // Keep sync resilient without dropping rows: coerce only id-like fields and pass through the rest.
      const fallback = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
      console.warn('Malformed inventory transaction row kept with id-field coercion', {
        index,
        issues: parsed.error.issues
      });
      const fallbackTx = {
        ...(fallback as any),
        id: toRequiredString(fallback.id),
        itemId: toRequiredString(fallback.itemId),
        batchNumber: toOptionalString(fallback.batchNumber),
      } as InventoryTransaction;

      // createdAt = business event time; updatedAt = audit only.
      fallbackTx.createdAt = resolveLedgerEventTime(fallbackTx);
      fallbackTx.updatedAt = resolveLedgerAuditTime(fallbackTx);
      return normalizeLedgerTransactionTimes(fallbackTx);
    }) as InventoryTransaction[];
}
