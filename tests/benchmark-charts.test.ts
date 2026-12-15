import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFewShotScaling,
  classifyModelFamily,
  groupMatrix,
  parseFewShotModel,
  rankModels,
  selectSharedDatasets,
  summarize,
  taxonomyColumns,
} from '../src/lib/benchmarkCharts';
import type { GlobalPerformanceRecord } from '../src/lib/performance';
import type { TaxonomyTree, TreeNode } from '../src/lib/taxonomy';

function rec(model: string, dataset: string, f1: number | null): GlobalPerformanceRecord {
  return {
    model,
    dataset,
    percentiles: { f1: null, map: null, precision: null, recall: null, miou: null },
    scores: { f1, map: null, precision: null, recall: null, miou: null },
    crop_types: null,
    machine_learning_task: 'image_classification',
    benchmarkId: null,
    variant: 'zero-shot',
    sampling: 'full',
    optimized: false,
    platform: null,
    splitBreakdown: null,
    datasetConfig: null,
    notes: null,
    n: null,
    chance: null,
    skipRate: null,
  };
}

describe('summarize', () => {
  test('mean, median, range', () => {
    assert.deepEqual(summarize([0.2, 0.6, 0.4, 0.8]), { mean: 0.5, median: 0.5, min: 0.2, max: 0.8, count: 4 });
    assert.equal(summarize([]), null);
  });
});

describe('selectSharedDatasets', () => {
  test('drops low-coverage keys before intersecting', () => {
    const coverage = new Map([
      ['a', new Set(['d1', 'd2', 'd3', 'd4'])],
      ['b', new Set(['d1', 'd2', 'd3'])],
      ['tiny', new Set(['d4'])],
    ]);
    const shared = selectSharedDatasets(coverage);
    assert.deepEqual(shared.included.sort(), ['a', 'b']);
    assert.deepEqual(shared.excluded, ['tiny']);
    assert.deepEqual([...shared.datasets].sort(), ['d1', 'd2', 'd3']);
  });
});

describe('rankModels', () => {
  const records = [
    rec('org/big', 'd1', 0.9),
    rec('org/big', 'd2', 0.5),
    rec('org/big', 'd3', 0.1),
    rec('org/mid', 'd1', 0.6),
    rec('org/mid', 'd2', 0.6),
    rec('org/mid', 'd3', 0.6),
    rec('org/tiny', 'd1', 0.99),
    rec('org/mid', 'd4', null),
  ];

  test('all results: each model averages its own datasets', () => {
    const ranking = rankModels(records, 'f1', false, { sharedOnly: false });
    assert.equal(ranking.totalDatasets, 3);
    assert.deepEqual(ranking.bars.map((bar) => bar.model), ['org/tiny', 'org/mid', 'org/big']);
    assert.equal(ranking.bars[0].coverage, 1);
  });

  test('shared only: tiny model left out, means over common datasets', () => {
    const ranking = rankModels(records, 'f1', false, { sharedOnly: true });
    assert.deepEqual(ranking.bars.map((bar) => bar.model), ['org/mid', 'org/big']);
    assert.ok(Math.abs(ranking.bars[1].stats.mean - 0.5) < 1e-9);
    assert.deepEqual(ranking.shared.excluded, ['org/tiny']);
  });
});

describe('classifyModelFamily', () => {
  test('VLMs, SAM and encoders', () => {
    assert.equal(classifyModelFamily('moonshotai/Kimi-VL-A3B-Thinking-2506', false).id, 'vlm');
    assert.equal(classifyModelFamily('google/gemma-4-12b-it', true).id, 'vlm');
    assert.equal(classifyModelFamily('facebook/sam3 (botanical prompt)', true).id, 'sam');
    assert.equal(classifyModelFamily('openai/clip-vit-large-patch14', false).id, 'encoder');
    assert.equal(classifyModelFamily('IDEA-Research/grounding-dino-base', true).id, 'open-vocab');
  });
});

describe('few-shot scaling', () => {
  test('parses k-shot and k-exemplar names', () => {
    assert.deepEqual(parseFewShotModel('facebook/dinov2-large (5-shot)'), {
      base: 'facebook/dinov2-large',
      k: 5,
      kind: 'shot',
      seriesKey: 'facebook/dinov2-large|||shot',
    });
    assert.equal(parseFewShotModel('yoloe-11l-seg.pt (3-exemplar)')?.kind, 'exemplar');
    assert.equal(parseFewShotModel('openai/clip'), null);
  });

  test('each curve uses only datasets present at every k', () => {
    const records = [
      rec('m (1-shot)', 'd1', 0.2),
      rec('m (1-shot)', 'd2', 0.4),
      rec('m (10-shot)', 'd1', 0.6),
      // d2 missing at k=10: it must not count at k=1 either, or the curve would jump.
    ];
    const scaling = buildFewShotScaling(records, 'f1', { sharedOnly: false });
    assert.equal(scaling.series.length, 1);
    assert.deepEqual(
      scaling.series[0].points.map((point) => [point.k, point.stats.mean, point.stats.count]),
      [
        [1, 0.2, 1],
        [10, 0.6, 1],
      ],
    );
    assert.deepEqual(scaling.kValues, [1, 10]);
  });

  test('series sorted best-at-highest-k first', () => {
    const records = [
      rec('a (1-shot)', 'd1', 0.5),
      rec('a (5-shot)', 'd1', 0.6),
      rec('b (1-shot)', 'd1', 0.3),
      rec('b (5-shot)', 'd1', 0.9),
    ];
    const scaling = buildFewShotScaling(records, 'f1', { sharedOnly: true });
    assert.deepEqual(scaling.series.map((s) => s.base), ['b', 'a']);
  });
});

function node(id: string, label: string, datasets: string[], children: TreeNode[] = []): TreeNode {
  const n: TreeNode = {
    id,
    label,
    level: 'Crop group',
    childLevel: children.length ? 'Species' : undefined,
    children,
    datasets: new Set(datasets),
    labels: new Set(),
    reviewNotes: new Map(),
    searchText: label.toLowerCase(),
  };
  children.forEach((child) => (child.parent = n));
  return n;
}

describe('taxonomyColumns + groupMatrix', () => {
  const apple = node('g:fruit/t:apple', 'Apple', ['d1']);
  const fruit = node('g:fruit', 'Fruit & nuts', ['d1', 'd2'], [apple]);
  const cereals = node('g:cereals', 'Cereals', ['d3']);
  const empty = node('g:sugar', 'Sugar crops', ['d9']);
  const root = node('', 'Crop group', ['d1', 'd2', 'd3', 'd9'], [fruit, cereals, empty]);
  root.childLevel = 'Crop group';
  const tree: TaxonomyTree = {
    root,
    byId: new Map([
      ['', root],
      [fruit.id, fruit],
      [apple.id, apple],
      [cereals.id, cereals],
      [empty.id, empty],
    ]),
  };
  const available = new Set(['d1', 'd2', 'd3']);

  test('children of the root, without groups lacking results', () => {
    const { columns, level } = taxonomyColumns(tree, '', available);
    assert.equal(level, 'Crop group');
    assert.deepEqual(columns.map((c) => [c.label, c.datasets.size, c.drillable]), [
      ['Fruit & nuts', 2, true],
      ['Cereals', 1, false],
    ]);
  });

  test('folds extra columns into Other', () => {
    const { columns } = taxonomyColumns(tree, '', available, 1);
    assert.deepEqual(columns.map((c) => c.label), ['Other (2)']);
  });

  test('a leaf shows itself', () => {
    const { columns } = taxonomyColumns(tree, apple.id, available);
    assert.deepEqual(columns.map((c) => c.id), [apple.id]);
  });

  test('matrix averages per row and column', () => {
    const { columns } = taxonomyColumns(tree, '', available);
    const cells = groupMatrix(
      [rec('m', 'd1', 0.2), rec('m', 'd2', 0.4), rec('m', 'd3', 0.9), rec('n', 'd3', 0.1)],
      'f1',
      columns,
      (record) => record.model,
    );
    assert.ok(Math.abs(cells.get('m')!.get('g:fruit')!.mean - 0.3) < 1e-9);
    assert.equal(cells.get('m')!.get('g:cereals')!.mean, 0.9);
    assert.equal(cells.get('n')!.has('g:fruit'), false);
  });
});
