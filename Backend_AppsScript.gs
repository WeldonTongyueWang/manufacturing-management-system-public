
/**
 * MMS - Spreadsheet Backend
 * This script acts as the API Gateway and Single Source of Truth controller.
 */

const SCHEMA_VERSION = 3.6;
const INVENTORY_LEDGER_REQUIRED_HEADERS = [
  'id',
  'type',
  'category',
  'itemId',
  'itemName',
  'quantity',
  'unit',
  'location',
  'unitSalePrice',
  'batchNumber',
  'reason',
  'notes',
  'reference',
  'user',
  'sourceTab',
  'createdAt',
  'updatedAt'
];
const INVENTORY_LEDGER_CANONICAL_HEADERS = [
  'id',
  'type',
  'category',
  'itemId',
  'itemName',
  'quantity',
  'unit',
  'location',
  'unitSalePrice',
  'batchNumber',
  'reason',
  'notes',
  'reference',
  'salesRep',
  'user',
  'updatedBy',
  'editReason',
  'sourceTab',
  'createdAt',
  'updatedAt'
];

function doGet(e) {
  return handleRequest(e);
}

function doPost(e) {
  return handleRequest(e);
}

function resolveEntitySheetName(entityName) {
  const normalized = String(entityName || '').trim();
  if (normalized !== 'access_control_policy') return normalized;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spacedName = 'access control policy';
  const underscoredName = 'access_control_policy';

  // Prefer the existing human-readable sheet name if present.
  if (ss.getSheetByName(spacedName)) return spacedName;
  if (ss.getSheetByName(underscoredName)) return underscoredName;

  // Default new writes to the human-readable sheet name.
  return spacedName;
}

/**
 * Main Router for all Frontend API Calls
 */
function handleRequest(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(30000); // Concurrency protection

  try {
    const path = e.parameter.path || '/';
    const method = e.parameter.method || (e.postData ? 'POST' : 'GET');
    const pathParts = path.split('/').filter(p => p !== '');
    const entityName = pathParts[0];
    
    // Safety decode to ensure we handle any leftover encoding quirks
    const rawId = pathParts.length > 1 ? pathParts[1] : null;
    const recordId = rawId ? decodeURIComponent(rawId) : null;

    let body = null;
    if (e.postData && e.postData.contents) {
      try {
        body = JSON.parse(e.postData.contents);
      } catch (err) {
        return errorResponse("Invalid JSON payload", 400);
      }
    }

    switch (true) {
      // Synchronize all data for the Frontend App
      case path === '/sync_all' && method === 'GET':
        return successResponse(syncAllData());

      // Specialized handler for Recipes (overwrites lines for a specific SKU)
      case entityName === 'recipes_batch' && method === 'POST':
        return successResponse(handleSaveRecipeBatch(body));

      // Transactional rename with cross-sheet cascade for master IDs.
      case entityName === 'master_id_rename' && method === 'POST':
        return successResponse(handleMasterIdRename(body));

      case entityName === 'batch_reference_rename' && method === 'POST':
        return successResponse(handleBatchReferenceRename(body));

      // Standard CRUD logic for all entities
      default:
        const allowedEntities = [
          'items_master', 
          'products_master', 
          'inventory_ledger', 
          'raw_component_lot', // QC Registry (Singular)
          'recipes', 
          'documents', 
          'items_category_master',
          'batches_master',
          'batch_events_ledger',
          'batch_costing_ledger',
          'batch_material_usage',
          'bpr_snapshots',
          'equipment_master',
          'system_audit_log',
          'planning_reports',
          'access_control_policy'
        ];

        if (allowedEntities.includes(entityName)) {
           const sheetName = resolveEntitySheetName(entityName);
           if (method === 'GET') return successResponse(getTableData(sheetName));
           if (method === 'POST') return successResponse(insertRow(sheetName, body));
           if (method === 'PUT' && recordId) return successResponse(updateRow(sheetName, recordId, body));
           if (method === 'DELETE' && recordId) return successResponse(deleteRow(sheetName, recordId));
        }
        return errorResponse(`Route not found: ${method} ${path}`, 404);
    }
  } catch (err) {
    return errorResponse(err.toString(), 500);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Deletes existing lines for a SKU and replaces them with new ones.
 */
function handleSaveRecipeBatch(body) {
  const { sku_id, user } = body || {};
  const lines = Array.isArray(body && body.lines) ? body.lines : [];
  if (!sku_id) throw new Error("sku_id is required");

  const DEFAULT_BOM_VARIANT_ID = 'VAR-DEFAULT';
  const DEFAULT_BOM_VARIANT_NAME = 'Default';
  const lineKindForSection = function(line) {
    const rawLineKind = String((line && line.line_kind) || '').trim().toUpperCase();
    if (rawLineKind === 'INGREDIENT' || rawLineKind === 'PACKAGING' || rawLineKind === 'CONSUMABLE') {
      return rawLineKind;
    }
    const type = String((line && line.component_type) || '').trim().toUpperCase();
    if (type === 'INGREDIENT' || type === 'COMP_A_SKU' || type === 'BLENDED_SKU') return 'INGREDIENT';
    return 'PACKAGING';
  };
  const normalizeVariantId = function(value) {
    const token = String(value || '').trim();
    return token || DEFAULT_BOM_VARIANT_ID;
  };
  const normalizeVariantName = function(name, variantId) {
    const token = String(name || '').trim();
    if (token) return token;
    return normalizeVariantId(variantId) === DEFAULT_BOM_VARIANT_ID ? DEFAULT_BOM_VARIANT_NAME : normalizeVariantId(variantId);
  };
  const parseBooleanLike = function(value, fallback) {
    if (value === true || value === false) return value;
    const token = String(value || '').trim().toLowerCase();
    if (!token) return Boolean(fallback);
    return token === 'true' || token === '1' || token === 'yes' || token === 'y';
  };
  const numberOrNull = function(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return isNaN(num) ? null : num;
  };

  const requestedVariantId = normalizeVariantId(body && body.bomVariantId);
  const requestedVariantName = normalizeVariantName(body && body.bomVariantName, requestedVariantId);
  const requestedDefault = parseBooleanLike(body && body.isDefaultVariant, requestedVariantId === DEFAULT_BOM_VARIANT_ID);
  const requestedSortOrder = numberOrNull(body && body.variantSortOrder);
  const incomingVariantMeta = Array.isArray(body && body.variantMeta) ? body.variantMeta : [];

  // Validation: formulation sum and duplicate components per section for the selected variant payload.
  const formulationLines = [];
  const seenPerSection = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] || {};
    const componentId = String(line.component_id || '').trim();
    if (!componentId) throw new Error('Recipe line is missing component_id.');

    const normalizedLineKind = lineKindForSection(line);
    if (normalizedLineKind === 'INGREDIENT') formulationLines.push(line);

    const sectionKey = componentId.toLowerCase() + '::' + normalizedLineKind;
    if (seenPerSection[sectionKey]) {
      throw new Error(`Duplicate component '${componentId}' in section '${normalizedLineKind}' for variant '${requestedVariantId}'.`);
    }
    seenPerSection[sectionKey] = true;
  }

  const formulationSum = formulationLines.reduce((sum, line) => sum + Number(line.qty_per_kg || 0), 0);
  const FORMULATION_TOLERANCE = 0.0005;
  if (formulationLines.length > 0 && Math.abs(formulationSum - 1) > FORMULATION_TOLERANCE) {
    throw new Error(
      `Formulation section must sum to 1.0000 per kg (tolerance ${FORMULATION_TOLERANCE}). Current sum: ${formulationSum.toFixed(4)}.`
    );
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('recipes') || ss.insertSheet('recipes');

  // Ensure headers exist
  const requiredHeaders = [
    'sku_id',
    'bomVariantId',
    'bomVariantName',
    'isDefaultVariant',
    'variantSortOrder',
    'component_id',
    'qty_per_kg',
    'unit',
    'component_type',
    'line_kind',
    'notes',
    'line_order',
    'updatedBy',
    'createdAt',
    'updatedAt',
    'schemaVersion'
  ];
  ensureHeaders(sheet, requiredHeaders);

  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const data = sheet.getDataRange().getValues();
  const skuIdx = findHeaderIndexByAliases(headers, ['sku_id']);
  const variantIdx = findHeaderIndexByAliases(headers, ['bomVariantId', 'bom_variant_id', 'variant_id']);

  // Delete existing rows only for the targeted (sku_id, bomVariantId).
  if (skuIdx !== -1 && variantIdx !== -1 && data.length > 1) {
    for (let i = data.length - 1; i >= 1; i--) {
      const rowSku = String(data[i][skuIdx] || '').trim();
      const rowVariant = normalizeVariantId(data[i][variantIdx]);
      if (rowSku.toString() === String(sku_id).trim() && rowVariant === requestedVariantId) {
        sheet.deleteRow(i + 1);
      }
    }
  }

  const timestamp = new Date().toISOString();
  lines.forEach((line, index) => {
    const normalizedLineKind = lineKindForSection(line);
    const record = {
      ...line,
      sku_id: sku_id,
      bomVariantId: requestedVariantId,
      bomVariantName: requestedVariantName,
      isDefaultVariant: requestedDefault,
      variantSortOrder: requestedSortOrder === null ? 1 : requestedSortOrder,
      line_kind: normalizedLineKind,
      line_order: index + 1,
      updatedBy: user,
      createdAt: timestamp,
      updatedAt: timestamp,
      schemaVersion: SCHEMA_VERSION
    };
    const rowValues = headers.map(h => {
      let val = record[h];
      return (typeof val === 'object' && val !== null) ? JSON.stringify(val) : (val === undefined ? "" : val);
    });
    sheet.appendRow(rowValues);
  });

  // Enforce one default variant per SKU and keep variant metadata consistent across all rows.
  const dataAfterWrite = sheet.getDataRange().getValues();
  if (dataAfterWrite.length > 1) {
    const latestHeaders = dataAfterWrite[0];
    const skuCol = findHeaderIndexByAliases(latestHeaders, ['sku_id']);
    const variantCol = findHeaderIndexByAliases(latestHeaders, ['bomVariantId', 'bom_variant_id', 'variant_id']);
    const variantNameCol = findHeaderIndexByAliases(latestHeaders, ['bomVariantName', 'bom_variant_name', 'variant_name']);
    const defaultCol = findHeaderIndexByAliases(latestHeaders, ['isDefaultVariant', 'is_default_variant', 'default_variant', 'is_default']);
    const sortCol = findHeaderIndexByAliases(latestHeaders, ['variantSortOrder', 'variant_sort_order', 'variant_order', 'sort_order']);

    if (skuCol !== -1 && variantCol !== -1 && defaultCol !== -1 && variantNameCol !== -1 && sortCol !== -1) {
      const metaByVariant = {};

      // 1) Capture existing metadata from stored rows for this SKU.
      for (let i = 1; i < dataAfterWrite.length; i++) {
        if (String(dataAfterWrite[i][skuCol] || '').trim() !== String(sku_id).trim()) continue;
        const variantId = normalizeVariantId(dataAfterWrite[i][variantCol]);
        if (!metaByVariant[variantId]) {
          metaByVariant[variantId] = {
            bomVariantId: variantId,
            bomVariantName: normalizeVariantName(dataAfterWrite[i][variantNameCol], variantId),
            isDefaultVariant: parseBooleanLike(dataAfterWrite[i][defaultCol], variantId === DEFAULT_BOM_VARIANT_ID),
            variantSortOrder: numberOrNull(dataAfterWrite[i][sortCol])
          };
        }
      }

      // 2) Overlay explicit variant metadata from UI payload.
      for (let i = 0; i < incomingVariantMeta.length; i++) {
        const entry = incomingVariantMeta[i] || {};
        const variantId = normalizeVariantId(entry.bomVariantId || entry.variantId);
        metaByVariant[variantId] = {
          bomVariantId: variantId,
          bomVariantName: normalizeVariantName(entry.bomVariantName, variantId),
          isDefaultVariant: parseBooleanLike(entry.isDefaultVariant, variantId === DEFAULT_BOM_VARIANT_ID),
          variantSortOrder: numberOrNull(entry.variantSortOrder)
        };
      }

      // Always keep selected variant metadata fresh.
      metaByVariant[requestedVariantId] = {
        bomVariantId: requestedVariantId,
        bomVariantName: requestedVariantName,
        isDefaultVariant: requestedDefault,
        variantSortOrder: requestedSortOrder
      };

      const variantIds = Object.keys(metaByVariant);
      let defaultVariantId = variantIds.find(id => Boolean(metaByVariant[id] && metaByVariant[id].isDefaultVariant));
      if (!defaultVariantId) {
        defaultVariantId = variantIds.indexOf(DEFAULT_BOM_VARIANT_ID) !== -1
          ? DEFAULT_BOM_VARIANT_ID
          : (variantIds[0] || requestedVariantId || DEFAULT_BOM_VARIANT_ID);
      }

      // Force single default variant.
      variantIds.forEach(id => {
        metaByVariant[id].isDefaultVariant = (id === defaultVariantId);
        if (!metaByVariant[id].bomVariantName) {
          metaByVariant[id].bomVariantName = normalizeVariantName('', id);
        }
      });

      let changed = false;
      for (let i = 1; i < dataAfterWrite.length; i++) {
        if (String(dataAfterWrite[i][skuCol] || '').trim() !== String(sku_id).trim()) continue;

        const variantId = normalizeVariantId(dataAfterWrite[i][variantCol]);
        const meta = metaByVariant[variantId] || {
          bomVariantId: variantId,
          bomVariantName: normalizeVariantName('', variantId),
          isDefaultVariant: variantId === defaultVariantId,
          variantSortOrder: null
        };

        const nextName = normalizeVariantName(meta.bomVariantName, variantId);
        const nextDefault = meta.isDefaultVariant ? true : false;
        const nextSort = numberOrNull(meta.variantSortOrder);

        if (String(dataAfterWrite[i][variantCol] || '') !== variantId) {
          dataAfterWrite[i][variantCol] = variantId;
          changed = true;
        }
        if (String(dataAfterWrite[i][variantNameCol] || '') !== String(nextName)) {
          dataAfterWrite[i][variantNameCol] = nextName;
          changed = true;
        }
        if (parseBooleanLike(dataAfterWrite[i][defaultCol], false) !== nextDefault) {
          dataAfterWrite[i][defaultCol] = nextDefault;
          changed = true;
        }
        if (nextSort !== null && Number(dataAfterWrite[i][sortCol] || 0) !== Number(nextSort)) {
          dataAfterWrite[i][sortCol] = nextSort;
          changed = true;
        }
      }

      if (changed) {
        sheet.getRange(2, 1, dataAfterWrite.length - 1, latestHeaders.length).setValues(dataAfterWrite.slice(1));
      }
    }
  }

  SpreadsheetApp.flush();
  return { success: true, count: lines.length, bomVariantId: requestedVariantId };
}

function normalizeMasterRenameToken(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

function normalizeMasterRenameId(value) {
  return String(value || '').trim();
}

function isSameMasterRenameId(left, right) {
  return normalizeMasterRenameId(left).toLowerCase() === normalizeMasterRenameId(right).toLowerCase();
}

function toSheetCellValue(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function isSheetCellEmpty(value) {
  return value === undefined || value === null || String(value).trim() === '';
}

function sanitizeBatchMasterPayload(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const sanitized = { ...source };

  if (sanitized.status === undefined) {
    const legacyStatus = [source.current_status, source.batch_status, source.state]
      .find(v => !isSheetCellEmpty(v));
    if (legacyStatus !== undefined) sanitized.status = legacyStatus;
  }

  if (sanitized.batchType === undefined && !isSheetCellEmpty(source.batch_type)) {
    sanitized.batchType = source.batch_type;
  }

  if (sanitized.parentBulkBatchId === undefined) {
    const legacyParent = [source.parent_bulk_batch_id, source.parent_bulk_id, source.bulk_parent_batch_id]
      .find(v => !isSheetCellEmpty(v));
    if (legacyParent !== undefined) sanitized.parentBulkBatchId = legacyParent;
  }

  delete sanitized.current_status;
  delete sanitized.batch_status;
  delete sanitized.state;
  delete sanitized.batch_type;
  delete sanitized.parent_bulk_batch_id;
  delete sanitized.parent_bulk_id;
  delete sanitized.bulk_parent_batch_id;

  return sanitized;
}

function findHeaderIndexByAliases(headers, aliases) {
  if (!Array.isArray(headers) || !Array.isArray(aliases)) return -1;
  const normalizedHeaders = headers.map(h => normalizeMasterRenameToken(h));
  for (let i = 0; i < aliases.length; i++) {
    const candidate = normalizeMasterRenameToken(aliases[i]);
    const idx = normalizedHeaders.indexOf(candidate);
    if (idx !== -1) return idx;
  }
  return -1;
}

function updateMasterRowWithRenamedId(sheetName, idAliases, oldId, newId, payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet ${sheetName} not found`);

  const sanitizedPayload = payload && typeof payload === 'object' ? payload : {};
  const ensuredKeys = [...Object.keys(sanitizedPayload), 'updatedAt'];
  const headers = ensureHeaders(sheet, ensuredKeys);
  const data = sheet.getDataRange().getValues();
  if (!data || data.length === 0) throw new Error(`Sheet ${sheetName} has no header row`);

  const idColIdx = findHeaderIndexByAliases(headers, idAliases);
  if (idColIdx === -1) throw new Error(`ID column not found in ${sheetName}`);

  let oldRowIdx = -1;
  let duplicateRowIdx = -1;
  for (let i = 1; i < data.length; i++) {
    const rowId = normalizeMasterRenameId(data[i][idColIdx]);
    if (isSameMasterRenameId(rowId, oldId)) oldRowIdx = i;
    if (isSameMasterRenameId(rowId, newId) && !isSameMasterRenameId(rowId, oldId)) duplicateRowIdx = i;
  }

  if (oldRowIdx === -1) throw new Error(`Record ${oldId} not found in ${sheetName}`);
  if (duplicateRowIdx !== -1) throw new Error(`Duplicate Record: A record with ID '${newId}' already exists in ${sheetName}.`);

  const existingRow = data[oldRowIdx];
  const merged = {};
  headers.forEach((h, idx) => {
    merged[h] = existingRow[idx];
  });
  Object.keys(sanitizedPayload).forEach(key => {
    merged[key] = sanitizedPayload[key];
  });
  merged[headers[idColIdx]] = newId;
  merged.updatedAt = new Date().toISOString();

  const rowValues = headers.map(h => toSheetCellValue(merged[h]));
  sheet.getRange(oldRowIdx + 1, 1, 1, headers.length).setValues([rowValues]);
  return { rowIndex: oldRowIdx + 1, idColumn: headers[idColIdx] };
}

function replaceIdValuesInColumn(sheetName, columnAliases, oldId, newId, categoryFilter) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return 0;

  const data = sheet.getDataRange().getValues();
  if (!data || data.length <= 1) return 0;

  const headers = data[0];
  const targetColIdx = findHeaderIndexByAliases(headers, columnAliases);
  if (targetColIdx === -1) return 0;

  const normalizedCategoryFilter = categoryFilter ? normalizeMasterRenameToken(categoryFilter) : '';
  const categoryColIdx = normalizedCategoryFilter ? findHeaderIndexByAliases(headers, ['category']) : -1;

  let changes = 0;
  for (let i = 1; i < data.length; i++) {
    if (normalizedCategoryFilter) {
      if (categoryColIdx === -1) continue;
      const rowCategory = normalizeMasterRenameToken(data[i][categoryColIdx]);
      if (rowCategory !== normalizedCategoryFilter) continue;
    }

    const current = normalizeMasterRenameId(data[i][targetColIdx]);
    if (isSameMasterRenameId(current, oldId)) {
      data[i][targetColIdx] = newId;
      changes++;
    }
  }

  if (changes > 0) {
    sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
  }
  return changes;
}

function remapProductBatchReferenceForSkuRename(value, oldSkuId, newSkuId) {
  const current = normalizeMasterRenameId(value);
  if (!current) return '';

  const oldSku = normalizeMasterRenameId(oldSkuId);
  const newSku = normalizeMasterRenameId(newSkuId);
  if (!oldSku || !newSku) return current;

  const currentLower = current.toLowerCase();
  const oldSkuLower = oldSku.toLowerCase();

  // Standard/Bottle batch identity format: SKU::...
  const standardPrefix = `${oldSkuLower}::`;
  if (currentLower.indexOf(standardPrefix) === 0) {
    return `${newSku}${current.slice(oldSku.length)}`;
  }

  // Dispensing batch identity format: DSP__SKU__YYYYMMDD__NN
  const dispensingPrefixLower = `dsp__${oldSkuLower}__`;
  if (currentLower.indexOf(dispensingPrefixLower) === 0) {
    const suffixStart = `DSP__${oldSku}__`.length;
    return `DSP__${newSku}__${current.slice(suffixStart)}`;
  }

  return current;
}

function remapBatchIdentityForProductRename(oldSkuId, newSkuId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const counts = {
    batches_master_batch_id: 0,
    batches_master_id: 0,
    inventory_ledger_batchNumber: 0
  };

  const batchesSheet = ss.getSheetByName('batches_master');
  if (batchesSheet) {
    const data = batchesSheet.getDataRange().getValues();
    if (data && data.length > 1) {
      const headers = data[0];
      const batchIdIdx = findHeaderIndexByAliases(headers, ['batch_id']);
      const legacyIdIdx = findHeaderIndexByAliases(headers, ['id']);

      for (let i = 1; i < data.length; i++) {
        if (batchIdIdx !== -1) {
          const current = normalizeMasterRenameId(data[i][batchIdIdx]);
          const next = remapProductBatchReferenceForSkuRename(current, oldSkuId, newSkuId);
          if (next && !isSameMasterRenameId(current, next)) {
            data[i][batchIdIdx] = next;
            counts.batches_master_batch_id++;
          }
        }

        if (legacyIdIdx !== -1) {
          const currentLegacy = normalizeMasterRenameId(data[i][legacyIdIdx]);
          const nextLegacy = remapProductBatchReferenceForSkuRename(currentLegacy, oldSkuId, newSkuId);
          if (nextLegacy && !isSameMasterRenameId(currentLegacy, nextLegacy)) {
            data[i][legacyIdIdx] = nextLegacy;
            counts.batches_master_id++;
          }
        }
      }

      if (counts.batches_master_batch_id > 0 || counts.batches_master_id > 0) {
        batchesSheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
      }
    }
  }

  const ledgerSheet = ss.getSheetByName('inventory_ledger');
  if (ledgerSheet) {
    const data = ledgerSheet.getDataRange().getValues();
    if (data && data.length > 1) {
      const headers = data[0];
      const categoryIdx = findHeaderIndexByAliases(headers, ['category']);
      const batchNumberIdx = findHeaderIndexByAliases(headers, ['batchNumber', 'batch_number', 'batch_id', 'batchid']);

      if (categoryIdx !== -1 && batchNumberIdx !== -1) {
        for (let i = 1; i < data.length; i++) {
          const rowCategory = normalizeMasterRenameToken(data[i][categoryIdx]);
          if (rowCategory !== 'product') continue;

          const currentBatchRef = normalizeMasterRenameId(data[i][batchNumberIdx]);
          const nextBatchRef = remapProductBatchReferenceForSkuRename(currentBatchRef, oldSkuId, newSkuId);
          if (nextBatchRef && !isSameMasterRenameId(currentBatchRef, nextBatchRef)) {
            data[i][batchNumberIdx] = nextBatchRef;
            counts.inventory_ledger_batchNumber++;
          }
        }
      }

      if (counts.inventory_ledger_batchNumber > 0) {
        ledgerSheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
      }
    }
  }

  return counts;
}

function sumRenameCounts(counts) {
  return Object.keys(counts || {}).reduce((sum, key) => {
    if (key === 'totalAffected') return sum;
    const val = Number(counts[key] || 0);
    return sum + (isNaN(val) ? 0 : val);
  }, 0);
}

function appendMasterRenameAuditLog(entityType, oldId, newId, user, counts) {
  try {
    insertRow('system_audit_log', {
      log_id: `LOG-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
      timestamp: new Date().toISOString(),
      actor: user || 'system',
      category: 'MASTER_ID_RENAME',
      action_type: entityType,
      entity_id: `${oldId} -> ${newId}`,
      details: `Renamed ${entityType} ID and cascaded references.`,
      diff_payload: counts || {}
    });
  } catch (e) {
    // Audit writes should not block master data integrity changes.
    console.warn('Rename audit log write skipped:', e);
  }
}

function renameProductMasterId(oldId, newId, record) {
  const payload = { ...(record || {}), sku_id: newId };
  updateMasterRowWithRenamedId('products_master', ['sku_id', 'id'], oldId, newId, payload);
  const batchRefCounts = remapBatchIdentityForProductRename(oldId, newId);

  const counts = {
    products_master: 1,
    recipes_sku_id: replaceIdValuesInColumn('recipes', ['sku_id'], oldId, newId),
    recipes_component_id: replaceIdValuesInColumn('recipes', ['component_id'], oldId, newId),
    recipes_ref_id: replaceIdValuesInColumn('recipes', ['ref_id'], oldId, newId),
    batches_master_productSku: replaceIdValuesInColumn('batches_master', ['productSku', 'product_sku'], oldId, newId),
    inventory_ledger_itemId: replaceIdValuesInColumn('inventory_ledger', ['itemId', 'item_id'], oldId, newId, 'PRODUCT'),
    planning_reports_product_sku: replaceIdValuesInColumn('planning_reports', ['product_sku', 'productSku'], oldId, newId),
    batches_master_batch_id: batchRefCounts.batches_master_batch_id,
    batches_master_id: batchRefCounts.batches_master_id,
    inventory_ledger_batchNumber: batchRefCounts.inventory_ledger_batchNumber
  };
  counts.totalAffected = sumRenameCounts(counts);
  return counts;
}

function renameComponentMasterId(oldId, newId, record) {
  const payload = { ...(record || {}), component_id: newId };
  updateMasterRowWithRenamedId('items_master', ['component_id', 'id'], oldId, newId, payload);

  const counts = {
    items_master: 1,
    recipes_component_id: replaceIdValuesInColumn('recipes', ['component_id'], oldId, newId),
    recipes_ref_id: replaceIdValuesInColumn('recipes', ['ref_id'], oldId, newId),
    raw_component_lot_itemId: replaceIdValuesInColumn('raw_component_lot', ['itemId', 'item_id'], oldId, newId),
    inventory_ledger_itemId: replaceIdValuesInColumn('inventory_ledger', ['itemId', 'item_id'], oldId, newId, 'COMPONENT'),
    batch_material_usage_component_id: replaceIdValuesInColumn('batch_material_usage', ['component_id'], oldId, newId)
  };
  counts.totalAffected = sumRenameCounts(counts);
  return counts;
}

function updateBatchMasterRowWithRenamedId(oldId, newId, payload) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('batches_master');
  if (!sheet) throw new Error('Sheet batches_master not found');

  let sanitizedPayload = payload && typeof payload === 'object' ? payload : {};
  sanitizedPayload = sanitizeBatchMasterPayload(sanitizedPayload);
  sanitizedPayload.batch_id = newId;
  assertBatchMasterWritePayload('batches_master', sanitizedPayload, newId);

  const ensuredKeys = [...Object.keys(sanitizedPayload), 'updatedAt'];
  const headers = ensureHeaders(sheet, ensuredKeys);
  const data = sheet.getDataRange().getValues();
  if (!data || data.length === 0) throw new Error('Sheet batches_master has no header row');

  const batchIdIdx = findHeaderIndexByAliases(headers, ['batch_id']);
  const legacyIdIdx = findHeaderIndexByAliases(headers, ['id']);
  if (batchIdIdx === -1 && legacyIdIdx === -1) {
    throw new Error('ID column not found in batches_master');
  }

  let targetRowIdx = -1;
  for (let i = 1; i < data.length; i++) {
    const currentBatchId = batchIdIdx === -1 ? '' : normalizeMasterRenameId(data[i][batchIdIdx]);
    const currentLegacyId = legacyIdIdx === -1 ? '' : normalizeMasterRenameId(data[i][legacyIdIdx]);
    if (isSameMasterRenameId(currentBatchId, oldId) || isSameMasterRenameId(currentLegacyId, oldId)) {
      targetRowIdx = i;
      break;
    }
  }

  if (targetRowIdx === -1) throw new Error(`Record ${oldId} not found in batches_master`);

  if (!isSameMasterRenameId(oldId, newId)) {
    for (let i = 1; i < data.length; i++) {
      if (i === targetRowIdx) continue;
      const currentBatchId = batchIdIdx === -1 ? '' : normalizeMasterRenameId(data[i][batchIdIdx]);
      const currentLegacyId = legacyIdIdx === -1 ? '' : normalizeMasterRenameId(data[i][legacyIdIdx]);
      if (isSameMasterRenameId(currentBatchId, newId) || isSameMasterRenameId(currentLegacyId, newId)) {
        throw new Error(`Duplicate Record: A record with ID '${newId}' already exists in batches_master.`);
      }
    }
  }

  const existingRow = data[targetRowIdx];
  const merged = {};
  headers.forEach((header, index) => {
    merged[header] = existingRow[index];
  });
  Object.keys(sanitizedPayload).forEach((key) => {
    merged[key] = sanitizedPayload[key];
  });
  if (batchIdIdx !== -1) merged[headers[batchIdIdx]] = newId;
  if (legacyIdIdx !== -1) merged[headers[legacyIdIdx]] = newId;
  merged.updatedAt = new Date().toISOString();

  const rowValues = headers.map((header) => toSheetCellValue(merged[header]));
  sheet.getRange(targetRowIdx + 1, 1, 1, headers.length).setValues([rowValues]);
}

function renameBatchReference(oldId, newId, record) {
  const payload = { ...(record || {}), batch_id: newId };
  updateBatchMasterRowWithRenamedId(oldId, newId, payload);

  const counts = {
    batches_master: 1,
    batches_master_parentBulkBatchId: replaceIdValuesInColumn(
      'batches_master',
      ['parentBulkBatchId', 'parent_bulk_batch_id', 'parent_bulk_id', 'bulk_parent_batch_id'],
      oldId,
      newId
    ),
    batch_events_ledger_batch_id: replaceIdValuesInColumn('batch_events_ledger', ['batch_id'], oldId, newId),
    batch_costing_ledger_batch_id: replaceIdValuesInColumn('batch_costing_ledger', ['batch_id'], oldId, newId),
    bpr_snapshots_batch_id: replaceIdValuesInColumn('bpr_snapshots', ['batch_id'], oldId, newId),
    batch_material_usage_batch_id: replaceIdValuesInColumn('batch_material_usage', ['batch_id'], oldId, newId),
    inventory_ledger_batchNumber: replaceIdValuesInColumn(
      'inventory_ledger',
      ['batchNumber', 'batch_number', 'batch_id', 'batchid'],
      oldId,
      newId,
      'PRODUCT'
    )
  };
  counts.totalAffected = sumRenameCounts(counts);
  return counts;
}

function handleBatchReferenceRename(body) {
  if (!body || typeof body !== 'object') {
    throw new Error('batch_reference_rename requires a JSON object payload.');
  }

  const oldId = normalizeMasterRenameId(body.oldId);
  const newId = normalizeMasterRenameId(body.newId);
  const user = String(body.user || '').trim();
  const record = body.record && typeof body.record === 'object' ? body.record : {};

  if (!oldId || !newId) {
    throw new Error('batch_reference_rename requires non-empty oldId and newId.');
  }

  let counts = {};
  if (isSameMasterRenameId(oldId, newId)) {
    updateBatchMasterRowWithRenamedId(oldId, newId, record);
    counts = { totalAffected: 1 };
  } else {
    counts = renameBatchReference(oldId, newId, record);
  }

  appendMasterRenameAuditLog('BATCH', oldId, newId, user, counts);
  SpreadsheetApp.flush();

  return {
    success: true,
    entityType: 'BATCH',
    oldId,
    newId,
    counts
  };
}

function handleMasterIdRename(body) {
  if (!body || typeof body !== 'object') {
    throw new Error('master_id_rename requires a JSON object payload.');
  }

  const entityType = String(body.entityType || '').trim().toUpperCase();
  const oldId = normalizeMasterRenameId(body.oldId);
  const newId = normalizeMasterRenameId(body.newId);
  const user = String(body.user || '').trim();
  const record = body.record && typeof body.record === 'object' ? body.record : {};

  if (!oldId || !newId) {
    throw new Error('master_id_rename requires non-empty oldId and newId.');
  }
  if (entityType !== 'PRODUCT' && entityType !== 'COMPONENT') {
    throw new Error("master_id_rename.entityType must be 'PRODUCT' or 'COMPONENT'.");
  }

  let counts = {};
  if (isSameMasterRenameId(oldId, newId)) {
    if (entityType === 'PRODUCT') {
      updateRow('products_master', oldId, { ...(record || {}), sku_id: newId });
    } else {
      updateRow('items_master', oldId, { ...(record || {}), component_id: newId });
    }
    counts = { totalAffected: 1 };
  } else if (entityType === 'PRODUCT') {
    counts = renameProductMasterId(oldId, newId, record);
  } else {
    counts = renameComponentMasterId(oldId, newId, record);
  }

  appendMasterRenameAuditLog(entityType, oldId, newId, user, counts);
  SpreadsheetApp.flush();

  return {
    success: true,
    entityType,
    oldId,
    newId,
    counts
  };
}

/**
 * Aggregates all sheets into a single sync object.
 */
function syncAllData() {
  return {
    items: getTableData('items_master'),
    products: getTableData('products_master'),
    transactions: getTableData('inventory_ledger'),
    raw_component_lot: getTableData('raw_component_lot'),
    recipes: getTableData('recipes'),
    documents: getTableData('documents'),
    categories: getTableData('items_category_master'),
    batches: getTableData('batches_master'),
    batch_events: getTableData('batch_events_ledger'),
    batch_costs: getTableData('batch_costing_ledger'),
    batch_usage: getTableData('batch_material_usage'),
    equipment: getTableData('equipment_master'),
    bpr_snapshots: getTableData('bpr_snapshots')
  };
}

/**
 * Generic Read: Maps sheet rows to JSON objects using headers.
 */
function getTableData(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  const headers = values[0];
  return values.slice(1).map(row => {
    const obj = {};
    headers.forEach((header, i) => {
      let val = row[i];
      if (typeof val === 'string' && (val.trim().startsWith('{') || val.trim().startsWith('['))) {
        try { val = JSON.parse(val); } catch (e) {}
      }
      obj[header] = val;
    });
    return obj;
  });
}

function insertRow(sheetName, data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
  let payload = data || {};
  if (sheetName === 'batches_master') {
    migrateBatchesMasterSchema(sheet);
    payload = sanitizeBatchMasterPayload(payload);
  }
  assertBatchMasterWritePayload(sheetName, payload);
  
  // Specific migration for items_master
  if (sheetName === 'items_master') {
    migrateItemsMasterSchema(sheet);
  }
  
  // Specific migration for products_master
  if (sheetName === 'products_master') {
    migrateProductsMasterSchema(sheet);
  }

  let headers = [];
  if (sheetName === 'inventory_ledger') {
    headers = migrateInventoryLedgerSchema(sheet);
    assertInventoryLedgerHeaders(headers);
    payload = sanitizeInventoryLedgerPayload(payload);
    assertNoDuplicateProductQcRelease(sheet, headers, payload);
  } else {
    // Ensure system fields are included in headers
    const systemFields = ['createdAt', 'updatedAt', 'schemaVersion'];
    const allKeys = [...Object.keys(payload), ...systemFields];
    headers = ensureHeaders(sheet, allKeys);
  }

  // DUPLICATE CHECK: Prevent creating a record if ID already exists
  const idColIdx = findIdColumnIndex(headers, sheetName);
  
  // Determine which field in the payload corresponds to the ID column
  let idField = '';
  const idPatterns = ['doc_id', 'log_id', 'snapshot_id', 'batch_id', 'sku_id', 'component_id', 'qc_number', 'report_id', 'id', 'txnId', 'txn_id'];
  for (const pattern of idPatterns) {
    if (payload[pattern] !== undefined) {
      idField = pattern;
      break;
    }
  }

  // Only perform duplicate check if we found both a column in the sheet and a field in the payload
  if (idColIdx !== -1 && idField && payload[idField]) {
    const newId = payload[idField].toString().trim().toLowerCase();
    const sheetData = sheet.getDataRange().getValues();
    // Start at 1 to skip header
    for (let i = 1; i < sheetData.length; i++) {
      const existingId = sheetData[i][idColIdx]?.toString().trim().toLowerCase();
      if (existingId === newId) {
        throw new Error(`Duplicate Record: A record with ID '${payload[idField]}' already exists in ${sheetName}.`);
      }
    }
  }

  const timestamp = new Date().toISOString();
  const record = { ...payload, createdAt: timestamp, updatedAt: timestamp, schemaVersion: SCHEMA_VERSION };
  
  const rowValues = headers.map(h => {
    let val = sheetName === 'inventory_ledger'
      ? getInventoryLedgerRecordValueForHeader(h, record)
      : record[h];
    return (typeof val === 'object' && val !== null) ? JSON.stringify(val) : (val === undefined ? "" : val);
  });
  sheet.appendRow(rowValues);
  SpreadsheetApp.flush();
  return record;
}

function updateRow(sheetName, id, updates) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet ${sheetName} not found`);
  let payload = updates || {};
  if (sheetName === 'batches_master') {
    migrateBatchesMasterSchema(sheet);
    payload = sanitizeBatchMasterPayload(payload);
  }
  assertBatchMasterWritePayload(sheetName, payload, id);
  
  if (sheetName === 'items_master') migrateItemsMasterSchema(sheet);
  if (sheetName === 'products_master') migrateProductsMasterSchema(sheet);

  let currentSheetHeaders = [];
  if (sheetName === 'inventory_ledger') {
    currentSheetHeaders = migrateInventoryLedgerSchema(sheet);
    assertInventoryLedgerHeaders(currentSheetHeaders);
    payload = sanitizeInventoryLedgerPayload(payload);
  } else {
    const systemFields = ['updatedAt'];
    const allKeys = [...Object.keys(payload), ...systemFields];
    ensureHeaders(sheet, allKeys);
    const dataAfterEnsure = sheet.getDataRange().getValues();
    currentSheetHeaders = dataAfterEnsure[0];
  }
  
  const data = sheet.getDataRange().getValues();
  
  const idColIdx = findIdColumnIndex(currentSheetHeaders, sheetName);
  if (idColIdx === -1) throw new Error("Unique ID column not found in sheet: " + sheetName);

  const searchId = id.toString().trim().toLowerCase();

  for (let i = 1; i < data.length; i++) {
    const cellValue = data[i][idColIdx].toString().trim().toLowerCase();
    if (cellValue === searchId) {
      const updatedRecord = { ...payload, updatedAt: new Date().toISOString() };
      const rowValues = currentSheetHeaders.map((h, index) => {
        const mappedValue = sheetName === 'inventory_ledger'
          ? getInventoryLedgerRecordValueForHeader(h, updatedRecord)
          : updatedRecord[h];
        let val = mappedValue !== undefined ? mappedValue : data[i][index];
        return (typeof val === 'object' && val !== null) ? JSON.stringify(val) : val;
      });
      
      sheet.getRange(i + 1, 1, 1, currentSheetHeaders.length).setValues([rowValues]);
      SpreadsheetApp.flush();
      return updatedRecord;
    }
  }
  throw new Error(`Record ${id} not found in sheet ${sheetName}`);
}

function deleteRow(sheetName, id) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet ${sheetName} not found`);
  
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  const idColIdx = findIdColumnIndex(headers, sheetName);
  if (idColIdx === -1) throw new Error("Unique ID column not found in sheet: " + sheetName);

  const searchId = id.toString().trim().toLowerCase();
  let deletedCount = 0;
  
  for (let i = data.length - 1; i >= 1; i--) {
    const rawVal = data[i][idColIdx];
    const cellValue = rawVal ? rawVal.toString().trim().toLowerCase() : "";
    
    if (cellValue === searchId) {
      sheet.deleteRow(i + 1);
      deletedCount++;
    }
  }
  
  if (deletedCount > 0) {
    SpreadsheetApp.flush();
    return { success: true, id, deletedCount };
  }
  throw new Error(`Record ${id} not found in sheet ${sheetName}`);
}

// --- Helpers ---

function getSheetHeaders(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol <= 0) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0];
}

function assertInventoryLedgerHeaders(headers) {
  const missing = INVENTORY_LEDGER_REQUIRED_HEADERS.filter(h => !headers.includes(h));
  if (missing.length > 0) {
    throw new Error(
      `Inventory Ledger setup issue: missing required column(s): ${missing.join(', ')}. ` +
      `Please ensure the inventory_ledger header row includes at least this required schema: ${INVENTORY_LEDGER_REQUIRED_HEADERS.join(', ')}`
    );
  }
}

function sanitizeInventoryLedgerPayload(payload) {
  if (!payload || typeof payload !== 'object') return {};

  const allowed = {};
  INVENTORY_LEDGER_CANONICAL_HEADERS.forEach(key => {
    if (payload[key] !== undefined) allowed[key] = payload[key];
  });

  const category = String(allowed.category || '').toUpperCase();
  const type = String(allowed.type || '').toUpperCase();

  if (allowed.unitSalePrice !== undefined && !(category === 'PRODUCT' && type === 'OUT')) {
    delete allowed.unitSalePrice;
  }

  return allowed;
}

function normalizeLedgerBusinessToken(value) {
  return String(value || '').trim().toUpperCase();
}

function isProductQcReleaseLedgerRecord(payload) {
  if (!payload || typeof payload !== 'object') return false;

  const batchNumber = String(payload.batchNumber || '').trim();
  if (!batchNumber) return false;

  return (
    normalizeLedgerBusinessToken(payload.type) === 'IN' &&
    normalizeLedgerBusinessToken(payload.category) === 'PRODUCT' &&
    normalizeLedgerBusinessToken(payload.reason) === 'QC RELEASE'
  );
}

function assertNoDuplicateProductQcRelease(sheet, headers, payload, recordId) {
  if (!sheet || !Array.isArray(headers) || !isProductQcReleaseLedgerRecord(payload)) return;

  const data = sheet.getDataRange().getValues();
  if (!data || data.length <= 1) return;

  const idColIdx = findIdColumnIndex(headers, 'inventory_ledger');
  const typeColIdx = findHeaderIndexByAliases(headers, ['type']);
  const categoryColIdx = findHeaderIndexByAliases(headers, ['category']);
  const batchColIdx = findHeaderIndexByAliases(headers, ['batchNumber', 'batch_number', 'batch']);
  const reasonColIdx = findHeaderIndexByAliases(headers, ['reason']);

  if (typeColIdx === -1 || categoryColIdx === -1 || batchColIdx === -1 || reasonColIdx === -1) return;

  const targetBatch = String(payload.batchNumber || '').trim().toLowerCase();
  const targetRecordId = String(recordId || '').trim().toLowerCase();

  for (let i = 1; i < data.length; i++) {
    const existingRecordId = idColIdx === -1 ? '' : String(data[i][idColIdx] || '').trim().toLowerCase();
    if (targetRecordId && existingRecordId === targetRecordId) continue;

    const rowType = normalizeLedgerBusinessToken(data[i][typeColIdx]);
    const rowCategory = normalizeLedgerBusinessToken(data[i][categoryColIdx]);
    const rowBatch = String(data[i][batchColIdx] || '').trim().toLowerCase();
    const rowReason = normalizeLedgerBusinessToken(data[i][reasonColIdx]);

    if (
      rowType === 'IN' &&
      rowCategory === 'PRODUCT' &&
      rowReason === 'QC RELEASE' &&
      rowBatch === targetBatch
    ) {
      throw new Error(
        "Duplicate QC release blocked: this batch already has an IN / PRODUCT / QC Release ledger row."
      );
    }
  }
}

function normalizeInventoryLedgerHeaderToken(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

function resolveInventoryLedgerCanonicalHeader(header) {
  const token = normalizeInventoryLedgerHeaderToken(header);
  const canonicalByToken = {};

  INVENTORY_LEDGER_CANONICAL_HEADERS.forEach((key) => {
    canonicalByToken[normalizeInventoryLedgerHeaderToken(key)] = key;
  });

  // Supported aliases for schema-resilient reads/writes.
  canonicalByToken['sales_rep'] = 'salesRep';
  canonicalByToken['salesrep'] = 'salesRep';

  return canonicalByToken[token] || null;
}

function getInventoryLedgerRecordValueForHeader(header, record) {
  const canonicalKey = resolveInventoryLedgerCanonicalHeader(header);
  if (canonicalKey && record && record[canonicalKey] !== undefined) {
    return record[canonicalKey];
  }
  return record ? record[header] : undefined;
}

function migrateInventoryLedgerSchema(sheet) {
  let headers = getSheetHeaders(sheet);
  if (!Array.isArray(headers) || headers.length === 0) return headers;

  // Legacy cleanup: remove deprecated "date" column from inventory_ledger.
  let dateRemoved = false;
  for (let idx = headers.length - 1; idx >= 0; idx--) {
    if (normalizeInventoryLedgerHeaderToken(headers[idx]) === 'date') {
      sheet.deleteColumn(idx + 1);
      dateRemoved = true;
    }
  }
  if (dateRemoved) {
    headers = getSheetHeaders(sheet);
  }

  // Ensure Sales Rep column exists (canonical or supported aliases).
  const hasSalesRepColumn = headers.some((header) => {
    const token = normalizeInventoryLedgerHeaderToken(header);
    return token === 'sales_rep' || token === 'salesrep';
  });
  if (!hasSalesRepColumn) {
    const lastCol = Math.max(sheet.getLastColumn(), 0);
    sheet.getRange(1, lastCol + 1, 1, 1).setValues([['salesRep']]);
    headers = getSheetHeaders(sheet);
  }

  return headers;
}

function findIdColumnIndex(headers, sheetName) {
  const normalizedHeaders = headers.map(h => h.toString().toLowerCase().replace(/[\s_-]+/g, '_'));
  let patterns = [];
  
  // strict identity mappings
  if (sheetName === 'raw_component_lot') {
    patterns = ['qc_number', 'qc_#', 'qc#', 'qc_id', 'lot_number', 'batch_number'];
  } else if (sheetName === 'items_master') {
    patterns = ['component_id', 'id'];
  } else if (sheetName === 'products_master') {
    patterns = ['sku_id', 'id'];
  } else if (sheetName === 'inventory_ledger') {
    patterns = ['id', 'txn_id', 'transaction_id'];
  } else if (sheetName === 'batches_master') {
    // Canonical: prefer `batch_id`; keep `id` and `batch_number` as legacy fallbacks.
    patterns = ['batch_id', 'id', 'batch_number'];
  } else if (sheetName === 'system_audit_log') {
    patterns = ['log_id', 'id'];
  } else if (sheetName === 'planning_reports') {
    patterns = ['report_id', 'id'];
  } else if (sheetName === 'documents') {
    patterns = ['doc_id', 'id'];
  } else {
    patterns = [
      'doc_id', 'log_id', 'snapshot_id', 'batch_id', 'sku_id', 'component_id', 
      'qc_number', 'lot_number', 
      'txn_id', 'txnid', 'transaction_id', 
      'batch_number', 'batch',
      'item_id', 'record_id', 'report_id',
      'id'
    ];
  }
  
  for (const pattern of patterns) {
    const idx = normalizedHeaders.indexOf(pattern);
    if (idx !== -1) return idx;
  }
  
  // Ultimate fallback
  if (sheetName) {
     const idx = normalizedHeaders.indexOf('id');
     if (idx !== -1) return idx;
  }
  
  return -1;
}

function migrateItemsMasterSchema(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) return;
  const range = sheet.getRange(1, 1, 1, lastCol);
  const headers = range.getValues()[0];
  let changed = false;
  const unitIdx = headers.indexOf('unit');
  const subIdx = headers.indexOf('subcategory');
  
  if (unitIdx !== -1 && subIdx === -1) {
    headers[unitIdx] = 'subcategory';
    changed = true;
  }
  
  if (changed) {
    range.setValues([headers]);
  }
}

function migrateProductsMasterSchema(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) return;
  const headerRange = sheet.getRange(1, 1, 1, lastCol);
  const headers = headerRange.getValues()[0];
  let changed = false;
  const pkgIdx = headers.findIndex(h => h.toString().trim().toLowerCase() === 'packaging_type');
  const unitIdx = headers.findIndex(h => h.toString().trim().toLowerCase() === 'default_unit');
  
  if (pkgIdx !== -1 && unitIdx === -1) {
    headers[pkgIdx] = 'default_unit';
    changed = true;
  }
  
  if (changed) {
    headerRange.setValues([headers]);
  }
}

function migrateBatchesMasterSchema(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol <= 0) return;

  // Ensure canonical headers exist before value migration.
  const canonicalHeaders = ['status', 'batchType', 'parentBulkBatchId'];
  ensureHeaders(sheet, canonicalHeaders);

  const data = sheet.getDataRange().getValues();
  if (!data || data.length === 0) return;
  const headers = data[0];

  const statusIdx = findHeaderIndexByAliases(headers, ['status']);
  const batchTypeIdx = findHeaderIndexByAliases(headers, ['batchType']);
  const parentIdx = findHeaderIndexByAliases(headers, ['parentBulkBatchId']);

  const statusLegacyIdxs = [
    findHeaderIndexByAliases(headers, ['current_status']),
    findHeaderIndexByAliases(headers, ['batch_status']),
    findHeaderIndexByAliases(headers, ['state'])
  ].filter(i => i !== -1);

  const batchTypeLegacyIdx = findHeaderIndexByAliases(headers, ['batch_type']);
  const parentLegacyIdxs = [
    findHeaderIndexByAliases(headers, ['parent_bulk_batch_id']),
    findHeaderIndexByAliases(headers, ['parent_bulk_id']),
    findHeaderIndexByAliases(headers, ['bulk_parent_batch_id'])
  ].filter(i => i !== -1);

  let rowsChanged = false;
  for (let i = 1; i < data.length; i++) {
    if (statusIdx !== -1 && isSheetCellEmpty(data[i][statusIdx])) {
      for (const idx of statusLegacyIdxs) {
        if (!isSheetCellEmpty(data[i][idx])) {
          data[i][statusIdx] = data[i][idx];
          rowsChanged = true;
          break;
        }
      }
    }

    if (batchTypeIdx !== -1 && batchTypeLegacyIdx !== -1 && isSheetCellEmpty(data[i][batchTypeIdx]) && !isSheetCellEmpty(data[i][batchTypeLegacyIdx])) {
      data[i][batchTypeIdx] = data[i][batchTypeLegacyIdx];
      rowsChanged = true;
    }

    if (parentIdx !== -1 && isSheetCellEmpty(data[i][parentIdx])) {
      for (const idx of parentLegacyIdxs) {
        if (!isSheetCellEmpty(data[i][idx])) {
          data[i][parentIdx] = data[i][idx];
          rowsChanged = true;
          break;
        }
      }
    }
  }

  if (rowsChanged && data.length > 1) {
    sheet.getRange(2, 1, data.length - 1, headers.length).setValues(data.slice(1));
  }

  // Remove deprecated headers after migration.
  const staleTokens = new Set([
    'current_status',
    'batch_status',
    'state',
    'batch_type',
    'parent_bulk_batch_id',
    'parent_bulk_id',
    'bulk_parent_batch_id'
  ]);
  const latestHeaders = getSheetHeaders(sheet);
  const staleIndexes = [];
  for (let i = 0; i < latestHeaders.length; i++) {
    if (staleTokens.has(normalizeMasterRenameToken(latestHeaders[i]))) {
      staleIndexes.push(i);
    }
  }
  staleIndexes.sort((a, b) => b - a).forEach(idx => sheet.deleteColumn(idx + 1));
}

function ensureHeaders(sheet, keys) {
  let lastCol = sheet.getLastColumn();
  if (lastCol === 0) {
    sheet.getRange(1, 1, 1, keys.length).setValues([keys]);
    return keys;
  }
  
  const headersRange = sheet.getRange(1, 1, 1, lastCol);
  const currentHeaders = headersRange.getValues()[0];
  const missing = keys.filter(k => !currentHeaders.includes(k));
  
  if (missing.length > 0) {
    sheet.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
    return [...currentHeaders, ...missing];
  }
  
  return currentHeaders;
}

function assertBatchMasterWritePayload(sheetName, payload, recordId) {
  if (sheetName !== 'batches_master') return;
  const batchId = payload && payload.batch_id !== undefined && payload.batch_id !== null
    ? String(payload.batch_id).trim()
    : '';
  if (!batchId) {
    throw new Error("batches_master write rejected: non-empty 'batch_id' is required.");
  }

  if (recordId !== undefined && recordId !== null) {
    const routeId = String(recordId).trim();
    if (routeId && batchId.toLowerCase() !== routeId.toLowerCase()) {
      throw new Error("batches_master write rejected: payload.batch_id must match route ID.");
    }
  }
}

function errorResponse(message, code = 400) {
  const response = { error: message, status: code };
  return ContentService.createTextOutput(JSON.stringify(response)).setMimeType(ContentService.MimeType.JSON);
}

function successResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
