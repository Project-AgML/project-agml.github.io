import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const staticDataDir = path.join(projectRoot, 'static', 'data');
const datasetsPath = path.join(staticDataDir, 'datasets.json');
const hfDatasetsPath = path.join(staticDataDir, 'hf_datasets.json');
const performanceDir = path.join(staticDataDir, 'performance');
const performanceIndexPath = path.join(performanceDir, 'index.json');
const performanceGlobalPath = path.join(performanceDir, 'global.json');
const PERFORMANCE_MANIFEST_FILES = new Set(['index.json', 'global.json']);

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function normalizeDataset(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  return {
    ...entry,
    source: typeof entry.source === 'string' && entry.source.trim() ? entry.source : 'agml',
  };
}

function normalizeManifest(json) {
  const records = Array.isArray(json) ? json : json && typeof json === 'object' ? Object.values(json) : [];
  return records.map(normalizeDataset).filter((entry) => entry != null);
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function buildDatasetMetadataLookup(...manifests) {
  const lookup = new Map();
  for (const manifest of manifests) {
    for (const entry of manifest ?? []) {
      const name = typeof entry?.name === 'string' ? entry.name : null;
      if (!name) continue;
    if (lookup.has(name)) {
      // A later manifest can still supply the class list the first one lacked.
      const known = lookup.get(name);
      if (known.num_classes == null && Array.isArray(entry.classes) && entry.classes.length) known.num_classes = entry.classes.length;
      continue;
    }
      const cropTypes = Array.isArray(entry.crop_types)
        ? entry.crop_types.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.toLowerCase())
        : null;
      const mlTask = typeof entry.machine_learning_task === 'string' && entry.machine_learning_task.trim()
        ? entry.machine_learning_task
        : null;
      const numClasses = Array.isArray(entry.classes) && entry.classes.length ? entry.classes.length : null;
      lookup.set(name, { crop_types: cropTypes?.length ? cropTypes : null, machine_learning_task: mlTask, num_classes: numClasses });
    }
  }
  return lookup;
}

// Raw benchmark run records (see static/data/performance/<dataset>.json) are converted into
// leaderboard rows here. This logic is mirrored in src/lib/performance.ts for client-side
// rendering of the same files — keep the two in sync if the run schema changes.
const TASK_METRIC_KEYS = {
  classification: ['f1', 'accuracy', 'top1_accuracy'],
  detection: ['map', 'map_50', 'map50', 'mAP', 'mAP@0.5', 'f1_at_iou50'],
  segmentation: ['miou', 'iou', 'mean_iou'],
};

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

// Mirrors isRecord in src/lib/performance.ts — keep in sync. `typeof x === 'object'` alone is
// true for arrays too, which previously let a stray `"finetune": []` be misclassified as a
// fine-tuned run here while the browser-side isRecord() correctly rejected it.
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Mirrors toText in src/lib/performance.ts — keep in sync.
function toText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function resolveMetricKey(task, metrics) {
  const candidates = TASK_METRIC_KEYS[task] ?? [];
  for (const key of candidates) {
    if (isFiniteNumber(metrics[key])) return key;
  }
  return Object.keys(metrics).find((key) => isFiniteNumber(metrics[key])) ?? null;
}

// Every run can report several metric families at once (F1, mAP, precision, recall),
// independent of the single metric resolveMetricKey picks for the legacy per-dataset rank.
// These four category scores back the leaderboard's four sortable global columns — precision
// and recall are ranked/percentiled independently, not averaged into one blended score.
function isMapMetricKey(key) {
  return /^m?ap([_@-]|$)/i.test(key);
}

// Detection runs that can't produce a confidence-ranked mAP instead report f1/precision/recall
// "at IoU" (e.g. f1_at_iou50) — same metric families as classification, just suffixed. Matches
// the bare key too (e.g. "f1") so this subsumes the plain-key case.
function baseMetricKind(key) {
  const normalized = key.toLowerCase();
  if (/^f1([_@-]|$)/.test(normalized)) return 'f1';
  if (/^(precision|prec)([_@-]|$)/.test(normalized)) return 'precision';
  if (/^(recall|rec)([_@-]|$)/.test(normalized)) return 'recall';
  return null;
}

function isMiouMetricKey(key) {
  return /^(m_?iou|mean_iou)$/i.test(key);
}

function computeCategoryScores(metrics) {
  let f1 = null;
  let map = null;
  let precision = null;
  let recall = null;
  let miou = null;
  for (const [key, value] of Object.entries(metrics)) {
    if (!isFiniteNumber(value)) continue;
    if (isMiouMetricKey(key)) {
      miou = miou == null ? value : Math.max(miou, value);
      continue;
    }
    if (isMapMetricKey(key)) {
      map = map == null ? value : Math.max(map, value);
      continue;
    }
    switch (baseMetricKind(key)) {
      case 'f1':
        f1 = f1 == null ? value : Math.max(f1, value);
        break;
      case 'precision':
        precision = precision == null ? value : Math.max(precision, value);
        break;
      case 'recall':
        recall = recall == null ? value : Math.max(recall, value);
        break;
    }
  }
  return { f1, map, precision, recall, miou };
}

// Mirrors buildRunNote in src/lib/performance.ts — keep in sync. entry.notes carries the run's
// full methodology text (prompt used, parsing rules, metric definitions, etc.) straight from the
// benchmark script, appended after the generated summary line rather than discarded.
function buildRunNote(entry) {
  const parts = ['Zero-shot'];
  if (isFiniteNumber(entry.num_samples)) parts.push(`evaluated on ${entry.num_samples} images`);
  const summary = parts.join(' · ');
  const detail = toText(entry.notes);
  return detail ? `${summary}\n\n${detail}` : summary;
}

// Mirrors buildFinetuneNote in src/lib/performance.ts — keep in sync.
function buildFinetuneNote(finetune, entryNotes) {
  if (!isRecord(finetune)) return null;
  const parts = ['Fine-tuned'];
  if (isFiniteNumber(finetune.train_samples)) parts.push(`trained on ${finetune.train_samples} images from this dataset`);
  if (isFiniteNumber(finetune.val_samples)) parts.push(`validated on ${finetune.val_samples} images`);
  if (isFiniteNumber(finetune.epochs)) parts.push(`${finetune.epochs} epochs`);
  if (isFiniteNumber(finetune.lr)) parts.push(`lr=${finetune.lr}`);
  if (isFiniteNumber(finetune.weight_decay)) parts.push(`weight decay=${finetune.weight_decay}`);
  if (isFiniteNumber(finetune.split_seed)) parts.push(`seed=${finetune.split_seed}`);
  if (isFiniteNumber(finetune.train_ratio)) parts.push(`train ratio=${finetune.train_ratio}`);
  const summary = parts.join(' · ');
  const detail = toText(entryNotes);
  return detail ? `${summary}\n\n${detail}` : summary;
}

// Rendered as train/test/val percentages in that fixed order, e.g. "10/80/10" — mirrors
// buildSplitBreakdown in src/lib/performance.ts, kept in sync for the same reason as above.
function buildSplitBreakdown(entry, finetune) {
  const testSamples = isFiniteNumber(entry.num_samples) ? entry.num_samples : null;
  const trainSamples = isRecord(finetune) && isFiniteNumber(finetune.train_samples) ? finetune.train_samples : null;
  const valSamples = isRecord(finetune) && isFiniteNumber(finetune.val_samples) ? finetune.val_samples : null;
  // A zero-shot run on a subsample (entry.sample) is shown as its share of the full split it was
  // drawn from, e.g. 500 of 2616 images -> "-/19/-", not as 100% of what was evaluated.
  const sampledFrom = isRecord(entry.sample) && isFiniteNumber(entry.sample.samples_before) ? entry.sample.samples_before : null;
  const evaluated = (trainSamples ?? 0) + (testSamples ?? 0) + (valSamples ?? 0);
  const total = !isRecord(finetune) && sampledFrom != null && sampledFrom > evaluated ? sampledFrom : evaluated;
  if (!total) return null;
  const toShare = (value) => {
    if (value == null) return '-';
    const pct = (value / total) * 100;
    return pct > 0 && pct < 1 ? '<1' : pct.toFixed(0);
  };
  return `${toShare(trainSamples)}/${toShare(testSamples)}/${toShare(valSamples)}`;
}

// The result set encodes optimized as the string "yes" / "no" (not a boolean) — a finetune
// object's own optimized field, if present, may already be boolean, so both forms are accepted.
function isOptimized(value) {
  if (typeof value === 'string') return value.trim().toLowerCase() === 'yes';
  return Boolean(value);
}

function normalizeSampling(value) {
  const text = toText(value);
  return text ? text.toLowerCase() : 'full';
}

// Hub ids are case-insensitive, and some result files spell the same checkpoint differently
// (qwen/ vs Qwen/). Map known variants to one spelling so they share a leaderboard row.
// Mirrored in src/lib/performance.ts (canonicalModelId) — keep in sync.
const MODEL_ID_ALIASES = {
  'qwen/qwen3.6-27b-fp8': 'Qwen/Qwen3.6-27B-FP8',
};

function canonicalModelId(model) {
  const trimmed = model.trim();
  return MODEL_ID_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

// Evaluated-image count, chance-level macro-F1 (1/K for a K-class task) and the share of images a
// VLM gave no usable answer for. Shown on the leaderboard so near-random and small-sample results
// can be read as such.
function runQuality(entry, numClasses, task) {
  const n = isFiniteNumber(entry.num_samples)
    ? entry.num_samples
    : isRecord(entry.sample) && isFiniteNumber(entry.sample.samples_after) ? entry.sample.samples_after : null;
  const skipped = isRecord(entry.metrics) && isFiniteNumber(entry.metrics.skipped_samples) ? entry.metrics.skipped_samples : null;
  const isCls = typeof task === 'string' && task.includes('classification');
  return {
    n,
    chance: isCls && numClasses && numClasses >= 2 ? 1 / numClasses : null,
    skipRate: skipped != null && n ? skipped / n : null,
  };
}

function formatModelLabel(entry) {
  const base = canonicalModelId(entry.model);
  const kShot = isRecord(entry.finetune) && isFiniteNumber(entry.finetune.k_shot) ? entry.finetune.k_shot : null;
  if (kShot != null) return `${base} (${kShot}-shot)`;
  const kEx =
    isRecord(entry.exemplar_prompting) && isFiniteNumber(entry.exemplar_prompting.k_exemplars)
      ? entry.exemplar_prompting.k_exemplars
      : null;
  if (kEx != null) return `${base} (${kEx}-exemplar)`;
  if (toText(entry.prompt_strategy) === 'botanical_grammar') return `${base} (botanical prompt)`;
  return base;
}

function makeLeaderboardRow(entry, metricKey, variant) {
  const finetune = entry.finetune;
  return {
    model: formatModelLabel(entry),
    score: entry.metrics[metricKey],
    categoryScores: computeCategoryScores(entry.metrics),
    benchmarkId: isFiniteNumber(entry.benchmark_id) ? entry.benchmark_id : null,
    variant,
    sampling: normalizeSampling(entry.sampling ?? entry.evaluation_protocol),
    date: toText(entry.timestamp)?.slice(0, 10) ?? null,
    submitted_by: null,
    link: null,
    notes: variant === 'fine-tuned' ? buildFinetuneNote(finetune, entry.notes) : buildRunNote(entry),
    optimized: isOptimized(entry.optimized) || (isRecord(finetune) && isOptimized(finetune.optimized)),
    platform: toText(entry.device),
    splitBreakdown: buildSplitBreakdown(entry, finetune),
    // dataset_config is the result set's own config field (raw / augmented) — no fallback to
    // `split`, which is a different concept (the run's data split, e.g. "train"). Absent config
    // means the run used the dataset's raw (unaugmented) form.
    datasetConfig: toText(entry.dataset_config) ?? 'raw',
    _entry: entry,
  };
}

// A model can appear multiple times per dataset (repeated runs, fine-tuned alongside zero-shot,
// or sampled protocols like "10_per_class" alongside full-dataset runs). Keep the best result
// per (model, variant, sampling) so different protocols never overwrite one another.
// A rerun that scores unanswered VLM samples as wrong supersedes older records of the same run,
// which dropped those samples and so read higher. Otherwise keep the best score, as before.
// Mirrored in src/lib/performance.ts — keep in sync.
function isRescored(entry) {
  return isRecord(entry.metrics) && entry.metrics.unanswered_scored_as_wrong === true;
}

function prefersOver(item, existing) {
  const a = isRescored(item.entry);
  const b = isRescored(existing.entry);
  if (a !== b) return a;
  return item.score > existing.score;
}

function buildLeaderboardFromRawResults(rawResults) {
  const scored = [];
  for (const entry of rawResults) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.model !== 'string' || !entry.model.trim()) continue;
    if (!entry.metrics || typeof entry.metrics !== 'object') continue;
    const metricKey = resolveMetricKey(entry.task, entry.metrics);
    if (!metricKey || !isFiniteNumber(entry.metrics[metricKey])) continue;
    scored.push({
      entry,
      metricKey,
      score: entry.metrics[metricKey],
      isFinetune: isRecord(entry.finetune) || isRecord(entry.exemplar_prompting),
      sampling: normalizeSampling(entry.sampling ?? entry.evaluation_protocol),
    });
  }

  const byKey = new Map();
  for (const item of scored) {
    const model = formatModelLabel(item.entry);
    const variant = item.isFinetune ? 'fine-tuned' : 'zero-shot';
    const key = `${model}|||${variant}|||${item.sampling}`;
    const existing = byKey.get(key);
    if (!existing || prefersOver(item, existing)) byKey.set(key, { ...item, variant });
  }

  const rows = [];
  for (const item of byKey.values()) {
    rows.push(makeLeaderboardRow(item.entry, item.metricKey, item.variant));
  }

  rows.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
  rows.forEach((row, index) => {
    row.rank = index + 1;
  });

  return { metric: scored.length ? scored[0].metricKey : null, leaderboard: rows };
}

function sortLeaderboardEntries(entries) {
  return [...entries].sort((a, b) => {
    const rankA = typeof a.rank === 'number' ? a.rank : null;
    const rankB = typeof b.rank === 'number' ? b.rank : null;
    if (rankA != null && rankB != null) return rankA - rankB;
    const scoreA = typeof a.score === 'number' ? a.score : null;
    const scoreB = typeof b.score === 'number' ? b.score : null;
    if (scoreA != null && scoreB != null) return scoreB - scoreA;
    return 0;
  });
}

const CATEGORY_KEYS = ['f1', 'map', 'precision', 'recall', 'miou'];

// Ranks entries by a single category's score, independently of the other categories and of
// the legacy single-metric rank — an entry that doesn't report this category gets a null
// percentile for it rather than being penalized or excluded from the others.
function computeCategoryPercentiles(entries, categoryKey) {
  const withScore = entries
    .map((entry, index) => ({ index, score: entry.categoryScores?.[categoryKey] }))
    .filter((item) => isFiniteNumber(item.score))
    .sort((a, b) => b.score - a.score);
  const total = withScore.length;
  const percentileByIndex = new Map();
  withScore.forEach((item, rankIndex) => {
    const rank = rankIndex + 1;
    percentileByIndex.set(item.index, total > 1 ? ((total - rank) / (total - 1)) * 100 : 100);
  });
  return percentileByIndex;
}

function buildGlobalPerformanceRecords(performanceDatasets, metadataLookup) {
  const records = [];
  for (const datasetName of performanceDatasets) {
    const raw = readJson(path.join(performanceDir, `${datasetName}.json`));
    const leaderboard = Array.isArray(raw)
      ? buildLeaderboardFromRawResults(raw).leaderboard
      : Array.isArray(raw?.leaderboard)
        ? raw.leaderboard
        : [];
    const entries = sortLeaderboardEntries(leaderboard.filter((entry) => typeof entry?.model === 'string' && entry.model.trim()));
    const total = entries.length;
    if (total === 0) continue;

    // Percentiles rank a run only against runs of the same protocol (variant + sampling), so a
    // zero-shot run is never placed against fine-tuned or full-dataset runs on the same dataset.
    const percentilesByIndex = new Map();
    const groups = new Map();
    entries.forEach((entry, index) => {
      const groupKey = `${entry.variant}|||${normalizeSampling(entry.sampling)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push({ entry, index });
    });
    for (const members of groups.values()) {
      const groupEntries = members.map((m) => m.entry);
      for (const key of CATEGORY_KEYS) {
        computeCategoryPercentiles(groupEntries, key).forEach((pct, localIndex) => {
          const globalIndex = members[localIndex].index;
          if (!percentilesByIndex.has(globalIndex)) percentilesByIndex.set(globalIndex, {});
          percentilesByIndex.get(globalIndex)[key] = pct;
        });
      }
    }

    const meta = metadataLookup.get(datasetName) ?? { crop_types: null, machine_learning_task: null, num_classes: null };
    entries.forEach((entry, index) => {
      const pctForIndex = percentilesByIndex.get(index) ?? {};
      const percentiles = Object.fromEntries(CATEGORY_KEYS.map((key) => [key, pctForIndex[key] ?? null]));
      const quality = entry._entry
        ? runQuality(entry._entry, meta.num_classes, meta.machine_learning_task)
        : { n: null, chance: null, skipRate: null };
      records.push({
        model: entry.model.trim(),
        dataset: datasetName,
        percentiles,
        scores: entry.categoryScores,
        crop_types: meta.crop_types,
        machine_learning_task: meta.machine_learning_task,
        benchmarkId: entry.benchmarkId ?? null,
        variant: entry.variant === 'zero-shot' || entry.variant === 'fine-tuned' ? entry.variant : null,
        sampling: normalizeSampling(entry.sampling),
        // isOptimized(), not Boolean() — a pre-built {leaderboard:[...]} entry may still encode
        // this as the raw "yes"/"no" string convention (see isOptimized above), and Boolean("no")
        // is true.
        optimized: isOptimized(entry.optimized),
        platform: toText(entry.platform),
        splitBreakdown: toText(entry.splitBreakdown),
        datasetConfig: toText(entry.datasetConfig),
        notes: toText(entry.notes),
        n: quality.n,
        chance: quality.chance,
        skipRate: quality.skipRate,
      });
    });
  }
  return records;
}

async function generateDatasets() {
  const datasets = normalizeManifest(readJson(datasetsPath));
  const hfDatasetsRaw = readJson(hfDatasetsPath);
  const hfDatasets = Array.isArray(hfDatasetsRaw)
    ? hfDatasetsRaw.map((entry) => ({
        ...entry,
        // Only default to 'huggingface' — externally hosted entries (e.g. source: 'doi') must
        // keep their own source so the site doesn't present them as rehosted AgML data.
        source: typeof entry.source === 'string' && entry.source.trim() ? entry.source : 'huggingface',
      }))
    : hfDatasetsRaw;

  writeJson(datasetsPath, datasets);
  console.log('Wrote', datasetsPath, '—', datasets.length, 'datasets');

  if (hfDatasetsRaw != null) {
    writeJson(hfDatasetsPath, hfDatasets);
    console.log('Wrote', hfDatasetsPath);
  }

  const performanceDatasets = fs.existsSync(performanceDir)
    ? fs
        .readdirSync(performanceDir)
        .filter((file) => file.endsWith('.json') && !PERFORMANCE_MANIFEST_FILES.has(file))
        .map((file) => file.slice(0, -'.json'.length))
        .sort()
    : [];
  writeJson(performanceIndexPath, performanceDatasets);
  console.log('Wrote', performanceIndexPath, '—', performanceDatasets.length, 'performance datasets');

  const metadataLookup = buildDatasetMetadataLookup(datasets, hfDatasets);
  const globalPerformance = buildGlobalPerformanceRecords(performanceDatasets, metadataLookup);
  writeJson(performanceGlobalPath, globalPerformance);
  console.log('Wrote', performanceGlobalPath, '—', globalPerformance.length, 'performance records');
}

generateDatasets().catch((err) => {
  console.error(err);
  process.exit(1);
});