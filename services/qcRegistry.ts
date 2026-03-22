
import { QCParameter, QCTemplate } from '../types';

/**
 * Product-specific QC Templates.
 * In a production system, these would be managed via Master Data.
 * Currently keyed by Product Family or SKU ID prefix.
 */
export const QC_TEMPLATES: Record<string, QCTemplate> = {
  // Default template for general chemicals/blends
  'DEFAULT': {
    id: 'TPL-GEN-01',
    name: 'General Product Specification',
    parameters: [
      { id: 'appearance', label: 'Appearance', target: 'Homogeneous Powder/Liquid', type: 'text' },
      { id: 'color', label: 'Color', target: 'Match to Standard', type: 'text' },
      { id: 'ph', label: 'pH (1% solution)', target: '6.5 - 8.5', type: 'number' },
      { id: 'moisture', label: 'Moisture / LOD (%)', target: '< 2.0%', type: 'number' }
    ]
  },
  // Specific template for Sludgezap/Bacteria products
  'SLZ': {
    id: 'TPL-SLZ-01',
    name: 'Sludgezap Microbiological Spec',
    parameters: [
      { id: 'cfu_g', label: 'Total CFU/g', target: '> 1.0 x 10^9', type: 'text' },
      { id: 'entero', label: 'Enterobacteriaceae', target: 'Absent in 1g', type: 'text' },
      { id: 'yeast_mold', label: 'Yeast & Mold', target: '< 100 CFU/g', type: 'text' },
      { id: 'ph', label: 'pH (1% solution)', target: '7.0 - 8.0', type: 'number' },
      { id: 'solubility', label: 'Solubility Check', target: 'Pass', type: 'choice', options: ['Pass', 'Fail'] }
    ]
  },
  // Template for Scalezap
  'SCZ': {
    id: 'TPL-SCZ-01',
    name: 'Scalezap Acidic Spec',
    parameters: [
      { id: 'ph', label: 'pH (1% solution)', target: '1.5 - 2.5', type: 'number' },
      { id: 'solubility', label: 'Solubility Check', target: 'Pass', type: 'choice', options: ['Pass', 'Fail'] },
      { id: 'density', label: 'Bulk Density (g/cm3)', target: '0.8 - 1.0', type: 'number' }
    ]
  }
};

/**
 * Resolves the correct QC template for a given SKU.
 */
export const getTemplateForSku = (skuId: string): QCTemplate => {
  if (skuId.includes('SLZ')) return QC_TEMPLATES['SLZ'];
  if (skuId.includes('SCZ')) return QC_TEMPLATES['SCZ'];
  return QC_TEMPLATES['DEFAULT'];
};
