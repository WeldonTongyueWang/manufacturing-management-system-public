#!/usr/bin/env bash
set -euo pipefail

required_vars=(
  GCP_PROJECT
  GCP_REGION
  CLOUD_RUN_SERVICE
  GOOGLE_SHEETS_API_URL
  GEMINI_API_KEY
  VITE_FIREBASE_API_KEY
  VITE_FIREBASE_AUTH_DOMAIN
  VITE_FIREBASE_PROJECT_ID
  VITE_FIREBASE_STORAGE_BUCKET
  VITE_FIREBASE_MESSAGING_SENDER_ID
  VITE_FIREBASE_APP_ID
  VITE_FIREBASE_MEASUREMENT_ID
)

for var_name in "${required_vars[@]}"; do
  if [[ -z "${!var_name:-}" ]]; then
    echo "Missing required env var: ${var_name}" >&2
    exit 1
  fi
done

RUNTIME_SA="${RUNTIME_SA:-mms-runtime@${GCP_PROJECT}.iam.gserviceaccount.com}"
ARTIFACT_REPO="${ARTIFACT_REPO:-mms-images}"
VITE_SYNC_BOOTSTRAP_MODE="${VITE_SYNC_BOOTSTRAP_MODE:-split}"
TEMP_BUILD_ENV_FILE=".env.production.local"

git_sha="$(git rev-parse --short HEAD 2>/dev/null || true)"
git_sha="${git_sha//[^a-z0-9]/}"
timestamp_utc="$(date -u +%Y%m%d%H%M%S)"
default_build_id="${timestamp_utc}"
if [[ -n "${git_sha}" ]]; then
  default_build_id="${default_build_id}-${git_sha}"
fi
BUILD_ID="${BUILD_ID:-${default_build_id}}"

IMAGE_TAG="${IMAGE_TAG:-${BUILD_ID}}"
IMAGE_URI="${IMAGE_URI:-${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/${ARTIFACT_REPO}/${CLOUD_RUN_SERVICE}:${IMAGE_TAG}}"

default_revision_suffix="r$(date -u +%y%m%d%H%M%S)"
if [[ -n "${git_sha}" ]]; then
  default_revision_suffix="${default_revision_suffix}-${git_sha}"
fi
REVISION_SUFFIX="${REVISION_SUFFIX:-${default_revision_suffix}}"

cleanup() {
  rm -f "${TEMP_BUILD_ENV_FILE}"
}

trap cleanup EXIT

echo "Ensuring runtime service account exists: ${RUNTIME_SA}"
if ! gcloud iam service-accounts describe "${RUNTIME_SA}" --project "${GCP_PROJECT}" >/dev/null 2>&1; then
  sa_name="${RUNTIME_SA%@*}"
  sa_name="${sa_name##*/}"
  gcloud iam service-accounts create "${sa_name}" \
    --project "${GCP_PROJECT}" \
    --display-name="MMS Cloud Run Runtime"
fi

echo "Ensuring Artifact Registry repository exists: ${ARTIFACT_REPO}"
if ! gcloud artifacts repositories describe "${ARTIFACT_REPO}" \
  --location "${GCP_REGION}" \
  --project "${GCP_PROJECT}" >/dev/null 2>&1; then
  gcloud artifacts repositories create "${ARTIFACT_REPO}" \
    --location "${GCP_REGION}" \
    --repository-format docker \
    --project "${GCP_PROJECT}" \
    --description "Container images for ${CLOUD_RUN_SERVICE}"
fi

echo "Preparing explicit Vite production env for Cloud Build..."
cat > "${TEMP_BUILD_ENV_FILE}" <<EOF
VITE_FIREBASE_API_KEY=${VITE_FIREBASE_API_KEY}
VITE_FIREBASE_AUTH_DOMAIN=${VITE_FIREBASE_AUTH_DOMAIN}
VITE_FIREBASE_PROJECT_ID=${VITE_FIREBASE_PROJECT_ID}
VITE_FIREBASE_STORAGE_BUCKET=${VITE_FIREBASE_STORAGE_BUCKET}
VITE_FIREBASE_MESSAGING_SENDER_ID=${VITE_FIREBASE_MESSAGING_SENDER_ID}
VITE_FIREBASE_APP_ID=${VITE_FIREBASE_APP_ID}
VITE_FIREBASE_MEASUREMENT_ID=${VITE_FIREBASE_MEASUREMENT_ID}
VITE_SYNC_BOOTSTRAP_MODE=${VITE_SYNC_BOOTSTRAP_MODE}
EOF

echo "Building image from current workspace..."
echo "Image URI: ${IMAGE_URI}"
echo "VITE_SYNC_BOOTSTRAP_MODE: ${VITE_SYNC_BOOTSTRAP_MODE}"
gcloud builds submit \
  --project "${GCP_PROJECT}" \
  --tag "${IMAGE_URI}" \
  .

existing_service_env="$(gcloud run services describe "${CLOUD_RUN_SERVICE}" \
  --project "${GCP_PROJECT}" \
  --region "${GCP_REGION}" \
  --format=export 2>/dev/null || true)"

if [[ "${existing_service_env}" == *"name: GEMINI_API_KEY"* && "${existing_service_env}" == *"secretKeyRef:"* ]]; then
  echo "Removing existing secret-backed GEMINI_API_KEY binding from Cloud Run service..."
  gcloud run services update "${CLOUD_RUN_SERVICE}" \
    --project "${GCP_PROJECT}" \
    --region "${GCP_REGION}" \
    --remove-secrets "GEMINI_API_KEY"
fi

echo "Deploying ${CLOUD_RUN_SERVICE} to ${GCP_REGION} in project ${GCP_PROJECT}..."
echo "Using revision suffix: ${REVISION_SUFFIX}"

gcloud run deploy "${CLOUD_RUN_SERVICE}" \
  --project "${GCP_PROJECT}" \
  --region "${GCP_REGION}" \
  --image "${IMAGE_URI}" \
  --revision-suffix "${REVISION_SUFFIX}" \
  --service-account "${RUNTIME_SA}" \
  --set-env-vars "GOOGLE_SHEETS_API_URL=${GOOGLE_SHEETS_API_URL},GEMINI_API_KEY=${GEMINI_API_KEY},APP_BUILD_ID=${BUILD_ID}"

echo "Ensuring traffic follows the latest revision..."
gcloud run services update-traffic "${CLOUD_RUN_SERVICE}" \
  --project "${GCP_PROJECT}" \
  --region "${GCP_REGION}" \
  --to-latest >/dev/null

service_url="$(gcloud run services describe "${CLOUD_RUN_SERVICE}" \
  --project "${GCP_PROJECT}" \
  --region "${GCP_REGION}" \
  --format='value(status.url)')"

echo "Deployment submitted."
echo "Service URL: ${service_url}"
echo "Verify version with:"
echo "curl ${service_url}/api/app-version"
