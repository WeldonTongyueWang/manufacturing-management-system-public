# Manufacturing Management System (MMS) — High-Level System Design

## 1. Executive Summary
MMS solves a core manufacturing operations problem: keeping inventory, production, quality release, and dispatch decisions aligned to one auditable data truth.
The architecture is intentionally lightweight (React frontend + API-mediated Google Sheets backend) to reduce operational overhead today, while preserving stable IDs, event-ledger semantics, and schema contracts so storage can be upgraded later with minimal domain-layer change.

## 2. High-Level Architecture

### 2.1 Layered Structure
1. **Frontend Layer (React + TypeScript, Vite)**
   Operator-facing workflows for master data, inventory, manufacturing planning, batch handling, and role-based views.

2. **Business Logic Layer (Client domain services + validation)**
   Deterministic planning, stock derivation, batch status logic, pricing, schema normalization, and transaction validation.

3. **Storage/API Layer (Express proxy + Google Apps Script + Google Sheets)**
   API gateway enforces access rules and request contracts; Apps Script performs schema-aware CRUD and cross-sheet integrity operations; Sheets persist all operational datasets.

4. **External Integrations**
   Firebase Authentication (identity), Google Gemini proxy (optional AI generation), Google Cloud Run deployment runtime.

### 2.2 Separation of Concerns
- UI handles input, orchestration, and presentation.
- Domain services handle planning/ledger computations independent of storage engine.
- API gateway handles authorization and entity-level access control.
- Apps Script handles persistence, schema enforcement, and sheet-level migrations.
- Sheets store canonical operational records.

## 3. Core Modules (Conceptual)

### Master Data
- **Purpose:** Maintain controlled definitions for components, products, categories, BOMs, and key defaults.
- **Source of truth:** `items_master`, `products_master`, `items_category_master`, `recipes`.
- **Key data entities:** `component_id`, `sku_id`, BOM lines, category codes, default units.
- **Key risks prevented:** ID drift across modules, BOM ambiguity, inconsistent naming, orphaned references.

### Inventory Management
- **Purpose:** Record all stock movements and derive live stock positions from ledger events.
- **Source of truth:** `inventory_ledger` (plus lot/batch metadata for status gating).
- **Key data entities:** transaction ID (`TXN-*`), `itemId`, `batchNumber`, quantity, location, event timestamps.
- **Key risks prevented:** manual stock overwrite, hidden stock mutations, inconsistent location balances, unavailable stock usage.

### Manufacturing Planning
- **Purpose:** Convert production plans into material requirements, feasibility checks, and reorder signals.
- **Source of truth:** BOM + ledger-derived stock + supplier/open PO data.
- **Key data entities:** production plan items, component requirements, shortages, costs, planning reports.
- **Key risks prevented:** planning from stale stock fields, unrecognized shortages, cost-blind scheduling.

### Batch Records
- **Purpose:** Manage production batch lifecycle from declaration to QC release and cost/event capture.
- **Source of truth:** `batches_master`, `batch_events_ledger`, `batch_costing_ledger`.
- **Key data entities:** `batch_id`, batch status timeline, overhead postings, yield/cost records.
- **Key risks prevented:** batch identity collisions, untracked status transitions, disconnected batch costing.

### Audit / Ledger
- **Purpose:** Preserve operational event history and change accountability.
- **Source of truth:** `inventory_ledger` and `system_audit_log`.
- **Key data entities:** `createdAt` (business event time), `updatedAt` (audit time), actor fields, edit reason, rename audit log entries.
- **Key risks prevented:** untraceable edits, silent cross-sheet renames, irreversible blind corrections.

### Access Control
- **Purpose:** Enforce least-privilege by role and operational scope.
- **Source of truth:** role policy configuration + server-side entity authorization checks.
- **Key data entities:** role IDs, tab/sub-tab scopes, view/edit permissions, user email role mapping.
- **Key risks prevented:** unauthorized reads/writes, cross-functional data leakage, uncontrolled operational actions.

## 4. Data Model Philosophy
- **Stable IDs first:** Business entities use durable IDs (`component_id`, `sku_id`, `batch_id`, lot/QC IDs, transaction IDs) as join anchors.
- **Append-first ledger model:** New business events are recorded as ledger entries; correction paths are controlled and auditable.
- **Event-based time semantics:** `createdAt` represents business event time; `updatedAt` is audit/update time.
- **Schema resilience by contract:** Canonical headers + alias normalization allow backward compatibility with evolving sheet schemas.
- **Sheets treated as structured database:** Header enforcement, ID duplication checks, schema migration hooks, and typed normalization provide database-like discipline over spreadsheet storage.

## 5. Operational Safety Design
- **Double-deduction prevention:** Dispatch staging validates per-batch availability before commit; duplicate-window checks block repeated OUT events for sensitive dual-path items.
- **Traceability chain:** Component lot (`qc_number`) -> ledger movement (`batchNumber`) -> production batch (`batch_id`) -> dispatch/release records.
- **Quarantine and release flow:** Lots/batches remain on hold until QC pass; only released records enter active inventory calculations.
- **Validation philosophy:** Defensive validation at multiple layers (UI, domain schema checks, API auth checks, backend schema checks) with fail-safe handling and rollback where split-state risk exists.

## 6. Upgrade-Ready Storage Strategy
- **Storage abstraction:** UI and domain logic call service interfaces; normalization and canonical schema contracts isolate storage-specific quirks.
- **Contained migration boundary:** Replacing Google Sheets with Firestore primarily impacts adapter/proxy persistence layer, not domain calculations or UI workflows.
- **Why migration is low-friction:** Stable IDs, canonical payload contracts, and role-based API boundaries are storage-agnostic architectural assets.

## 7. Architectural Diagram Description (Textual)

### 7.1 Diagram Layout (Top to Bottom, Layered)
1. **Users & Roles** box at top.
2. **Frontend (React + TS)** box below.
3. **Business Logic Services** box below frontend.
4. **API Gateway (Express)** box below services.
5. **Apps Script Controller** box below API gateway.
6. **Google Sheets Data Store** as grouped table boxes at bottom.
7. **External Systems** (Firebase Auth, Gemini) as side boxes connected to frontend/API.

### 7.2 Recommended Boxes
- Frontend App
- Domain Services (Planning, Ledger, Validation, Batch Logic)
- Access Policy Engine
- Sync/Write API
- Apps Script Router + Schema Guard
- Sheets Collections:
  - Master Data
  - Inventory Ledger
  - Lot Registry
  - Batch Master / Events / Costs
  - Audit Log

### 7.3 Arrow Directions
- Users -> Frontend (actions)
- Frontend <-> API Gateway (sync/read/write)
- API Gateway <-> Apps Script (proxied calls)
- Apps Script <-> Sheets (CRUD + schema enforcement)
- Sheets -> Frontend (synced state for decisions)
- Frontend <-> Firebase Auth (identity/session)
- API Gateway <-> Gemini (optional AI generation)

### 7.4 LinkedIn-Friendly Visual Concept
- Minimal palette, flat boxes, thin arrows, white background.
- Single vertical flow with short side integrations.
- Keep labels noun-based and short (no paragraph text inside diagram).
- Add one footer line: **"Single Source of Truth via Event Ledger + Stable IDs."**
