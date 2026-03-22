
export interface MappingEntry {
  keywords: string[];
  skuId: string;
  displayName?: string;
}

// Initial hardcoded mapping for demonstration
// Matches standard "Thrive" products from constants.ts generation logic
export const PRODUCT_MAPPINGS: MappingEntry[] = [
  { keywords: ['sludgezap', '1kg'], skuId: 'PRT-001SLZ-01-1KG-01', displayName: 'Sludgezap 1kg' },
  { keywords: ['urizap', '1kg', 'abs'], skuId: 'PRT-002URZ-01-1KG-01', displayName: 'Urizap 1kg ABS' },
  { keywords: ['urizap', 'daily'], skuId: 'PRT-009URD-01-1KG-01', displayName: 'Urizap Daily' },
  { keywords: ['scalezap', '1kg'], skuId: 'PRT-006SCZ-01-1KG-01', displayName: 'Scalezap 1kg' },
  { keywords: ['mould', 'sachet'], skuId: 'PRT-008MDZ-01-10SACHET-01', displayName: 'Mouldzap 10x Sachet' },
  { keywords: ['struvite'], skuId: 'PRT-007STR-01-25KG-01', displayName: 'Struvite Remover' },
  { keywords: ['drainzap'], skuId: 'PRT-011DRZ-01-1KG-01', displayName: 'Drainzap 1kg' },
  { keywords: ['fogblock', '500g'], skuId: 'PRT-018FGB-01-500G-01', displayName: 'Fogblock 500g' },
  { keywords: ['fogblock', '5kg'], skuId: 'PRT-018FGB-01-5KG-01', displayName: 'Fogblock 5kg' },
];

export const resolveSku = (description: string): { skuId?: string; confidence: "high" | "low"; matchedKeywords?: string[] } => {
  if (!description) return { confidence: 'low' };
  const lowerDesc = description.toLowerCase();
  
  let bestMatch: MappingEntry | null = null;
  let maxKeywords = 0;

  for (const entry of PRODUCT_MAPPINGS) {
    // Check if all keywords are present
    const matches = entry.keywords.filter(k => lowerDesc.includes(k.toLowerCase()));
    if (matches.length === entry.keywords.length) {
        // Prefer the one with MORE keywords (specificity)
        if (matches.length > maxKeywords) {
            maxKeywords = matches.length;
            bestMatch = entry;
        }
    }
  }
  
  if (bestMatch) {
      return { skuId: bestMatch.skuId, confidence: 'high', matchedKeywords: bestMatch.keywords };
  }
  
  return { confidence: 'low' };
};
