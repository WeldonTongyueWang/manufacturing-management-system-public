
import { ProductionPlanItem, FeasibilityResult, ReorderSuggestion, Product, PlanningResult } from "../types";

const generateViaProxy = async (model: string, contents: any): Promise<string> => {
  const response = await fetch('/api/ai/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, contents }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(err || `AI request failed with ${response.status}`);
  }

  const data = await response.json();
  return data?.text || '';
};

export const generateOpsBrief = async (
  plan: ProductionPlanItem[],
  feasibility: FeasibilityResult,
  reorders: ReorderSuggestion[],
  products: Product[]
): Promise<string> => {
  const planSummary = plan.map(p => {
    const prodName = products.find(prod => prod.sku_id === p.sku_id)?.sku_name || p.sku_id;
    const variantLabel = p.bomVariantName || p.bomVariantId || 'Default';
    return `- ${prodName} [${variantLabel}]: ${p.quantity_kg}kg`;
  }).join('\n');

  const issues = feasibility.feasible 
    ? "Plan is fully feasible with current inventory." 
    : `PLAN INFEASIBLE. Limiting factor: ${feasibility.limiting_component}.`;

  const shortages = feasibility.requirements
    .filter(r => r.deficit > 0)
    .map(r => `${r.component_id}: Deficit of ${r.deficit.toFixed(1)}${r.unit}`)
    .join(', ');

  const buyList = reorders.map(r => `${r.component_id} (Supplier: ${r.supplier}): Buy ${r.suggested_order_qty}`).join('\n');

  const prompt = `
    You are the Operations Manager at a chemical manufacturing plant. 
    Write a clear, professional "Ops Daily Brief" text block for the shift supervisors based on this data:
    
    PRODUCTION PLAN:
    ${planSummary}

    FEASIBILITY CHECK:
    ${issues}
    ${shortages ? "Shortages: " + shortages : ""}

    PURCHASING ACTIONS REQUIRED:
    ${buyList}

    INSTRUCTIONS:
    - Keep it concise.
    - Use bullet points.
    - Highlight critical risks first.
    - Tone: Professional, Direct, Action-Oriented.
  `;

  try {
    const text = await generateViaProxy('gemini-3-flash-preview', [{ parts: [{ text: prompt }] }]);
    return text || "No response generated.";
  } catch (error) {
    console.error("Gemini API Error:", error);
    return "Failed to generate brief due to an API error.";
  }
};

export const generatePlanningBrief = async (
  plan: ProductionPlanItem[],
  planningResult: PlanningResult,
  procurementData: { actions: any[], maxLeadTime: number },
  capacity: { totalHours: number, utilization: number },
  products: Product[]
): Promise<string> => {
  const planDetails = plan.map(p => {
    const name = products.find(prod => prod.sku_id === p.sku_id)?.sku_name || p.sku_id;
    const variantLabel = p.bomVariantName || p.bomVariantId || 'Default';
    return `- ${name} [${variantLabel}]: ${p.quantity_kg}kg`;
  }).join('\n');

  const constraintSummary = planningResult.feasible 
    ? "Materials: ALL ALLOCATED (Feasible)" 
    : `Materials: SHORTAGE DETECTED. Limiting Factor: ${planningResult.limiting_factor}`;

  const purchaseActions = procurementData.actions.map(a => 
    `- BUY ${a.component_name}: ${a.shortage} ${a.unit} (Lead: ${a.leadTime} days, Cost: £${a.estCost.toFixed(0)})`
  ).join('\n');

  const prompt = `
    Act as a Senior Process Engineer. Analyze this production scenario and provide a "Decision Note".
    
    SCENARIO DATA:
    - Capacity Load: ${capacity.utilization.toFixed(1)}% (${capacity.totalHours.toFixed(1)} hours)
    - Plan Value: £${planningResult.total_cost.toFixed(0)}
    - Critical Path Delay: ${procurementData.maxLeadTime} days
    - Material Status: ${constraintSummary}
    
    PLANNED BATCHES:
    ${planDetails}
    
    REQUIRED PURCHASES (If any):
    ${purchaseActions}

    OUTPUT FORMAT:
    1. **Recommendation**: [GO / NO-GO / GO WITH RISK]
    2. **Critical Blockers**: (One line summary of what stops immediate production)
    3. **Action Plan**: (Bullet points for Procurement and Scheduling)
    4. **Financial Impact**: (Comment on value vs cost/delay risks)

    Keep it terse, technical, and decision-focused.
  `;

  try {
    const text = await generateViaProxy('gemini-3-flash-preview', [{ parts: [{ text: prompt }] }]);
    return text || "Analysis failed.";
  } catch (error) {
    console.error("Gemini Planning Analysis Error:", error);
    return "AI Service Unavailable.";
  }
};

export const parseDeliveryNote = async (
  base64File: string,
  mimeType: string,
  availableProducts: { id: string; name: string }[]
): Promise<any> => {
  const productListContext = availableProducts.map(p => `${p.name} (ID: ${p.id})`).join(', ');

  const prompt = `
    Analyze this document (Delivery Note, Packing Slip, or Handwritten Note).
    Extract the PO Number and a list of items being delivered/returned/moved.
    
    For each item, extract:
    1. Product Name (Try to fuzzy match against this system list: [${productListContext}]. If a match is found, return the ID in 'system_id', otherwise null).
    2. Batch Number (Look carefully, may be handwritten).
    3. Quantity (Number).
    
    Return the result in this exact JSON structure:
    {
      "po_number": "string",
      "items": [
        {
          "description": "string",
          "system_id": "string",
          "batch_number": "string",
          "quantity": number
        }
      ]
    }
  `;

  try {
    const text = await generateViaProxy('gemini-2.5-flash-image', {
      parts: [
        { inlineData: { mimeType: mimeType, data: base64File } },
        { text: prompt },
      ],
    });

    if (!text) return null;

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    return JSON.parse(text);
  } catch (error) {
    console.error("Gemini OCR Error:", error);
    throw error;
  }
};

export const parseQCSheet = async (
  base64File: string,
  mimeType: string
): Promise<string> => {
  const prompt = `
    Analyze this QC Certificate / Analysis Sheet.
    Extract the key quality parameters (like pH, Viscosity, Appearance, Density) and the final pass/fail conclusion.
    Return a concise, single-line summary string.
    Example: "Result: PASS | pH: 7.2 | Appearance: Clear | Viscosity: 500cps"
  `;

  try {
    const text = await generateViaProxy('gemini-2.5-flash-image', {
      parts: [
        { inlineData: { mimeType: mimeType, data: base64File } },
        { text: prompt },
      ],
    });
    return text || "OCR extraction failed.";
  } catch (error) {
    console.warn("Gemini QC OCR Error:", error);
    return "OCR unavailable.";
  }
};
