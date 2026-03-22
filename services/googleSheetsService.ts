
import { 
  Product, Component, BOMItem, InventoryTransaction, 
  IngredientBatch, ProductBatch, MaterialPreparationSheet 
} from '../types';
import { sanitizeLedgerWritePayload } from './ledgerWriteContract';
import { COMPONENT_KEYS } from './sheetsSchema';

/**
 * Service to interact with Google Sheets via a Google Apps Script Web App.
 */
export class GoogleSheetsService {
  private baseUrl: string;

  constructor(apiUrl: string) {
    this.baseUrl = apiUrl;
  }

  private async request(method: string, path: string, body?: any) {
    if (!this.baseUrl) return null;
    try {
      // GAS doesn't support real PUT/DELETE verbs easily in web apps, 
      // so we use POST with an internal method indicator if needed, 
      // but here we'll use POST for all writes as requested.
      const url = new URL(this.baseUrl);
      url.searchParams.append('path', path);
      url.searchParams.append('method', method);

      const response = await fetch(url.toString(), {
        method: 'POST', // Always POST for body-carrying requests to GAS
        headers: {
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      
      if (!response.ok) {
        const err = await response.text();
        throw new Error(err || `Network response was not ok: ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error(`API Error [${method} ${path}]:`, error);
      throw error;
    }
  }

  private async get(path: string) {
    if (!this.baseUrl) return null;
    try {
      const url = new URL(this.baseUrl);
      url.searchParams.append('path', path);
      url.searchParams.append('method', 'GET');
      
      const response = await fetch(url.toString());
      if (!response.ok) return null;
      return await response.json();
    } catch (error) {
      console.error(`API Error [GET ${path}]:`, error);
      return null;
    }
  }

  private sanitizeItemsMasterPayload(item: Partial<Component>) {
    const allowed = new Set<string>(COMPONENT_KEYS as readonly string[]);
    const sanitized: Record<string, any> = {};
    Object.entries((item || {}) as Record<string, any>).forEach(([key, value]) => {
      if (allowed.has(key)) sanitized[key] = value;
    });
    return sanitized;
  }

  // --- Endpoints ---

  async getAllData() {
    return await this.get('/sync_all');
  }

  async getItems() {
    return await this.get('/items_master');
  }

  async createItem(item: Partial<Component>) {
    return await this.request('POST', '/items_master', this.sanitizeItemsMasterPayload(item));
  }

  async updateItem(id: string, item: Partial<Component>) {
    return await this.request('PUT', `/items_master/${id}`, this.sanitizeItemsMasterPayload(item));
  }

  async getLedger() {
    return await this.get('/inventory_ledger');
  }

  private normalizeLedgerPricing(tx: InventoryTransaction): InventoryTransaction {
    return sanitizeLedgerWritePayload({ ...(tx as any) }, 'Ledger Write Guard');
  }

  async recordTransaction(tx: InventoryTransaction) {
    return await this.request('POST', '/inventory_ledger', this.normalizeLedgerPricing(tx));
  }

  async adjustTransaction(txnId: string, adjustment: any) {
    return await this.request('POST', '/inventory_adjustment', { txnId, ...adjustment });
  }

  async getProducts() {
    return await this.get('/products_master');
  }

  async createProduct(product: Partial<Product>) {
    return await this.request('POST', '/products_master', product);
  }

  async saveMPS(mps: MaterialPreparationSheet) {
    return await this.request('POST', '/documents', { docType: 'prep_sheet', ...mps });
  }

  async getDocuments() {
    return await this.get('/documents');
  }
}
