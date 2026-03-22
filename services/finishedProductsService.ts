import { Product, BOMItem } from '../types';
import { getBomLinesForSkuVariant } from './bomVariants';

/**
 * FINISHED PRODUCTS DATA ACCESS SERVICE
 * 
 * This module provides standardized selectors and filtering logic for interacting 
 * with Finished Product data. These are intended to be consumed by other 
 * operational modules like Inventory, Planning, and Batch Records.
 */

/**
 * Returns a filtered list of active (non-archived) Finished Products.
 * Excludes categories marked as 'Archived' and ensures the items are actual products.
 * 
 * @param allProducts The complete products array from master state.
 */
export const getFinishedProducts = (allProducts: Product[]): Product[] => {
  return allProducts.filter(p => 
    p.category && 
    !p.category.toLowerCase().includes('archived') && 
    (p.category.toLowerCase().includes('product') || p.category.toLowerCase().includes('dispensing'))
  );
};

/**
 * Retrieves a single Finished Product by its immutable SKU ID.
 * 
 * @param allProducts The complete products array from master state.
 * @param skuId The specific SKU ID to look up.
 */
export const getFinishedProductBySkuId = (allProducts: Product[], skuId: string): Product | undefined => {
  if (!skuId) return undefined;
  return allProducts.find(p => p.sku_id === skuId);
};

/**
 * Retrieves and sorts the Bill of Materials (BOM) for a specific Finished Product.
 * Returns an array of recipe lines ordered by the 'line_order' attribute.
 * 
 * @param allBomItems The complete recipe/BOM array from master state.
 * @param skuId The SKU ID of the product whose recipe is being retrieved.
 */
export const getFinishedProductRecipe = (allBomItems: BOMItem[], skuId: string, bomVariantId?: string): BOMItem[] => {
  if (!skuId) return [];

  return getBomLinesForSkuVariant(allBomItems, skuId, bomVariantId);
};
