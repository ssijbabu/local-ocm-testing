# Shared settings and helpers, sourced by the other scripts. Every setting can be overridden from
# the environment, e.g. KIND_NODE_IMAGE=kindest/node:v1.33.1 ./scripts/up.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

HUB_CLUSTER="${HUB_CLUSTER:-ocm-hub}"
# ocm-member2 was removed to save resources (one Docker VM runs every cluster); its overlays are kept,
# so MEMBER_CLUSTERS="ocm-member1 ocm-member2" ./scripts/up.sh brings it back.
MEMBER_CLUSTERS=(${MEMBER_CLUSTERS:-ocm-member1})
KIND_NODE_IMAGE="${KIND_NODE_IMAGE:-}"

# Lifetime of the hub bootstrap token the member clusters join with.
BOOTSTRAP_TOKEN_DURATION="${BOOTSTRAP_TOKEN_DURATION:-24h}"

ctx() { echo "kind-$1"; }

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

# retry <attempts> <sleep-seconds> <command...>
retry() {
  local attempts=$1 delay=$2 i
  shift 2
  for ((i = 1; i <= attempts; i++)); do
    "$@" && return 0
    sleep "$delay"
  done
  echo "command failed after $attempts attempts: $*" >&2
  return 1
}
