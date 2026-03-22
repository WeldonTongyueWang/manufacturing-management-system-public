# Header Policy (Keep vs Deprecate)

This policy defines canonical Google Sheet headers to keep, plus legacy names that remain backward-compatible through alias mapping.

## Core Policy

| Keep (canonical) | Deprecate (still supported) | Notes |
|---|---|---|
| `id` | `txn_id`, `txnid`, `txnId`, `transaction_id`, `transactionid`, `record_id`, `ledger_id` | Record identity field. |
| `batchNumber` | `batch_number`, `batch`, `batch_no`, `batchid`, `batch_id`, `lot_number`, `lot_no`, `lot`, `qc_number`, `qc_no`, `qc`, `qc_#`, `qc #`, `qc id`, `batch #`, `batch_#`, `lot #`, `lot_#` | Batch/lot/QC reference field. |
| `itemId` | `item_id`, `sku`, `component_id`, `component`, `material_id` | Inventory item identity. |
| `itemName` | `item_name`, `name`, `description`, `component_name`, `material_name` | Inventory display name. |
| `pricePerUnit` | `price`, `cost`, `unit_price`, `unit_cost`, `price_per_unit` | Unit price/cost. |
| `productSku` | `product_sku`, `sku`, `product`, `product_id` | Batch/Product references. |
| `productName` | `product_name`, `name`, `sku_name`, `product_label` | Product display name. |
| `plannedQuantity` | `planned_qty`, `planned_quantity`, `target_qty`, `plan_qty` | Planned batch quantity. |
| `actualYield` | `actual_yield`, `yield`, `qty_actual`, `actual_qty` | Actual achieved quantity. |
| `unitProductionCost` | `unit_production_cost`, `unit_cost`, `cost_per_kg`, `unit_cost_per_kg` | Batch unit production cost. |
| `posted_at` | `date`, `timestamp`, `posted_on`, `posting_date` | Cost posting timestamp. |
| `default_unit` | `default_uom`, `uom`, `u_o_m`, `packaging_type`, `packaging` | Product/component default UOM. |
| `subcategory` | `unit`, `size`, `variant` | For item master legacy shape. |
| `supplier` | `supplier_name`, `vendor`, `source`, `supplier_code` | Supplier/source value. |

## Important Rule

- `batch_id` is treated as a batch reference alias for `batchNumber`, not a record identity alias for `id`.
- This avoids identity conflicts in `inventory_ledger`.

