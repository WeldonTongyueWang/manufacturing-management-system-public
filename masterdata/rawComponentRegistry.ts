
/**
 * PROTECTED MASTER DATA BOUNDARY - RAW COMPONENT REGISTRY
 * 
 * Hard Rules:
 * 1) This file is READ-ONLY for all operational modules.
 * 2) Changes require a "MASTERDATA CHANGE REQUEST" protocol.
 * 3) This registry is the single source of truth for component naming and classification.
 */

import { ComponentType } from '../types';

export interface CategoryOption {
  code: string;
  label: string;
}

export interface RawTypeConfig {
  prefix: string;
  categoryOptions: CategoryOption[];
  subcategoryLabel: string;
  subcategoryOptions: string[];
  defaultUnitOptions: string[];
}

export interface NamingRule {
  prefix: string;
  structure: string;
  sequenceScope: 'PER_PREFIX' | 'GLOBAL' | 'FROM_FAMILY_DEFINITIONS' | 'FROM_CONSUMABLE_DEFINITIONS' | 'FIXED';
  abbrStrategy: 'FROM_NAME_3LETTER' | 'FROM_CODELIST' | 'FROM_FAMILY_DEFINITIONS' | 'FROM_KEYWORD_MAP' | 'FROM_CONSUMABLE_DEFINITIONS' | 'MAPPED';
  slugify: {
    uppercase: boolean;
    stripNonAlphanumeric: boolean;
  };
}

// Global SKU Prefix
export const SKU_PREFIX = 'PRT';

export const FAMILY_DEFINITIONS = [
  { code: '000', abbr: 'PLN', name: '00 Plain' },
  { code: '001', abbr: 'SLZ', name: '01 SLUDGEZAP' },
  { code: '002', abbr: 'URZ', name: '02 URIZAP' },
  { code: '006', abbr: 'SCZ', name: '06 SCALEZAP' },
  { code: '007', abbr: 'STR', name: '07 STRUVITE REMOVER' },
  { code: '008', abbr: 'MDZ', name: '08 MOULDZAP' },
  { code: '009', abbr: 'URD', name: '09 URIZAP DAILY' },
  { code: '011', abbr: 'DRZ', name: '11 DRAINZAP' },
  { code: '012', abbr: 'SCT', name: '12 SCALEZAP 360º' },
  { code: '013', abbr: 'TLC', name: '13 TOILET CLEANER' },
  { code: '014', abbr: 'MPC', name: '14 MULTI-PURPOSE CLEANER' },
  { code: '015', abbr: 'URS', name: '15 URIZAP SHOCK' },
  { code: '016', abbr: 'MDR', name: '16 MOULD REMOVER' },
  { code: '017', abbr: 'SCS', name: '17 SCALEZAP SHOT' },
  { code: '018', abbr: 'FGB', name: '18 FOGBLOCK' },
  { code: '019', abbr: 'FGZ', name: '19 FOGZAP' },
  { code: '020', abbr: 'SZR', name: '20 SUDZERO' },
];

export const CONSUMABLE_DEFINITIONS = [
  { code: '001', abbr: 'BAG', name: 'PE BAGS' },
  { code: '002', abbr: 'TAP', name: 'TAPES' },
  { code: '003', abbr: 'FLM', name: 'WRAPPING FILMS' },
  { code: '004', abbr: 'FOB', name: 'FOIL BAG' },
];

export const DISPENSING_CORE_MAP: Record<string, string> = {
  'Bottles': '001BOT',
  'Bottle head': '002BTH',
  'Scoops': '003SCP',
  'Funnels': '004FNL'
};

export const PALLET_LOGISTICS_CORE_MAP: Record<string, string> = {
  'Pallet': '001PAL',
  'Pallet Pad': '002PDD'
};

export const NAMING_RULES: Record<ComponentType, NamingRule> = {
  'INGREDIENT': {
    prefix: 'IGD',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'PER_PREFIX',
    abbrStrategy: 'FROM_NAME_3LETTER',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'PRIMARY_PACKAGING': {
    prefix: 'PRM',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'FROM_FAMILY_DEFINITIONS',
    abbrStrategy: 'FROM_FAMILY_DEFINITIONS',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'SECONDARY_PACKAGING': {
    prefix: 'SEC',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'PER_PREFIX',
    abbrStrategy: 'FROM_KEYWORD_MAP',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'CONSUMABLE': {
    prefix: 'CSB',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'FROM_CONSUMABLE_DEFINITIONS',
    abbrStrategy: 'FROM_CONSUMABLE_DEFINITIONS',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'LABEL': {
    prefix: 'LBL',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'FROM_FAMILY_DEFINITIONS',
    abbrStrategy: 'FROM_FAMILY_DEFINITIONS',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'DISPENSING': {
    prefix: 'DPS',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'FIXED',
    abbrStrategy: 'MAPPED',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'PALLET_LOGISTICS': {
    prefix: 'PAL',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'FIXED',
    abbrStrategy: 'MAPPED',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  },
  'PALLET': {
    prefix: 'PAL',
    structure: '<Prefix>-<Sequence><Abbr/Code>-<Category>-<Subcategory>-<Version>',
    sequenceScope: 'PER_PREFIX',
    abbrStrategy: 'FROM_KEYWORD_MAP',
    slugify: { uppercase: true, stripNonAlphanumeric: true }
  }
};

export const RAW_COMPONENT_REGISTRY: Record<ComponentType, RawTypeConfig> = {
  'INGREDIENT': {
    prefix: 'IGD',
    categoryOptions: [
      { code: '01', label: 'storage room' },
      { code: '02', label: 'lab based' },
      { code: '03', label: 'cold room based' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['kg', 'L', 'g', 'ml'],
    defaultUnitOptions: ['kg', 'g', 'L', 'ml']
  },
  'PRIMARY_PACKAGING': {
    prefix: 'PRM',
    categoryOptions: [
      { code: '01', label: 'metalised standing pouch' },
      { code: '02', label: 'compostable standing pouch' },
      { code: '03', label: 'rPP Tub' },
      { code: '04', label: 'Virgin PP Tub' },
      { code: '05', label: 'Compostable Film Roll 12 NK' },
      { code: '06', label: 'Paper Bag' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['1kg', '500g', '25kg', '3L', '120 x 180mm', '70 x 180mm', '250g', '100g', '25g', '5g', '20L', '200L'],
    defaultUnitOptions: ['pcs', 'roll', 'box']
  },
  'SECONDARY_PACKAGING': {
    prefix: 'SEC',
    categoryOptions: [
      { code: '01', label: 'Commercial Box' },
      { code: '02', label: 'Customised Box' },
      { code: '03', label: 'AirKraft' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'unit'],
    defaultUnitOptions: ['pcs']
  },
  'CONSUMABLE': {
    prefix: 'CSB',
    categoryOptions: [
      { code: '01', label: '125mu' },
      { code: '02', label: '90mu' },
      { code: '03', label: 'reinforced paper tape' },
      { code: '04', label: 'plain paper tape' },
      { code: '09', label: 'PET, aluminium foil, PE' },
      { code: '05', label: 'plain plastics tape' },
      { code: '06', label: 'PE transparency' },
      { code: '07', label: '57gsm'},
      { code: '08', label: '125gsm'}
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'm', 'roll'],
    defaultUnitOptions: ['pcs', 'm', 'roll']
  },
  'DISPENSING': {
    prefix: 'DPS',
    categoryOptions: [
      { code: '01', label: 'PET Bottles' },
      { code: '02', label: 'rPET Bottles' },
      { code: '03', label: 'HDPE Bottles' },
      { code: '04', label: 'rHDPE Bottles' },
      { code: '05', label: 'Foaming Trigger' },
      { code: '06', label: 'Non-foaming Trigger' },
      { code: '07', label: 'Flip cap' },
      { code: '08', label: 'Bagasse' },
      { code: '09', label: 'rPP Scoops' },
      { code: '10', label: 'PP scoops' },
      { code: '11', label: 'Cardboard Funnel' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'unit'],
    defaultUnitOptions: ['pcs', 'unit']
  },
  'LABEL': {
    prefix: 'LBL',
    categoryOptions: [
      { code: '01', label: 'Commercial Product Sticker' },
      { code: '02', label: 'Commercial Bottle Sticker' },
      { code: '03', label: 'Sample Sticker' },
      { code: '04', label: 'Commercial Tub Sticker' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'roll'],
    defaultUnitOptions: ['pcs', 'roll']
  },
  'PALLET_LOGISTICS': {
    prefix: 'PAL',
    categoryOptions: [
      { code: '01', label: 'Wooden' },
      { code: '02', label: 'Cardboard' },
      { code: '03', label: 'rPP' },
      { code: '04', label: 'PP' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'unit'],
    defaultUnitOptions: ['pcs', 'unit']
  },
  // Mapping existing PALLET type if encountered
  'PALLET': {
    prefix: 'PAL',
    categoryOptions: [
      { code: '01', label: 'Wooden' },
      { code: '02', label: 'Cardboard' },
      { code: '03', label: 'rPP' },
      { code: '04', label: 'PP' }
    ],
    subcategoryLabel: 'subcategory',
    subcategoryOptions: ['pcs', 'unit'],
    defaultUnitOptions: ['pcs', 'unit']
  }
};

/**
 * Retrieves the configuration for a specific component type.
 */
export const getTypeConfig = (type: ComponentType): RawTypeConfig | undefined => {
  return RAW_COMPONENT_REGISTRY[type];
};

/**
 * Formats a category option for display (e.g., "01 - storage room").
 */
export const formatCategoryDisplay = (option: CategoryOption): string => {
  return `${option.code} - ${option.label}`;
};
