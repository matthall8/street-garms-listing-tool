#!/usr/bin/env bash
# Build the image locally, push it to Artifact Registry and deploy it to Cloud
# Run by digest. Procedure and one-off setup: deploy/README.md.
#
# Usage: deploy/deploy.sh
set -euo pipefail

# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

# --- Steps -------------------------------------------------------------------

# Refuse a dirty tree, untracked files included. The image is built from the
# commit (git archive), but this script and the settings in lib.sh are read
# from disk: an uncommitted edit to either would deploy something no commit
# records. deploy/config.env is ignored, so it doesn't count.
require_clean_tree() {
  if [ -n "$(git status --porcelain)" ]; then
    echo "working tree is not clean; commit or stash first:" >&2
    git status --short >&2
    exit 1
  fi
  COMMIT="$(git rev-parse HEAD)"
  IMAGE="${REGISTRY}/${IMAGE_NAME}:${COMMIT}"
  echo "commit $COMMIT"
}

# Deploy only commits on origin/main: reviewed, through CI, and on GitHub, so
# the image's commit tag always names a commit others can see.
require_on_main() {
  git fetch --quiet origin main
  if ! git merge-base --is-ancestor HEAD origin/main; then
    echo "commit is not on origin/main; merge the PR, then git switch main && git pull" >&2
    exit 1
  fi
  echo "on origin/main"
}

# Digest of the image tagged with this commit, or empty if there is none yet.
registry_digest() {
  run_gcloud artifacts docker images describe "$IMAGE" \
    --format='value(image_summary.digest)' 2>/dev/null || true
}

# Build and push unless this commit's image is already in the registry. Tags
# are immutable, and rebuilding the same commit gives a different digest, so
# the image already pushed for this commit is the one to deploy.
build_and_push() {
  DIGEST="$(registry_digest)"
  if [ -n "$DIGEST" ]; then
    echo "image for this commit already pushed; reusing it"
  else
    docker info >/dev/null 2>&1 || { echo "Docker isn't running" >&2; exit 1; }
    # Build from the commit, not the disk: the context is exactly HEAD's
    # tracked files, filtered by its .dockerignore.
    # COMMIT names the image's commit in the app's log record (Dockerfile).
    git archive --format=tar HEAD \
      | docker build --platform linux/amd64 --build-arg COMMIT="$COMMIT" -t "$IMAGE" -
    docker push "$IMAGE"
    DIGEST="$(registry_digest)"
  fi
  if ! [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    echo "couldn't read the pushed image's digest from the registry" >&2
    exit 1
  fi
  echo "digest $DIGEST"
}

# The database, bucket and Sheet settings are plain environment variables
# (service_env, deploy/lib.sh); an image from before a setting ignores it.
# There is no database password: the app logs in through the Cloud SQL
# connector with IAM authentication (ADR-0008, Amendments).
deploy_service() {
  run_gcloud run deploy "$SERVICE" \
    --region "$REGION" \
    --image "${REGISTRY}/${IMAGE_NAME}@${DIGEST}" \
    --no-allow-unauthenticated \
    --iap \
    --service-account "$RUNTIME_SA" \
    --set-secrets "${SECRET_ENV}=${SECRET_NAME}:${SECRET_VERSION}" \
    --set-env-vars "$(service_env)" \
    --memory "$MEMORY" \
    --timeout "$TIMEOUT" \
    --concurrency "$CONCURRENCY" \
    --max-instances "$MAX_INSTANCES" \
    --min-instances "$MIN_INSTANCES"
}

# Grant IAP access to each member in config.env. Adds only: removing someone
# is a console or remove-iam-policy-binding step (deploy/README.md).
grant_iap_access() {
  local member
  for member in $IAP_MEMBERS; do
    run_gcloud iap web add-iam-policy-binding \
      --resource-type=cloud-run --service="$SERVICE" --region="$REGION" \
      --member="$member" --role=roles/iap.httpsResourceAccessor >/dev/null
  done
  echo "IAP access granted to $(echo $IAP_MEMBERS | wc -w | tr -d ' ') member(s)"
}

# A request with no sign-in must be redirected to Google sign-in. A 502 means
# the service has no OAuth client yet (deploy/README.md, step 4).
check_iap() {
  local url code
  url="$(run_gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
  code="$(curl -s -o /dev/null -w '%{http_code}' "$url/")"
  echo "service URL: $url"
  if [ "$code" = 302 ]; then
    echo "unauthenticated request: 302 to sign-in (IAP is working)"
  else
    echo "unauthenticated request: $code, expected 302. See deploy/README.md, step 4." >&2
    exit 1
  fi
}

main() {
  step "Checking working tree";   require_clean_tree
  step "Checking commit";         require_on_main
  step "Image";                   build_and_push
  step "Deploying $SERVICE";      deploy_service
  # Check before granting: in a project with no organisation, users can only
  # be added once the OAuth client exists.
  step "Checking IAP";            check_iap
  step "IAP access";              grant_iap_access
  step "Done. Run deploy/read-back.sh to check the settings."
}

main "$@"
