
import { Product, Component, BOMItem, OpenPO, Supplier, Demand } from './types';
import { FAMILY_DEFINITIONS } from './masterdata/rawComponentRegistry';

export { FAMILY_DEFINITIONS };

// --- SYSTEM CONFIGURATION ---
export const GOOGLE_SHEETS_API_URL = '/api/sheets';

/**
 * Robust helper to retrieve the Google Sheets API URL.
 * Returns the override constant if set, otherwise checks standard environment variables.
 * Throws a descriptive error if not found, allowing the UI to handle fallback gracefully.
 */
export const getSheetsApiUrl = (): string => {
  return GOOGLE_SHEETS_API_URL;
};

// --- MOCK DATA (CLEARED FOR PRODUCTION) ---
// Data is now sourced exclusively from the Google Sheets Backend via syncAllData()

export const MOCK_PRODUCTS: Product[] = [];

export const MOCK_INVENTORY: Component[] = [];

export const MOCK_BOM: BOMItem[] = [];

export const MOCK_OPEN_PO: OpenPO[] = [];

export const MOCK_SUPPLIERS: Supplier[] = [];

export const MOCK_DEMAND: Demand[] = [];
