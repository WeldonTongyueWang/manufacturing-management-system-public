import { INVENTORY_LEDGER_WRITE_KEYS } from './sheetsSchema';

const LEDGER_WRITE_ALLOWED_KEY_SET = new Set<string>(INVENTORY_LEDGER_WRITE_KEYS as readonly string[]);

const isDev = (): boolean =>
  typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.DEV);

const isMeaningfulValue = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

const normalizeUpper = (value: unknown): string => String(value || '').toUpperCase();

export const sanitizeLedgerWritePayload = <T extends Record<string, any>>(
  payload: T,
  source = 'Ledger Write Guard'
): T => {
  if (!payload || typeof payload !== 'object') return payload;

  const sanitized: Record<string, any> = {};
  const blockedKeys: string[] = [];

  Object.keys(payload).forEach((key) => {
    if (LEDGER_WRITE_ALLOWED_KEY_SET.has(key)) {
      sanitized[key] = payload[key];
    } else {
      blockedKeys.push(key);
    }
  });

  const category = normalizeUpper(sanitized.category);
  const type = normalizeUpper(sanitized.type);

  // Enforce directional pricing policy inside canonical schema.
  if (isMeaningfulValue(sanitized.unitSalePrice) && !(category === 'PRODUCT' && type === 'OUT')) {
    delete sanitized.unitSalePrice;
    blockedKeys.push('unitSalePrice');
  }

  if (isMeaningfulValue(sanitized.unitCost) && category === 'PRODUCT' && type === 'OUT') {
    delete sanitized.unitCost;
    blockedKeys.push('unitCost');
  }

  if (isDev() && blockedKeys.length > 0) {
    const uniqueKeys = Array.from(new Set(blockedKeys));
    console.warn(`[${source}] Stripped non-canonical ledger key(s): ${uniqueKeys.join(', ')}`);
  }

  return sanitized as T;
};

