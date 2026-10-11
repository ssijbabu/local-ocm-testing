#!/usr/bin/env python3
"""Writes ocm-clusters.ndjson: the "OCM clusters" dashboard and its visualizations, as OpenSearch
Dashboards saved objects (the format of Stack Management > Saved objects > Import/Export).

Edit the specs here and rerun `python3 build.py`, then import with
scripts/import-opensearch-dashboards-objects.sh. Fixed ids, so a re-import overwrites in place.

Data: the OpenTelemetry metrics in ss4o_metrics-* (see README, "OpenSearch + OpenSearch
Dashboards") and the OpenSearch Alerting alerts index.
"""
import json
import os

METRICS = 'ss4o_metrics-*'
ALERTS = '.opendistro-alerting-alerts'
CLUSTER = 'resource.k8s.cluster.name.keyword'
NODE = 'resource.k8s.node.name.keyword'
POD = 'resource.k8s.pod.uid.keyword'
ENV = 'resource.deployment.environment.name.keyword'

INDEX_PATTERN_ID = 'ocm-ss4o-metrics'


def vega_vis(vis_id, title, spec):
    return {
        'id': vis_id,
        'type': 'visualization',
        'attributes': {
            'title': title,
            'visState': json.dumps({'title': title, 'type': 'vega', 'aggs': [], 'params': {'spec': json.dumps(spec, indent=2)}}),
            'uiStateJSON': '{}',
            'description': '',
            'version': 1,
            'kibanaSavedObjectMeta': {'searchSourceJSON': json.dumps({'query': {'query': '', 'language': 'kuery'}, 'filter': []})},
        },
        'references': [],
    }


def usage_chart(title, metric, value_field, unit_expr, axis_title):
    """Per-cluster line chart of a per-node gauge: average per node in each interval, summed over
    the cluster's nodes (a cluster with 2 nodes shows both nodes' usage, not their average)."""
    return {
        '$schema': 'https://vega.github.io/schema/vega-lite/v5.json',
        'title': title,
        'autosize': {'type': 'fit', 'contains': 'padding'},
        'data': {
            'url': {
                'index': METRICS,
                'body': {
                    'size': 0,
                    'query': {
                        'bool': {
                            'must': ['%dashboard_context-must_clause%'],
                            'filter': [
                                {'term': {'name.keyword': metric}},
                                {'range': {'@timestamp': {'%timefilter%': True}}},
                            ],
                            'must_not': ['%dashboard_context-must_not_clause%'],
                        }
                    },
                    'aggs': {
                        't': {
                            'date_histogram': {'field': '@timestamp', 'interval': {'%autointerval%': True}, 'min_doc_count': 1},
                            'aggs': {
                                'c': {
                                    'terms': {'field': CLUSTER, 'size': 50},
                                    'aggs': {'n': {'terms': {'field': NODE, 'size': 100}, 'aggs': {'v': {'avg': {'field': value_field}}}}},
                                }
                            },
                        }
                    },
                },
            },
            'format': {'property': 'aggregations.t.buckets'},
        },
        'transform': [
            {'flatten': ['c.buckets'], 'as': ['cb']},
            {'flatten': ['cb.n.buckets'], 'as': ['nb']},
            {'calculate': 'datum.cb.key', 'as': 'cluster'},
            {'calculate': 'toDate(datum.key)', 'as': 'time'},
            {'calculate': unit_expr, 'as': 'v'},
            {'aggregate': [{'op': 'sum', 'field': 'v', 'as': 'value'}], 'groupby': ['time', 'cluster']},
        ],
        'mark': {'type': 'line', 'point': False, 'tooltip': True},
        'encoding': {
            'x': {'field': 'time', 'type': 'temporal', 'title': None},
            'y': {'field': 'value', 'type': 'quantitative', 'title': axis_title},
            'color': {'field': 'cluster', 'type': 'nominal', 'title': 'Cluster'},
            'tooltip': [
                {'field': 'cluster', 'type': 'nominal'},
                {'field': 'time', 'type': 'temporal', 'format': '%H:%M:%S'},
                {'field': 'value', 'type': 'quantitative', 'title': axis_title, 'format': '.2f'},
            ],
        },
    }


# OSD's Vega search returns hits.total as a number (not {value: n}).
TOTAL = '(isObject(datum.hits.total) ? datum.hits.total.value : datum.hits.total)'


def tile(title, index, query, aggs, value_expr, detail_expr):
    """A big-number tile over one search response (the current state, not the dashboard's time
    range): value_expr/detail_expr are Vega expressions over the response (`datum`)."""
    return {
        '$schema': 'https://vega.github.io/schema/vega-lite/v5.json',
        'autosize': {'type': 'fit', 'contains': 'padding'},
        'data': {
            'url': {'index': index, 'body': {'size': 0, 'track_total_hits': True, 'query': query, 'aggs': aggs}},
            'format': {'property': ''},
        },
        'transform': [{'calculate': value_expr, 'as': 'value'}, {'calculate': detail_expr, 'as': 'detail'}],
        'layer': [
            {'mark': {'type': 'text', 'fontSize': 13, 'dy': -44, 'color': '#69707D'}, 'encoding': {'text': {'value': title}}},
            {'mark': {'type': 'text', 'fontSize': 44, 'fontWeight': 'bold'}, 'encoding': {'text': {'field': 'value'}}},
            {'mark': {'type': 'text', 'fontSize': 12, 'dy': 40, 'color': '#69707D'}, 'encoding': {'text': {'field': 'detail'}}},
        ],
    }


def latest(metric):
    """The last 2 minutes of one metric: every live node/pod reports every 30s."""
    return latest_many([metric])


def latest_many(metrics):
    return {'bool': {'filter': [{'terms': {'name.keyword': metrics}}, {'range': {'@timestamp': {'gte': 'now-2m'}}}]}}


objects = []

objects.append({
    'id': INDEX_PATTERN_ID,
    'type': 'index-pattern',
    'attributes': {'title': METRICS, 'timeFieldName': '@timestamp'},
    'references': [],
})

# Clusters table: one row per cluster, the current state (last 2 minutes, like the tiles): environment,
# nodes ready / total, pods running / total, and CPU and memory used against allocatable (each summed
# over the cluster's nodes). Vega-Lite rather than a data table, which can't sum per-node values.
def per_node_sum(metric, field):
    return {
        'filter': {'term': {'name.keyword': metric}},
        'aggs': {'per': {'terms': {'field': NODE, 'size': 100}, 'aggs': {'v': {'avg': {'field': field}}}},
                 'sum': {'sum_bucket': {'buckets_path': 'per>v'}}},
    }


def ready_of(metric, ready_value, field):
    return {
        'filter': {'term': {'name.keyword': metric}},
        'aggs': {'total': {'cardinality': {'field': field}},
                 'ready': {'filter': {'term': {'value@int': ready_value}}, 'aggs': {'n': {'cardinality': {'field': field}}}}},
    }


TABLE_COLUMNS = ['Cluster', 'Environment', 'Nodes ready', 'Pods running', 'CPU (cores)', 'Memory (GiB)']
GIB = 1073741824


def used_of(used, alloc, scale, digits):
    u, a = f'datum.{used}.sum.value / {scale}', f'datum.{alloc}.sum.value / {scale}'
    return (f"datum.{alloc}.sum.value > 0 ? format({u}, '.{digits}f') + ' / ' + format({a}, '.{digits}f')"
            f" + '  (' + format({u} / ({a}), '.0%') + ')' : '—'")


clusters_table = {
    '$schema': 'https://vega.github.io/schema/vega-lite/v5.json',
    'autosize': {'type': 'fit', 'contains': 'padding'},
    'config': {'view': {'stroke': None}, 'axis': {'grid': False, 'domain': False, 'ticks': False}},
    'data': {
        'url': {
            'index': METRICS,
            'body': {
                'size': 0,
                'query': latest_many(['k8s.node.condition_ready', 'k8s.pod.phase', 'k8s.node.cpu.usage', 'k8s.node.memory.working_set',
                                      'k8s.node.allocatable_cpu', 'k8s.node.allocatable_memory']),
                'aggs': {'c': {'terms': {'field': CLUSTER, 'size': 50}, 'aggs': {
                    'env': {'terms': {'field': ENV, 'size': 1}},
                    'nodes': ready_of('k8s.node.condition_ready', 1, NODE),
                    'pods': ready_of('k8s.pod.phase', 2, POD),
                    'cpu': per_node_sum('k8s.node.cpu.usage', 'value@double'),
                    'cpuAlloc': per_node_sum('k8s.node.allocatable_cpu', 'value@double'),
                    'mem': per_node_sum('k8s.node.memory.working_set', 'value@int'),
                    'memAlloc': per_node_sum('k8s.node.allocatable_memory', 'value@int'),
                }}},
            },
        },
        'format': {'property': 'aggregations.c.buckets'},
    },
    'transform': [
        {'calculate': 'datum.key', 'as': 'Cluster'},
        {'calculate': "datum.env.buckets.length > 0 ? datum.env.buckets[0].key : '—'", 'as': 'Environment'},
        {'calculate': "datum.nodes.ready.n.value + ' / ' + datum.nodes.total.value", 'as': 'Nodes ready'},
        {'calculate': "datum.pods.ready.n.value + ' / ' + datum.pods.total.value", 'as': 'Pods running'},
        {'calculate': used_of('cpu', 'cpuAlloc', 1, 2), 'as': 'CPU (cores)'},
        {'calculate': used_of('mem', 'memAlloc', GIB, 1), 'as': 'Memory (GiB)'},
        # Highlight a cluster with nodes not ready or pods not running.
        {'calculate': 'datum.nodes.ready.n.value < datum.nodes.total.value || datum.pods.ready.n.value < datum.pods.total.value',
         'as': 'degraded'},
        {'fold': TABLE_COLUMNS, 'as': ['column', 'text']},
    ],
    'mark': {'type': 'text', 'fontSize': 13},
    'encoding': {
        'x': {'field': 'column', 'type': 'ordinal', 'sort': TABLE_COLUMNS,
              'axis': {'orient': 'top', 'title': None, 'labelAngle': 0, 'labelFontWeight': 'bold', 'labelFontSize': 12, 'labelPadding': 8}},
        'y': {'field': 'Cluster', 'type': 'ordinal', 'sort': 'ascending', 'axis': None},
        'text': {'field': 'text'},
        'color': {'condition': {'test': "datum.degraded && (datum.column == 'Nodes ready' || datum.column == 'Pods running')", 'value': '#BD271E'},
                  'value': '#343741'},
        'fontWeight': {'condition': {'test': "datum.column == 'Cluster'", 'value': 'bold'}, 'value': 'normal'},
    },
}
objects.append(vega_vis('ocm-clusters-table', 'OCM clusters: list', clusters_table))

objects.append(vega_vis('ocm-clusters-cpu', 'OCM clusters: CPU',
                        usage_chart('CPU usage by cluster', 'k8s.node.cpu.usage', 'value@double', 'datum.nb.v.value', 'cores')))
objects.append(vega_vis('ocm-clusters-memory', 'OCM clusters: memory',
                        usage_chart('Memory usage by cluster (working set)', 'k8s.node.memory.working_set', 'value@int',
                                    'datum.nb.v.value / 1073741824', 'GiB')))

objects.append(vega_vis('ocm-clusters-nodes', 'OCM clusters: nodes', tile(
    'Nodes ready', METRICS, latest('k8s.node.condition_ready'),
    {'total': {'cardinality': {'field': NODE}}, 'ready': {'filter': {'term': {'value@int': 1}}, 'aggs': {'n': {'cardinality': {'field': NODE}}}}},
    "datum.aggregations.ready.n.value + ' / ' + datum.aggregations.total.value",
    "datum.aggregations.total.value - datum.aggregations.ready.n.value + ' not ready'")))

objects.append(vega_vis('ocm-clusters-pods', 'OCM clusters: pods', tile(
    'Pods running', METRICS, latest('k8s.pod.phase'),
    {'total': {'cardinality': {'field': POD}}, 'running': {'filter': {'term': {'value@int': 2}}, 'aggs': {'n': {'cardinality': {'field': POD}}}}},
    "datum.aggregations.running.n.value + ' / ' + datum.aggregations.total.value",
    "datum.aggregations.total.value - datum.aggregations.running.n.value + ' not running'")))

# Active alerts of every OpenSearch Alerting monitor (the CaaS Monitoring app's rules included).
# Severity "1" is critical, "2" warning (see opensearch-dashboards/caas-monitoring-dashboard/server/alerts.ts).
objects.append(vega_vis('ocm-clusters-alerts', 'OCM clusters: alerts', tile(
    'Alerts firing', ALERTS, {'term': {'state': 'ACTIVE'}},
    {'critical': {'filter': {'term': {'severity': '1'}}}},
    TOTAL,
    "datum.aggregations.critical.doc_count + ' critical · ' + (" + TOTAL + " - datum.aggregations.critical.doc_count) + ' warning'")))

panels = [
    # (id, x, y, w, h) on the 48-column grid.
    ('ocm-clusters-nodes', 0, 0, 16, 8),
    ('ocm-clusters-pods', 16, 0, 16, 8),
    ('ocm-clusters-alerts', 32, 0, 16, 8),
    ('ocm-clusters-table', 0, 8, 48, 7),
    ('ocm-clusters-cpu', 0, 15, 24, 15),
    ('ocm-clusters-memory', 24, 15, 24, 15),
]
objects.append({
    'id': 'ocm-clusters',
    'type': 'dashboard',
    'attributes': {
        'title': 'OCM clusters',
        'description': 'All clusters: nodes and pods ready, alerts, CPU and memory per cluster (OpenTelemetry data).',
        'panelsJSON': json.dumps([
            {'panelIndex': str(i + 1), 'gridData': {'x': x, 'y': y, 'w': w, 'h': h, 'i': str(i + 1)},
             'version': '3.8.0', 'embeddableConfig': {}, 'panelRefName': f'panel_{i}'}
            for i, (_, x, y, w, h) in enumerate(panels)
        ]),
        'optionsJSON': json.dumps({'hidePanelTitles': True, 'useMargins': True}),
        'timeRestore': True,
        'timeFrom': 'now-1h',
        'timeTo': 'now',
        'refreshInterval': {'pause': False, 'value': 30000},
        'version': 1,
        'kibanaSavedObjectMeta': {'searchSourceJSON': json.dumps({'query': {'query': '', 'language': 'kuery'}, 'filter': []})},
    },
    'references': [{'name': f'panel_{i}', 'type': 'visualization', 'id': vid} for i, (vid, *_) in enumerate(panels)],
})

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ocm-clusters.ndjson')
with open(out, 'w') as f:
    for o in objects:
        f.write(json.dumps(o) + '\n')
print(f'wrote {len(objects)} objects to {out}')
