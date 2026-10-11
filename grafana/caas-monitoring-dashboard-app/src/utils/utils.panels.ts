import { SceneDataTransformer, SceneQueryRunner } from '@grafana/scenes';

// Table panels built from an instant PromQL query always include a "Time"
// column that's meaningless for a snapshot value — drop it via the
// standard "organize fields" transformation (matching Grafana's own Table
// panel editor, rather than a field override, which the Table panel type
// doesn't support for hiding columns).
export function withoutTimeColumn(queryRunner: SceneQueryRunner) {
  return new SceneDataTransformer({
    $data: queryRunner,
    transformations: [
      {
        id: 'organize',
        options: {
          excludeByName: { Time: true },
        },
      },
    ],
  });
}
