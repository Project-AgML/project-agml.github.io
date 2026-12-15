import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const staticDataDir = path.join(projectRoot, 'static', 'data');
const sampleImagesDir = path.join(projectRoot, 'static', 'img', 'agml', 'sample_images');
const outPath = path.join(projectRoot, 'private', 'metadata_audit.json');

const datasets = JSON.parse(fs.readFileSync(path.join(staticDataDir, 'datasets.json'), 'utf8'));
const hfDatasets = JSON.parse(fs.readFileSync(path.join(staticDataDir, 'hf_datasets.json'), 'utf8'));
const sampleFiles = new Set(fs.existsSync(sampleImagesDir) ? fs.readdirSync(sampleImagesDir) : []);

function hasSampleImage(name) {
  for (const file of sampleFiles) {
    if (file.startsWith(`${name}_sample.`)) return true;
  }
  return false;
}

function auditCollection(entries, label) {
  const standalone = entries.filter((d) => !d.parent_dataset);
  const childCount = entries.length - standalone.length;

  const missingImageCount = [];
  const missingSize = [];
  const hasLegacyMeanStd = [];
  const missingSampleImage = [];
  const missingLocation = [];
  const missingLicense = [];
  const unlabeled = [];
  const external = [];

  for (const d of standalone) {
    const name = d.name || '<unnamed>';
    if (d.num_images == null && d.num_files == null && d.num_qa_pairs == null) {
      missingImageCount.push(name);
    }
    if (d.zip_size_bytes == null) {
      missingSize.push(name);
    }
    if (d.stats_mean != null || d.stats_std != null) {
      hasLegacyMeanStd.push(name);
    }
    const sampleUrl = d.examples_image_url;
    const hasFile = hasSampleImage(name) || (typeof sampleUrl === 'string' && sampleUrl.trim().length > 0);
    if (!hasFile) {
      missingSampleImage.push(name);
    }
    if (!d.location && !d.country) {
      missingLocation.push(name);
    }
    if (!d.license || String(d.license).toLowerCase() === 'unknown') {
      missingLicense.push(name);
    }
    if (String(d.machine_learning_task || '').toLowerCase().includes('unlabeled')) {
      unlabeled.push(name);
    }
    const src = String(d.source || 'agml').toLowerCase();
    if (src !== 'agml' && src !== 'huggingface') {
      external.push({ name, source: d.source });
    }
  }

  return {
    collection: label,
    total_entries: entries.length,
    standalone_datasets: standalone.length,
    child_datasets: childCount,
    counts: {
      missingImageCount: missingImageCount.length,
      missingSize: missingSize.length,
      hasLegacyMeanStd: hasLegacyMeanStd.length,
      missingSampleImage: missingSampleImage.length,
      missingLocation: missingLocation.length,
      missingLicense: missingLicense.length,
      unlabeled: unlabeled.length,
      external: external.length,
    },
    missingImageCount,
    missingSize,
    hasLegacyMeanStd,
    missingSampleImage,
    unlabeled,
    external,
  };
}

const report = {
  generated_at: new Date().toISOString(),
  datasets_json: auditCollection(datasets, 'datasets.json'),
  hf_datasets_json: auditCollection(hfDatasets, 'hf_datasets.json'),
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log('Wrote', outPath);
console.log('datasets.json:', JSON.stringify(report.datasets_json.counts));
console.log('hf_datasets.json:', JSON.stringify(report.hf_datasets_json.counts));
