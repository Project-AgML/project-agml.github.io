import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { l2Normalize, rankDatasetsByVector } from '../src/lib/imageSearchIndex';

describe('image similarity ranking', () => {
  it('ranks datasets by cosine similarity and aggregates multiple prototypes per dataset by max', () => {
    const dim = 3;
    const entries = [
      { dataset: 'ds_a', label: 'healthy' },
      { dataset: 'ds_a', label: 'blight' },
      { dataset: 'ds_b', label: 'weed' },
    ];
    const vectors = new Float32Array([
      0, 1, 0, // ds_a healthy
      1, 0, 0, // ds_a blight (exact match with query)
      0.6, 0.8, 0, // ds_b weed (0.6 similarity)
    ]);
    const query = new Float32Array([2, 0, 0]); // unnormalized

    const matches = rankDatasetsByVector(query, vectors, entries, dim, 10);
    assert.equal(matches.length, 2);
    assert.equal(matches[0].dataset, 'ds_a');
    assert.equal(matches[0].matchedLabel, 'blight');
    assert.ok(Math.abs(matches[0].score - 1.0) < 1e-6);

    assert.equal(matches[1].dataset, 'ds_b');
    assert.ok(Math.abs(matches[1].score - 0.6) < 1e-6);
  });

  it('l2Normalize produces unit norm', () => {
    const v = l2Normalize(new Float32Array([3, 4]));
    assert.ok(Math.abs(v[0] - 0.6) < 1e-6);
    assert.ok(Math.abs(v[1] - 0.8) < 1e-6);
  });
});
