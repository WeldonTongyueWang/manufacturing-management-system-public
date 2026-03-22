# Manufacturing Management System

Vite + React + TypeScript application.

## AI-ASSISTED DEVELOPMENT RULES (NON-NEGOTIABLE)

These rules exist to prevent unintentional code changes during AI-assisted development.

- Protected areas are read-only by default. At minimum, treat operational, production, deployment, and security-sensitive paths/files as protected unless explicitly marked writable in the task.
- AI must never modify protected folders/files unless the user gives explicit written instruction for those exact paths.
- Changes must be minimal and tightly scoped to the requested files and task objective; no unrelated refactors, rewrites, or formatting churn.
- If a request would violate scope or touch protected areas, AI must stop immediately and warn instead of proceeding.
- `git diff` is the final authority on what changed. Any file not expected in diff is out of scope and must be reverted before completion.

## Prerequisites

- Node.js 18+ (recommended)

## Install

```bash
npm install
```

## Run (Development)

```bash
npm run dev
```

## Build

```bash
npm run build
```

## Runtime (Production / Cloud Run)

### Environment Variables

- Build-time browser config (Vite `VITE_*`):
  - `VITE_FIREBASE_API_KEY`
  - `VITE_FIREBASE_AUTH_DOMAIN`
  - `VITE_FIREBASE_PROJECT_ID`
  - `VITE_FIREBASE_STORAGE_BUCKET`
  - `VITE_FIREBASE_MESSAGING_SENDER_ID`
  - `VITE_FIREBASE_APP_ID`
  - `VITE_FIREBASE_MEASUREMENT_ID`
  - `VITE_SYNC_BOOTSTRAP_MODE` (optional; set to `single` to enable one-call bootstrap sync)
- Runtime server config:
  - `GOOGLE_SHEETS_API_URL`
  - `GEMINI_API_KEY`

Copy `.env.example` to `.env.local`, then populate real values. Keep populated `.env*` files untracked.

### Run Locally (Full Stack)

Use one command to run Vite + Express with `.env.local` loaded:

```bash
npm run dev:local
```

### Run Locally (Production-like)

```bash
set -a; source .env.local; set +a
npm run build
PORT=8080 npm start
```

Health check:

```bash
curl http://localhost:8080/healthz
```

### Deploy to Google Cloud Run

Use the scripted deploy flow (`scripts/deploy-cloud-run.sh`).

1) Export required variables:

```bash
export GCP_PROJECT=YOUR_GCP_PROJECT_ID
export GCP_REGION=us-west1
export CLOUD_RUN_SERVICE=manufacturing-management-system
export RUNTIME_SA=mms-runtime@YOUR_GCP_PROJECT_ID.iam.gserviceaccount.com
export GOOGLE_SHEETS_API_URL=YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL
export GEMINI_API_KEY=YOUR_GEMINI_API_KEY
export VITE_FIREBASE_API_KEY=YOUR_FIREBASE_API_KEY
export VITE_FIREBASE_AUTH_DOMAIN=YOUR_FIREBASE_AUTH_DOMAIN
export VITE_FIREBASE_PROJECT_ID=YOUR_FIREBASE_PROJECT_ID
export VITE_FIREBASE_STORAGE_BUCKET=YOUR_FIREBASE_STORAGE_BUCKET
export VITE_FIREBASE_MESSAGING_SENDER_ID=YOUR_FIREBASE_MESSAGING_SENDER_ID
export VITE_FIREBASE_APP_ID=YOUR_FIREBASE_APP_ID
export VITE_FIREBASE_MEASUREMENT_ID=YOUR_FIREBASE_MEASUREMENT_ID
export VITE_SYNC_BOOTSTRAP_MODE=split
```

2) Deploy:

```bash
npm run deploy:cloud
```

What the script does:

- Creates runtime service account if missing.
- Deploys Cloud Run from source.
- Writes a temporary `.env.production.local` so Cloud Build uses the exported `VITE_*` values explicitly.
- Defaults `VITE_SYNC_BOOTSTRAP_MODE` to `split` unless you export a different value.
- Sets `GOOGLE_SHEETS_API_URL` as runtime env var.
- Sets `GEMINI_API_KEY` as a normal Cloud Run runtime env var.

`VITE_SYNC_BOOTSTRAP_MODE` is a build-time setting, so set it before `npm run deploy:cloud`. For example:

```bash
export VITE_SYNC_BOOTSTRAP_MODE=single
npm run deploy:cloud
```

## Preview Production Build

```bash
npm run preview
```

## Check

Run the baseline project check:

```bash
npm run check
```

Current `check` runs secret scanning and build to verify security guardrails and bundling.

## Lint / Format

ESLint is not configured in this repo yet.

Check formatting:

```bash
npm run format
```

Apply formatting:

```bash
npm run format:write
```
