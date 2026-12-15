import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  filterRecordsForLeaderboard,
  getLeaderboardById,
  LEADERBOARD_DEFINITIONS,
  summarizeLeaderboard,
} from '../src/lib/leaderboards';
import type { GlobalPerformanceRecord } from '../src/lib/performance';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const globalPerfPath = path.resolve(__dirname, '../static/data/performance/global.json');

function makeRecord(overrides: Partial<GlobalPerformanceRecord>): GlobalPerformanceRecord {
  return {
    model: 'test/model-a',
    dataset: 'test_dataset',
    percentiles: { f1: 100, map: null, precision: 100, recall: 100, miou: null },
    scores: { f1: 0.8, map: null, precision: 0.8, recall: 0.8, miou: null },
    crop_types: ['wheat'],
    machine_learning_task: 'image_classification',
    benchmarkId: 1,
    variant: 'zero-shot',
    sampling: 'full',
    optimized: false,
    platform: 'cuda',
    splitBreakdown: '-/100/-',
    datasetConfig: 'raw',
    notes: null,
    n: null,
    chance: null,
    skipRate: null,
    ...overrides,
  };
}

describe('leaderboard definitions and filtering', () => {
  it('defines unique ids and resolves them via getLeaderboardById', () => {
    const ids = LEADERBOARD_DEFINITIONS.map((board) => board.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(getLeaderboardById('zero-shot-object-detection'));
    assert.ok(getLeaderboardById('zero-shot-image-classification'));
    assert.ok(getLeaderboardById('zero-shot-classification-10-per-class'));
    assert.equal(getLeaderboardById('nonexistent'), null);
    assert.equal(getLeaderboardById(null), null);
  });

  it('separates detection, classification, and sampled protocols cleanly', () => {
    const records: GlobalPerformanceRecord[] = [
      makeRecord({ model: 'm1', dataset: 'det_1', machine_learning_task: 'object_detection', sampling: 'full' }),
      makeRecord({ model: 'm2', dataset: 'det_1', machine_learning_task: 'object_detection', sampling: 'full' }),
      makeRecord({ model: 'm1', dataset: 'cls_1', machine_learning_task: 'image_classification', sampling: 'full' }),
      makeRecord({ model: 'm3', dataset: 'cls_1', machine_learning_task: 'image_classification', sampling: '10_per_class' }),
      makeRecord({ model: 'm4', dataset: 'cls_1', machine_learning_task: 'image_classification', variant: 'fine-tuned', sampling: 'full' }),
    ];

    const detFull = getLeaderboardById('zero-shot-object-detection')!;
    const clsFull = getLeaderboardById('zero-shot-image-classification')!;
    const clsSampled = getLeaderboardById('zero-shot-classification-10-per-class')!;
    const detSampled = getLeaderboardById('zero-shot-detection-10-per-class')!;

    assert.equal(filterRecordsForLeaderboard(records, detFull).length, 2);
    assert.equal(filterRecordsForLeaderboard(records, clsFull).length, 1);
    assert.equal(filterRecordsForLeaderboard(records, clsSampled).length, 1);
    assert.equal(filterRecordsForLeaderboard(records, detSampled).length, 0);

    const detSummary = summarizeLeaderboard(records, detFull);
    assert.deepEqual(detSummary, { recordCount: 2, modelCount: 2, datasetCount: 1, hasData: true });

    const detSampledSummary = summarizeLeaderboard(records, detSampled);
    assert.deepEqual(detSampledSummary, { recordCount: 0, modelCount: 0, datasetCount: 0, hasData: false });
  });

  it('populates both full-dataset leaderboards from static/data/performance/global.json', () => {
    const raw = JSON.parse(fs.readFileSync(globalPerfPath, 'utf8')) as GlobalPerformanceRecord[];
    const detSummary = summarizeLeaderboard(raw, getLeaderboardById('zero-shot-object-detection')!);
    const clsSummary = summarizeLeaderboard(raw, getLeaderboardById('zero-shot-image-classification')!);

    assert.ok(detSummary.hasData, 'Expected zero-shot object detection leaderboard to have data');
    assert.ok(detSummary.modelCount >= 2);
    assert.ok(detSummary.datasetCount >= 1);

    assert.ok(clsSummary.hasData, 'Expected zero-shot image classification leaderboard to have data');
    assert.ok(clsSummary.modelCount >= 2);
    assert.ok(clsSummary.datasetCount >= 1);
  });
});
