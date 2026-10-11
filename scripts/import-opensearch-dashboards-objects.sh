#!/usr/bin/env bash
# Imports the saved objects in opensearch-dashboards/saved-objects/*.ndjson (the "OCM clusters"
# dashboard and its visualizations) into OpenSearch Dashboards on the hub, overwriting earlier
# imports. Goes through the hub ingress (scripts/hub-ingress-proxy.sh) unless OSD_URL is set.
#
# Index patterns are stored without their field list (it depends on the data); like creating one in
# the UI does, the list is fetched from OSD at import time — so import once the metrics exist.
source "$(dirname "$0")/common.sh"

OSD_URL="${OSD_URL:-http://opensearch.localtest.me:${INGRESS_PORT:-8080}}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for file in "$ROOT_DIR"/opensearch-dashboards/saved-objects/*.ndjson; do
  log "Importing $(basename "$file") into $OSD_URL"
  OSD_URL="$OSD_URL" python3 - "$file" "$tmp/objects.ndjson" <<'EOF'
import json, os, sys, urllib.parse, urllib.request
src, dst = sys.argv[1], sys.argv[2]
with open(src) as f, open(dst, 'w') as out:
    for line in f:
        obj = json.loads(line)
        if obj['type'] == 'index-pattern' and 'fields' not in obj['attributes']:
            q = urllib.parse.urlencode({'pattern': obj['attributes']['title'], 'meta_fields': ['_source', '_id', '_type', '_index', '_score']}, doseq=True)
            with urllib.request.urlopen(f"{os.environ['OSD_URL']}/api/index_patterns/_fields_for_wildcard?{q}") as r:
                obj['attributes']['fields'] = json.dumps(json.load(r)['fields'])
        out.write(json.dumps(obj) + '\n')
EOF
  curl -sf -X POST "$OSD_URL/api/saved_objects/_import?overwrite=true" -H 'osd-xsrf: true' \
    --form file=@"$tmp/objects.ndjson" | python3 -c '
import json, sys
r = json.load(sys.stdin)
print("imported %d object(s)" % r.get("successCount", 0))
for e in r.get("errors", []):
    print("error:", e.get("type"), e.get("id"), e.get("error"))
sys.exit(0 if r.get("success") else 1)'
done
echo "$OSD_URL/app/dashboards#/view/ocm-clusters"
