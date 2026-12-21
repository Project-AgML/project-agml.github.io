// Validates static/data/dataset_sources.json (which datasets each composite dataset was built from)
// against the dataset manifests. Runs before every build/start and fails on errors, so a source
// can't link to an AgML dataset that doesn't exist or drift from a record's composition.
//
//   node scripts/validate-dataset-sources.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const LINKED = new Set(['in_agml', 'related_in_agml']);
const STATUSES = new Set([...LINKED, 'not_in_agml', 'not_public', 'not_applicable', 'unidentified']);

const isUrl = (value) => typeof value === 'string' && /^https?:\/\/\S+$/.test(value);

/** `records` are the raw dataset manifest entries. */
export function validateDatasetSources(json, records) {
  const errors = [];
  if (!json?.datasets || typeof json.datasets !== 'object') return ['dataset_sources.json must have a "datasets" object'];
  const names = new Set(records.map((record) => record.name));

  for (const [composite, entry] of Object.entries(json.datasets)) {
    if (!names.has(composite)) errors.push(`${composite}: not an AgML dataset`);
    if (!isUrl(entry.reference)) errors.push(`${composite}: reference must be a URL documenting the composition`);
    if (!Array.isArray(entry.sources) || entry.sources.length === 0) {
      errors.push(`${composite}: sources must be a non-empty array`);
      continue;
    }
    const seen = new Set();
    for (const source of entry.sources) {
      const where = `${composite} > ${source.name}`;
      if (typeof source.name !== 'string' || !source.name.trim()) errors.push(`${composite}: source without a name`);
      if (seen.has(source.name)) errors.push(`${where}: listed twice`);
      seen.add(source.name);
      if (source.link != null && !isUrl(source.link)) errors.push(`${where}: link must be a URL or null`);
      const status = source.agml?.status;
      const linked = Array.isArray(source.agml?.names) ? source.agml.names : [];
      if (!STATUSES.has(status)) errors.push(`${where}: unknown agml.status ${JSON.stringify(status)}`);
      if (LINKED.has(status) !== linked.length > 0) errors.push(`${where}: agml.names must be set if and only if the status is in_agml or related_in_agml`);
      if (status === 'related_in_agml' && !source.agml.note) errors.push(`${where}: related_in_agml needs a note saying why it is a likely match`);
      for (const name of linked) {
        if (!names.has(name)) errors.push(`${where}: unknown AgML dataset ${JSON.stringify(name)}`);
        if (name === composite) errors.push(`${where}: links to itself`);
      }
    }
  }

  // VLM records also list their sources by name; both places must agree.
  for (const record of records) {
    const listed = record.composition?.source_datasets;
    if (!Array.isArray(listed)) continue;
    const mapped = new Set((json.datasets[record.name]?.sources ?? []).map((source) => source.name));
    for (const name of listed) if (!mapped.has(name)) errors.push(`${record.name}: source ${JSON.stringify(name)} is in composition.source_datasets but not in dataset_sources.json`);
    for (const name of mapped) if (!listed.includes(name)) errors.push(`${record.name}: source ${JSON.stringify(name)} is not in composition.source_datasets`);
  }
  return errors;
}

export function loadDatasetRecords(staticDataDir) {
  return ['datasets.json', 'hf_datasets.json'].flatMap((file) =>
    Object.values(JSON.parse(fs.readFileSync(path.join(staticDataDir, file), 'utf8')))
  );
}

function main() {
  const staticDataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'static', 'data');
  const sourcesPath = path.join(staticDataDir, 'dataset_sources.json');
  const json = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
  const errors = validateDatasetSources(json, loadDatasetRecords(staticDataDir));
  if (errors.length) {
    for (const error of errors) console.error('error:', error);
    console.error(`dataset_sources.json: ${errors.length} error(s)`);
    process.exit(1);
  }
  console.log(`Validated ${sourcesPath} — ${Object.keys(json.datasets).length} composite datasets`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
