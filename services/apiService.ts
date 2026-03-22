
import { 
  Product, Component, BOMItem, InventoryTransaction, 
  IngredientBatch, ProductBatch, MaterialPreparationSheet 
} from '../types';
import { sanitizeLedgerWritePayload } from './ledgerWriteContract';

/**
 * Service to interact with Google Sheets via a Google Apps Script Web App.
 * Assumes a Web App URL is provided in Settings.
 */
export class GoogleSheetsService {
  private apiUrl: string;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl;
  }

  private async request(action: string, payload?: any) {
    if (!this.apiUrl) return null;
    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        mode: 'no-cors', // Apps Script often requires no-cors for simple deployments or specialized headers
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, ...payload }),
      });
      // Note: 'no-cors' responses are opaque. For a robust production app, 
      // use a proper CORS-enabled proxy or 'cors' mode with specific Apps Script settings.
      // Assuming a standard 'cors' capable deployment for data retrieval:
      if (response.type === 'opaque') return null; 
      return await response.json();
    } catch (error) {
      console.error(`API Error [${action}]:`, error);
      throw error;
    }
  }

  // Use a different method for GET if using 'cors' mode on Apps Script
  private async get(action: string) {
    if (!this.apiUrl) return null;
    try {
      const url = new URL(this.apiUrl);
      url.searchParams.append('action', action);
      const response = await fetch(url.toString());
      return await response.json();
    } catch (error) {
      console.error(`API Error [GET ${action}]:`, error);
      return null;
    }
  }

  async getAllData() {
    return await this.get('sync_all');
  }

  private normalizeLedgerPricing(tx: InventoryTransaction): InventoryTransaction {
    return sanitizeLedgerWritePayload({ ...(tx as any) }, 'Ledger Write Guard');
  }

  async recordTransaction(tx: InventoryTransaction) {
    return await this.request('add_transaction', { transaction: this.normalizeLedgerPricing(tx) });
  }

  async updateItemMaster(item: Component) {
    return await this.request('update_item', { item });
  }

  async updateProductMaster(product: Product) {
    return await this.request('update_product', { product });
  }

  async saveRecipe(bom: BOMItem[]) {
      return await this.request('save_recipe', { bom });
  }

  async saveMPS(mps: MaterialPreparationSheet) {
      return await this.request('save_document', { docType: 'prep_sheet', data: mps });
  }
}
