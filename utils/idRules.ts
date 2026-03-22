/**
 * PROTECTED MASTER DATA BOUNDARY - FINISHED PRODUCT SKU LOGIC
 * 
 * Hard Rules:
 * 1) This file is READ-ONLY for all operational modules.
 * 2) Changes require a "MASTERDATA CHANGE REQUEST" protocol.
 */

import { SKU_PREFIX } from '../masterdata/rawComponentRegistry';
import { 
  suggestFinishedProductSkuId, 
  buildFinishedProductSkuId,
  normalizeFormatVariant,
  normalizeVersion,
  FinishedProductSkuInput,
  FinishedProductSkuCategoryOptions
} from '../masterdata/finishedProductSkuRules';

/**
 * Re-export all naming logic for centralized access.
 * Raw Component rules remain in componentIdRules.ts and are unaffected.
 */
export { 
  suggestFinishedProductSkuId, 
  buildFinishedProductSkuId,
  normalizeFormatVariant,
  normalizeVersion,
  FinishedProductSkuCategoryOptions 
};

// Maintain compatibility for the existing type name used in the UI
export type SkuIdInput = FinishedProductSkuInput;

/**
 * Generates a unique SKU ID based on family, category, and variant.
 * Updated to use the centralized Finished Product SKU naming engine.
 * 
 * Behavior for Raw Components (via componentIdRules.ts) is strictly preserved 
 * as that logic does not reside in or depend on this file.
 */
export function generateSkuId(input: SkuIdInput, existingIds: string[]): string {
  // If a specific version is provided (manual override), we respect the 
  // normalization rules and build the ID string directly.
  if (input.version) {
    return buildFinishedProductSkuId(input);
  }

  // Otherwise, use the suggestion engine to find the next available version 
  // and ensure uniqueness against the current products list.
  return suggestFinishedProductSkuId(input, existingIds);
}