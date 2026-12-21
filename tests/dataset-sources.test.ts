import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSourceIndex, datasetHref, linkedFirst } from '../src/lib/datasetSources';
import type { DatasetSource, SourceStatus } from '../src/lib/datasetSources';
import { loadDatasetRecords, validateDatasetSources } from '../scripts/validate-dataset-sources.mjs';

const staticData = path.join(import.meta.dirname, '..', 'static', 'data');

function source(name: string, status: SourceStatus, names: string[] = [], note: string | null = null): DatasetSource {
  return { name, link: null, agml: { status, names, note } };
}
const entry = (...sources: DatasetSource[]) => ({ reference: 'https://example.org', note: null, sources });
const records = (...names: string[]) => names.map((name) => ({ name }));

describe('buildSourceIndex', () => {
  const json = {
    datasets: {
      mix: entry(source('Web', 'not_applicable'), source('A', 'in_agml', ['a', 'a_copy'])),
      maybe: entry(source('A?', 'related_in_agml', ['a'])),
    },
  };
  const index = buildSourceIndex(json);

  test('inverts composition into "included in", keeping unconfirmed matches marked', () => {
    assert.deepEqual(index.includedIn.get('a'), [
      { name: 'mix', confirmed: true },
      { name: 'maybe', confirmed: false },
    ]);
    assert.deepEqual(index.includedIn.get('a_copy'), [{ name: 'mix', confirmed: true }]);
  });

  test('linked sources sort first', () => {
    assert.deepEqual(linkedFirst(json.datasets.mix.sources).map((s) => s.name), ['A', 'Web']);
  });

  test('hrefs escape dataset names', () => {
    assert.equal(datasetHref('iNatAg/a b'), '/datasets?dataset=iNatAg%2Fa%20b');
  });
});

describe('validateDatasetSources', () => {
  test('rejects dead links, self links and status/name mismatches', () => {
    const errors: string[] = validateDatasetSources(
      { datasets: { mix: entry(source('A', 'in_agml', ['gone']), source('B', 'in_agml', ['mix']), source('C', 'in_agml'), source('D', 'not_in_agml', ['a'])) } },
      records('mix', 'a')
    );
    assert.equal(errors.length, 4);
    assert.ok(errors[0].includes('"gone"'));
  });

  test('rejects sources that drift from the record composition', () => {
    const errors = validateDatasetSources(
      { datasets: { mix: entry(source('A', 'not_in_agml')) } },
      [{ name: 'mix', composition: { source_datasets: ['A', 'B'] } }]
    );
    assert.equal(errors.length, 1);
  });

  test('the published file is valid', () => {
    const json = JSON.parse(fs.readFileSync(path.join(staticData, 'dataset_sources.json'), 'utf8'));
    assert.deepEqual(validateDatasetSources(json, loadDatasetRecords(staticData)), []);
  });
});
