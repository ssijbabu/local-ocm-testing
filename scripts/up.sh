#!/usr/bin/env bash
# End to end: clusters, Flux, hub, members, accept, smoke test.
set -euo pipefail
dir="$(dirname "$0")"
"$dir/01-create-clusters.sh"
"$dir/02-install-flux.sh"
"$dir/03-install-hub.sh"
"$dir/04-install-members.sh"
"$dir/05-accept-members.sh"
"$dir/06-verify.sh"
