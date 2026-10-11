#!/usr/bin/env bash
# Applies flux/opensearch/index-template-*.json to OpenSearch on the hub: as index templates (for
# indices created later) and, for indices that already exist, their field mappings (new fields can
# be added to an existing index); and flux/opensearch/ism-policy-*.json as Index State Management
# policies (retention). Run after OpenSearch is up, before or after the gateway exports.
source "$(dirname "$0")/common.sh"
HUB="$(ctx "$HUB_CLUSTER")"
os() { kubectl --context "$HUB" -n observability exec -i opensearch-cluster-master-0 -c opensearch -- curl -sf -H 'Content-Type: application/json' "$@"; }

for file in "$ROOT_DIR"/flux/opensearch/index-template-*.json; do
  name="$(basename "$file" .json | sed 's/^index-template-//')"
  log "Index template $name"
  os -X PUT "localhost:9200/_index_template/$name" -d @- < "$file" >/dev/null
  pattern="$(python3 -c 'import json,sys; print(",".join(json.load(open(sys.argv[1]))["index_patterns"]))' "$file")"
  python3 -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))["template"]["mappings"]))' "$file" |
    os -X PUT "localhost:9200/$pattern/_mapping?allow_no_indices=true" -d @- >/dev/null
  echo "applied to $pattern"
done

for file in "$ROOT_DIR"/flux/opensearch/ism-policy-*.json; do
  name="$(basename "$file" .json | sed 's/^ism-policy-//')"
  log "ISM policy $name"
  # Create, or update in place (an existing policy needs its sequence number and primary term).
  current="$(os "localhost:9200/_plugins/_ism/policies/$name" 2>/dev/null || true)"
  if [ -n "$current" ]; then
    q="$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print("?if_seq_no=%s&if_primary_term=%s" % (d["_seq_no"], d["_primary_term"]))' "$current")"
    os -X PUT "localhost:9200/_plugins/_ism/policies/$name$q" -d @- < "$file" >/dev/null
  else
    os -X PUT "localhost:9200/_plugins/_ism/policies/$name" -d @- < "$file" >/dev/null
  fi
  echo "applied"
done
