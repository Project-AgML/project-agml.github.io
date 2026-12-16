import { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

export interface PerformanceEntry {
  rank: number | null;
  benchmarkId: number | null;
  model: string;
  score: number | null;
  submitted_by: string | null;
  date: string | null;
  link: string | null;
  notes: string | null;
  variant: 'zero-shot' | 'fine-tuned' | null;
  sampling: string;
  optimized: boolean;
  splitBreakdown: string | null;
  trainPercentage: number | null;
  datasetConfig: string | null;
  trainTimePerImage: number | null;
  infTimePerImage: number | null;
  platform: string | null;
  metrics: MetricValue[];
  metricCategories: MetricCategory[];
  categoryScores: CategoryScores;
}

export type MetricCategory = 'f1' | 'map' | 'precision_recall' | 'other';

export interface MetricValue {
  key: string;
  label: string;
  value: number;
}

export function classifyMetricLabel(label: string): MetricCategory {
  if (label === 'F1') return 'f1';
  if (label.startsWith('mAP')) return 'map';
  if (label === 'Precision' || label === 'Recall') return 'precision_recall';
  return 'other';
}

export const METRIC_CATEGORY_LABELS: Record<MetricCategory, string> = {
  f1: 'F1',
  map: 'mAP',
  precision_recall: 'Precision / Recall',
  other: 'Other',
};

export interface DatasetPerformance {
  metric: string | null;
  entries: PerformanceEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeSampling(value: unknown): string {
  const text = toText(value);
  return text ? text.toLowerCase() : 'full';
}

function normalizeEntry(raw: unknown): PerformanceEntry | null {
  if (!isRecord(raw)) return null;
  const model = toText(raw.model ?? raw.model_name ?? raw.name);
  if (!model) return null;

  return {
    rank: toNumber(raw.rank),
    benchmarkId: toNumber(raw.benchmark_id),
    model,
    score: toNumber(raw.score ?? raw.value ?? raw.metric_value),
    submitted_by: toText(raw.submitted_by ?? raw.submittedBy ?? raw.author),
    date: toText(raw.date ?? raw.submitted_at),
    link: toText(raw.link ?? raw.url ?? raw.source_link),
    notes: toText(raw.notes),
    variant: raw.variant === 'zero-shot' || raw.variant === 'fine-tuned' ? raw.variant : null,
    sampling: normalizeSampling(raw.sampling ?? raw.evaluation_protocol),
    optimized: isOptimized(raw.optimized),
    splitBreakdown: toText(raw.split_breakdown),
    trainPercentage: toNumber(raw.train_percentage),
    datasetConfig: toText(raw.dataset_config ?? raw.config) ?? 'raw',
    trainTimePerImage: toNumber(raw.train_time_per_image),
    infTimePerImage: toNumber(raw.inference_time_per_image),
    platform: toText(raw.platform ?? raw.device),
    metrics: [],
    metricCategories: [],
    categoryScores: { f1: null, map: null, precision: null, recall: null, miou: null },
  };
}

// Raw benchmark run records (see static/data/performance/<dataset>.json) are converted into
// leaderboard rows here. This logic is mirrored in scripts/generate-datasets.mjs, which derives
// global.json from the same files at build time — keep the two in sync if the run schema changes.
const TASK_METRIC_KEYS: Record<string, string[]> = {
  classification: ['f1', 'accuracy', 'top1_accuracy'],
  detection: ['map', 'map_50', 'map50', 'mAP', 'mAP@0.5', 'f1_at_iou50'],
  segmentation: ['miou', 'iou', 'mean_iou'],
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function resolveMetricKey(task: unknown, metrics: Record<string, unknown>): string | null {
  const candidates = typeof task === 'string' ? (TASK_METRIC_KEYS[task] ?? []) : [];
  for (const key of candidates) {
    if (isFiniteNumber(metrics[key])) return key;
  }
  return Object.keys(metrics).find((key) => isFiniteNumber(metrics[key])) ?? null;
}

// Every dataset can report F1, mAP, and precision/recall side by side, regardless of the
// dataset's primary task — resolveMetricKey above still picks one metric to rank/sort by, but
// this collects every recognized metric present on a run for display purposes. Detection runs in
// particular may report mAP at several IoU thresholds (map_50, map_75, map_50_95, ...); each is
// surfaced as its own labeled value rather than collapsed into one number.
const NAMED_METRIC_LABELS: Record<string, string> = {
  f1: 'F1',
  accuracy: 'Accuracy',
  top1_accuracy: 'Top-1 Accuracy',
  precision: 'Precision',
  prec: 'Precision',
  recall: 'Recall',
  rec: 'Recall',
  miou: 'mIoU',
  iou: 'IoU',
  mean_iou: 'mIoU',
};

function isMapMetricKey(key: string): boolean {
  return /^m?ap([_@-]|$)/i.test(key);
}

// Detection runs that can't produce a confidence-ranked mAP instead report f1/precision/recall
// "at IoU" (e.g. f1_at_iou50) — same metric families as classification, just suffixed. Matches
// the bare key too (e.g. "f1") so this subsumes the plain-key case.
function baseMetricKind(key: string): 'f1' | 'precision' | 'recall' | null {
  const normalized = key.toLowerCase();
  if (/^f1([_@-]|$)/.test(normalized)) return 'f1';
  if (/^(precision|prec)([_@-]|$)/.test(normalized)) return 'precision';
  if (/^(recall|rec)([_@-]|$)/.test(normalized)) return 'recall';
  return null;
}

export interface CategoryScores {
  f1: number | null;
  map: number | null;
  precision: number | null;
  recall: number | null;
  miou: number | null;
}

export const METRIC_LABELS: Record<keyof CategoryScores, string> = {
  f1: 'F1',
  map: 'mAP',
  precision: 'Precision',
  recall: 'Recall',
  miou: 'mIoU',
};

function isMiouMetricKey(key: string): boolean {
  return /^(m_?iou|mean_iou)$/i.test(key);
}

// Hub ids are case-insensitive and some result files spell a checkpoint differently (qwen/ vs
// Qwen/). Mirrors MODEL_ID_ALIASES in scripts/generate-datasets.mjs — keep in sync.
const MODEL_ID_ALIASES: Record<string, string> = {
  'qwen/qwen3.6-27b-fp8': 'Qwen/Qwen3.6-27B-FP8',
};

export function canonicalModelId(model: string): string {
  const trimmed = model.trim();
  return MODEL_ID_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

// A rerun that scores unanswered VLM samples as wrong supersedes an older record of the same run
// (which dropped them, so read higher). Mirrors prefersOver in scripts/generate-datasets.mjs.
function isRescored(entry: Record<string, unknown>): boolean {
  return isRecord(entry.metrics) && (entry.metrics as Record<string, unknown>).unanswered_scored_as_wrong === true;
}

// Every run can report several metric families at once (F1, mAP, precision, recall),
// independent of the single metric resolveMetricKey picks for the legacy per-dataset rank.
// These four category scores back the leaderboard's four sortable global columns — precision
// and recall are ranked/percentiled independently, not averaged into one blended score.
// Mirrored in scripts/generate-datasets.mjs — keep in sync.
function computeCategoryScores(metrics: Record<string, unknown>): CategoryScores {
  let f1: number | null = null;
  let map: number | null = null;
  let precision: number | null = null;
  let recall: number | null = null;
  let miou: number | null = null;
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

function formatMapMetricLabel(key: string): string {
  const normalized = key.toLowerCase();
  if (normalized === 'map' || normalized === 'map50' || normalized === 'map_50' || normalized === 'mAP@0.5'.toLowerCase()) {
    return 'mAP@0.50';
  }
  const match = normalized.match(/(\d{2,3})(?:[_-](\d{2,3}))?\s*$/);
  if (!match) return 'mAP';
  const lo = (Number(match[1]) / 100).toFixed(2);
  if (match[2]) {
    const hi = (Number(match[2]) / 100).toFixed(2);
    return `mAP@[${lo}:${hi}]`;
  }
  return `mAP@${lo}`;
}

const BASE_METRIC_LABELS: Record<'f1' | 'precision' | 'recall', string> = {
  f1: 'F1',
  precision: 'Precision',
  recall: 'Recall',
};

// "iou50" -> ".5", "iou75" -> ".75" — a bare fraction (no "IoU" text, no leading 0), e.g.
// "Precision@.5", matching how mAP thresholds are conventionally written in short form.
function formatIouFraction(rawValue: number): string {
  return (rawValue / 100).toFixed(2).replace(/0$/, '').replace(/^0/, '');
}

function labelForMetricKey(key: string): string | null {
  const normalized = key.toLowerCase();
  if (isMapMetricKey(normalized)) return formatMapMetricLabel(normalized);
  if (NAMED_METRIC_LABELS[normalized]) return NAMED_METRIC_LABELS[normalized];
  const kind = baseMetricKind(normalized);
  if (!kind) return null;
  const iouMatch = normalized.match(/iou[_@]?(\d{2,3})/);
  if (iouMatch) return `${BASE_METRIC_LABELS[kind]}@${formatIouFraction(Number(iouMatch[1]))}`;
  return BASE_METRIC_LABELS[kind];
}

function collectMetrics(metrics: Record<string, unknown>): MetricValue[] {
  const results: MetricValue[] = [];
  for (const [key, value] of Object.entries(metrics)) {
    if (!isFiniteNumber(value)) continue;
    const label = labelForMetricKey(key);
    if (!label) continue;
    results.push({ key, label, value });
  }
  return results;
}

// entry.notes carries the run's full methodology text (prompt used, parsing rules, metric
// definitions, etc.) straight from the benchmark script — surfaced in full below the generated
// summary line rather than discarded, since it's the only record of how the run was actually done.
function buildRunNote(entry: Record<string, unknown>): string | null {
  const parts: string[] = ['Zero-shot'];
  if (isFiniteNumber(entry.num_samples)) parts.push(`evaluated on ${entry.num_samples} images`);
  const summary = parts.join(' · ');
  const detail = toText(entry.notes);
  return detail ? `${summary}\n\n${detail}` : summary;
}

function buildFinetuneNote(finetune: unknown, entryNotes?: unknown): string | null {
  if (!isRecord(finetune)) return null;
  const parts: string[] = ['Fine-tuned'];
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

function computeTrainPercentage(entry: Record<string, unknown>, finetune: unknown): number | null {
  const testSamples = isFiniteNumber(entry.num_samples) ? entry.num_samples : null;
  const trainSamples = isRecord(finetune) && isFiniteNumber(finetune.train_samples) ? finetune.train_samples : null;
  const valSamples = isRecord(finetune) && isFiniteNumber(finetune.val_samples) ? finetune.val_samples : null;
  const total = (trainSamples ?? 0) + (testSamples ?? 0) + (valSamples ?? 0);
  if (!total || trainSamples == null) return null;
  return (trainSamples / total) * 100;
}

// Rendered as train/test/val percentages in that fixed order, e.g. "10/80/10" or "-/100/-" when
// a split is absent — compact enough to fit the leaderboard's narrow split column.
function buildSplitBreakdown(entry: Record<string, unknown>, finetune: unknown): string | null {
  const testSamples = isFiniteNumber(entry.num_samples) ? entry.num_samples : null;
  const trainSamples = isRecord(finetune) && isFiniteNumber(finetune.train_samples) ? finetune.train_samples : null;
  const valSamples = isRecord(finetune) && isFiniteNumber(finetune.val_samples) ? finetune.val_samples : null;
  // A zero-shot run on a subsample (entry.sample) is shown as its share of the full split it was
  // drawn from, e.g. 500 of 2616 images -> "-/19/-", not as 100% of what was evaluated.
  const sampledFrom = isRecord(entry.sample) && isFiniteNumber(entry.sample.samples_before) ? entry.sample.samples_before : null;
  const evaluated = (trainSamples ?? 0) + (testSamples ?? 0) + (valSamples ?? 0);
  const total = !isRecord(finetune) && sampledFrom != null && sampledFrom > evaluated ? sampledFrom : evaluated;
  if (!total) return null;

  const toShare = (value: number | null) => {
    if (value == null) return '-';
    const pct = (value / total) * 100;
    return pct > 0 && pct < 1 ? '<1' : pct.toFixed(0);
  };
  return `${toShare(trainSamples)}/${toShare(testSamples)}/${toShare(valSamples)}`;
}

// The result set encodes optimized as the string "yes" / "no" (not a boolean) — a finetune
// object's own optimized field, if present, may already be boolean, so both forms are accepted.
function isOptimized(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().toLowerCase() === 'yes';
  return Boolean(value);
}

function makeLeaderboardRow(
  entry: Record<string, unknown>,
  metricKey: string,
  variant: 'zero-shot' | 'fine-tuned'
): Omit<PerformanceEntry, 'rank'> & { score: number } {
  const metrics = entry.metrics as Record<string, unknown>;
  const finetune = entry.finetune;
  const trainSamples = isRecord(finetune) && isFiniteNumber(finetune.train_samples) ? finetune.train_samples : null;
  const trainingTimeSeconds = isRecord(finetune) && isFiniteNumber(finetune.training_time_seconds) ? finetune.training_time_seconds : null;
  const metricValues = collectMetrics(metrics);

  return {
    model: canonicalModelId(entry.model as string),
    score: metrics[metricKey] as number,
    benchmarkId: isFiniteNumber(entry.benchmark_id) ? entry.benchmark_id : null,
    variant,
    sampling: normalizeSampling(entry.sampling ?? entry.evaluation_protocol),
    date: toText(entry.timestamp)?.slice(0, 10) ?? null,
    submitted_by: null,
    link: null,
    notes: variant === 'fine-tuned' ? buildFinetuneNote(finetune, entry.notes) : buildRunNote(entry),
    optimized: isOptimized(entry.optimized) || (isRecord(finetune) && isOptimized(finetune.optimized)),
    splitBreakdown: buildSplitBreakdown(entry, finetune),
    trainPercentage: computeTrainPercentage(entry, finetune),
    // dataset_config is the result set's own config field (raw / augmented) — no fallback to
    // `split`, which is a different concept (the run's data split, e.g. "train"). Absent config
    // means the run used the dataset's raw (unaugmented) form.
    datasetConfig: toText(entry.dataset_config) ?? 'raw',
    trainTimePerImage: trainingTimeSeconds != null && trainSamples ? trainingTimeSeconds / trainSamples : null,
    infTimePerImage: isFiniteNumber(entry.inference_time_seconds) && isFiniteNumber(entry.num_samples) && entry.num_samples > 0
      ? entry.inference_time_seconds / entry.num_samples
      : null,
    platform: toText(entry.device),
    metrics: metricValues,
    metricCategories: Array.from(new Set(metricValues.map((metric) => classifyMetricLabel(metric.label)))),
    categoryScores: computeCategoryScores(metrics),
  };
}

// A model can appear multiple times per dataset (repeated runs, fine-tuned alongside zero-shot,
// or sampled protocols like "10_per_class" alongside full-dataset runs). Keep the best result
// per (model, variant, sampling) so different protocols never overwrite one another.
function buildLeaderboardFromRawResults(rawResults: unknown[]): DatasetPerformance {
  type ScoredEntry = {
    entry: Record<string, unknown>;
    metricKey: string;
    score: number;
    variant: 'zero-shot' | 'fine-tuned';
    sampling: string;
  };
  const scored: ScoredEntry[] = [];

  for (const raw of rawResults) {
    if (!isRecord(raw)) continue;
    const model = toText(raw.model);
    if (!model) continue;
    if (!isRecord(raw.metrics)) continue;
    const metricKey = resolveMetricKey(raw.task, raw.metrics);
    if (!metricKey || !isFiniteNumber(raw.metrics[metricKey])) continue;
    scored.push({
      entry: raw,
      metricKey,
      score: raw.metrics[metricKey] as number,
      variant: isRecord(raw.finetune) ? 'fine-tuned' : 'zero-shot',
      sampling: normalizeSampling(raw.sampling ?? raw.evaluation_protocol),
    });
  }

  const byKey = new Map<string, ScoredEntry>();
  for (const item of scored) {
    const model = canonicalModelId(item.entry.model as string);
    const key = `${model}|||${item.variant}|||${item.sampling}`;
    const existing = byKey.get(key);
    const newer = existing ? isRescored(item.entry) !== isRescored(existing.entry) : false;
    if (!existing || (newer ? isRescored(item.entry) : item.score > existing.score)) byKey.set(key, item);
  }

  const rows: Omit<PerformanceEntry, 'rank'>[] = [];
  for (const item of byKey.values()) {
    rows.push(makeLeaderboardRow(item.entry, item.metricKey, item.variant));
  }

  rows.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
  const entries: PerformanceEntry[] = rows.map((row, index) => ({ ...row, rank: index + 1 }));

  return { metric: scored.length ? scored[0].metricKey : null, entries };
}

function normalizePerformance(json: unknown): DatasetPerformance {
  if (Array.isArray(json)) return buildLeaderboardFromRawResults(json);

  if (isRecord(json) && Array.isArray(json.leaderboard)) {
    const entries = json.leaderboard
      .map(normalizeEntry)
      .filter((entry): entry is PerformanceEntry => entry != null)
      .sort((a, b) => {
        if (a.rank != null && b.rank != null) return a.rank - b.rank;
        if (a.score != null && b.score != null) return b.score - a.score;
        return 0;
      });
    return { metric: toText(json.metric), entries };
  }

  return { metric: null, entries: [] };
}

export interface CategoryPercentiles {
  f1: number | null;
  map: number | null;
  precision: number | null;
  recall: number | null;
  miou: number | null;
}

export interface GlobalPerformanceRecord {
  model: string;
  dataset: string;
  percentiles: CategoryPercentiles;
  scores: CategoryScores;
  crop_types: string[] | null;
  machine_learning_task: string | null;
  benchmarkId: number | null;
  variant: 'zero-shot' | 'fine-tuned' | null;
  sampling: string;
  optimized: boolean;
  platform: string | null;
  splitBreakdown: string | null;
  datasetConfig: string | null;
  notes: string | null;
  /** Images the run was scored on. */
  n: number | null;
  /** Chance-level macro-F1 (1/K) for classification; null elsewhere or when K is unknown. */
  chance: number | null;
  /** Share of images a VLM gave no usable answer for. */
  skipRate: number | null;
}

export function globalResultTypeKey(record: { variant: 'zero-shot' | 'fine-tuned' | null; optimized: boolean }): string | null {
  if (!record.variant) return null;
  return record.optimized ? `${record.variant}-optimized` : record.variant;
}

export function formatGlobalResultTypeKey(key: string) {
  const optimized = key.endsWith('-optimized');
  const base = optimized ? key.slice(0, -'-optimized'.length) : key;
  const label = base === 'fine-tuned' ? 'Fine-tuned' : 'Zero-shot';
  return optimized ? `${label} (optimized)` : label;
}

function normalizeCategoryPercentiles(raw: unknown): CategoryPercentiles {
  const record = isRecord(raw) ? raw : {};
  return {
    f1: toNumber(record.f1),
    map: toNumber(record.map),
    precision: toNumber(record.precision),
    recall: toNumber(record.recall),
    miou: toNumber(record.miou),
  };
}

function normalizeCategoryScores(raw: unknown): CategoryScores {
  const record = isRecord(raw) ? raw : {};
  return {
    f1: toNumber(record.f1),
    map: toNumber(record.map),
    precision: toNumber(record.precision),
    recall: toNumber(record.recall),
    miou: toNumber(record.miou),
  };
}

function normalizeGlobalPerformanceRecord(raw: unknown): GlobalPerformanceRecord | null {
  if (!isRecord(raw)) return null;
  const model = toText(raw.model);
  const dataset = toText(raw.dataset);
  const percentiles = normalizeCategoryPercentiles(raw.percentiles);
  if (!model || !dataset) return null;
  if (percentiles.f1 == null && percentiles.map == null && percentiles.precision == null && percentiles.recall == null && percentiles.miou == null) return null;

  const cropTypes = Array.isArray(raw.crop_types)
    ? raw.crop_types.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : null;

  const variant = raw.variant === 'zero-shot' || raw.variant === 'fine-tuned' ? raw.variant : null;

  return {
    model,
    dataset,
    percentiles,
    scores: normalizeCategoryScores(raw.scores),
    crop_types: cropTypes?.length ? cropTypes : null,
    machine_learning_task: toText(raw.machine_learning_task),
    benchmarkId: toNumber(raw.benchmarkId),
    variant,
    sampling: normalizeSampling(raw.sampling ?? raw.evaluation_protocol),
    optimized: Boolean(raw.optimized),
    platform: toText(raw.platform),
    splitBreakdown: toText(raw.splitBreakdown),
    datasetConfig: toText(raw.datasetConfig),
    notes: toText(raw.notes),
    n: toNumber(raw.n),
    chance: toNumber(raw.chance),
    skipRate: toNumber(raw.skipRate),
  };
}

export interface GlobalLeaderboardFilterOptions {
  cropTypes?: string[];
  mlTasks?: string[];
  resultTypes?: string[];
  tuned?: ('tuned' | 'not-tuned')[];
  optimizedValues?: ('optimized' | 'not-optimized')[];
  platforms?: string[];
  datasets?: string[];
  samplings?: string[];
}

export function filterGlobalRecords(
  records: GlobalPerformanceRecord[],
  options: GlobalLeaderboardFilterOptions
): GlobalPerformanceRecord[] {
  const {
    cropTypes = [],
    mlTasks = [],
    resultTypes = [],
    tuned = [],
    optimizedValues = [],
    platforms = [],
    datasets = [],
    samplings = [],
  } = options;

  return records.filter((record) => {
    if (cropTypes.length && !record.crop_types?.some((crop) => cropTypes.includes(crop))) return false;
    if (mlTasks.length && !(record.machine_learning_task && mlTasks.includes(record.machine_learning_task))) return false;
    if (resultTypes.length) {
      const resultTypeKey = globalResultTypeKey(record);
      if (!resultTypeKey || !resultTypes.includes(resultTypeKey)) return false;
    }
    if (tuned.length) {
      const tunedKey = record.variant === 'fine-tuned' ? 'tuned' : 'not-tuned';
      if (!tuned.includes(tunedKey)) return false;
    }
    if (optimizedValues.length) {
      const optimizedKey = record.optimized ? 'optimized' : 'not-optimized';
      if (!optimizedValues.includes(optimizedKey)) return false;
    }
    if (platforms.length && !(record.platform && platforms.includes(record.platform))) return false;
    if (datasets.length && !datasets.includes(record.dataset)) return false;
    if (samplings.length && !samplings.includes(record.sampling)) return false;
    return true;
  });
}

// A model name alone isn't a stable comparison unit — the same model can appear under multiple
// ML tasks (e.g. a VLM benchmarked on both classification and detection), and averaging ranks
// across unrelated tasks would be meaningless. Every "model" selectable for comparison is really
// a (model, task) pair, identified by this composite id.
function modelOptionId(model: string, task: string | null): string {
  return `${model}|||${task ?? ''}`;
}

// One row per distinct (model, ML task) pair, used to populate the "select models to compare"
// list. No minimum-appearances gate here — unlike the averaged-percentile table this replaces, a
// model with a single dataset result is still a valid (if narrow) thing to compare.
export interface ModelOption {
  id: string;
  model: string;
  task: string | null;
  datasetCount: number;
}

export function computeModelOptions(
  records: GlobalPerformanceRecord[],
  options: GlobalLeaderboardFilterOptions = {}
): ModelOption[] {
  const byId = new Map<string, { model: string; task: string | null; datasets: Set<string> }>();
  for (const record of filterGlobalRecords(records, options)) {
    const task = record.machine_learning_task;
    const id = modelOptionId(record.model, task);
    const entry = byId.get(id) ?? { model: record.model, task, datasets: new Set<string>() };
    entry.datasets.add(record.dataset);
    byId.set(id, entry);
  }
  return Array.from(byId.entries())
    .map(([id, data]) => ({
      id,
      model: data.model,
      task: data.task,
      datasetCount: data.datasets.size,
    }))
    .sort((a, b) => b.datasetCount - a.datasetCount || a.model.localeCompare(b.model) || (a.task ?? '').localeCompare(b.task ?? ''));
}

export interface ModelComparisonDatasetRank {
  dataset: string;
  score: number;
  rank: number;
  /** Images behind this score, chance level, VLM skip rate (from the same record as `score`). */
  n: number | null;
  chance: number | null;
  skipRate: number | null;
}

/** A score is "near chance" when it is under 1.5x the chance-level macro-F1. */
export function isNearChance(score: number, chance: number | null): boolean {
  return chance != null && score < 1.5 * chance;
}

export const SMALL_SAMPLE_N = 30;

export interface ModelComparisonEntry {
  id: string;
  model: string;
  task: string | null;
  avgRank: number;
  /** Mean of the metric over the shared datasets (the same datasets the rank uses). */
  meanScore: number;
  /** Shared datasets where this model's score is near chance (classification only). */
  nearChanceCount: number;
  datasetRanks: ModelComparisonDatasetRank[];
}

export interface ModelComparisonResult {
  datasets: string[];
  entries: ModelComparisonEntry[];
}

// Ranks the selected (model, task) pairs against each other (not against the whole leaderboard),
// using only the datasets every selection has a score for on the chosen metric — the
// "intersection of all datasets that they have results on". Each dataset contributes one rank
// (1 = best, ties share a rank, competition-style: 1,2,2,4) which is then averaged per selection.
// `filtered` must already have GlobalLeaderboardFilterOptions applied — callers that need to
// compute this for several metrics at once (computeModelComparisons) filter records once and
// reuse the result instead of re-scanning the full record set per metric.
function computeModelComparisonFromFiltered(
  filtered: GlobalPerformanceRecord[],
  selectedIds: string[],
  metric: keyof CategoryScores
): ModelComparisonResult {
  if (selectedIds.length < 2) return { datasets: [], entries: [] };

  const idSet = new Set(selectedIds);
  const infoById = new Map<string, { model: string; task: string | null }>();
  const scoreByIdDataset = new Map<string, Map<string, number>>(selectedIds.map((id) => [id, new Map()]));
  const recordByIdDataset = new Map<string, Map<string, GlobalPerformanceRecord>>(selectedIds.map((id) => [id, new Map()]));
  for (const record of filtered) {
    const id = modelOptionId(record.model, record.machine_learning_task);
    if (!idSet.has(id)) continue;
    infoById.set(id, { model: record.model, task: record.machine_learning_task });
    const byDataset = scoreByIdDataset.get(id)!;
    const score = record.scores[metric];
    if (score == null) continue;
    const existing = byDataset.get(record.dataset);
    if (existing == null || score > existing) {
      byDataset.set(record.dataset, score);
      recordByIdDataset.get(id)!.set(record.dataset, record);
    }
  }

  const perIdDatasets: Set<string>[] = selectedIds.map((id) => new Set(scoreByIdDataset.get(id)!.keys()));
  const [firstIdDatasets, ...restIdDatasets] = perIdDatasets;
  const datasets: string[] = Array.from(firstIdDatasets)
    .filter((dataset) => restIdDatasets.every((idDatasets) => idDatasets.has(dataset)))
    .sort();
  if (!datasets.length) return { datasets: [], entries: [] };

  const rankTotals = new Map<string, number>(selectedIds.map((id) => [id, 0]));
  const datasetRanksById = new Map<string, ModelComparisonDatasetRank[]>(selectedIds.map((id) => [id, []]));

  for (const dataset of datasets) {
    const scored = selectedIds
      .map((id) => ({ id, score: scoreByIdDataset.get(id)!.get(dataset)! }))
      .sort((a, b) => b.score - a.score);

    let rank = 1;
    scored.forEach((item, index) => {
      if (index > 0 && item.score < scored[index - 1].score) rank = index + 1;
      rankTotals.set(item.id, rankTotals.get(item.id)! + rank);
      const source = recordByIdDataset.get(item.id)!.get(dataset);
      datasetRanksById.get(item.id)!.push({
        dataset,
        score: item.score,
        rank,
        n: source?.n ?? null,
        chance: source?.chance ?? null,
        skipRate: source?.skipRate ?? null,
      });
    });
  }

  const entries: ModelComparisonEntry[] = selectedIds
    .map((id) => {
      const info = infoById.get(id)!;
      const ranks = datasetRanksById.get(id)!;
      return {
        id,
        model: info.model,
        task: info.task,
        avgRank: rankTotals.get(id)! / datasets.length,
        meanScore: ranks.reduce((sum, d) => sum + d.score, 0) / ranks.length,
        nearChanceCount: ranks.filter((d) => isNearChance(d.score, d.chance)).length,
        datasetRanks: ranks,
      };
    })
    .sort((a, b) => a.avgRank - b.avgRank);

  return { datasets, entries };
}

export function computeModelComparison(
  records: GlobalPerformanceRecord[],
  selectedIds: string[],
  metric: keyof CategoryScores,
  options: GlobalLeaderboardFilterOptions = {}
): ModelComparisonResult {
  return computeModelComparisonFromFiltered(filterGlobalRecords(records, options), selectedIds, metric);
}

const COMPARISON_CATEGORY_KEYS: (keyof CategoryScores)[] = ['f1', 'map', 'precision', 'recall', 'miou'];

export type CategoryComparisons = Record<keyof CategoryScores, ModelComparisonResult>;

// All four category rankings for the selected (model, task) pairs in one call — the leaderboard
// table shows f1/precision/recall as sortable columns, and the detail modal needs all four
// (including map) to annotate a model's per-dataset rows. Records are filtered once and reused
// across all four metrics rather than re-scanning the full record set per metric.
export function computeModelComparisons(
  records: GlobalPerformanceRecord[],
  selectedIds: string[],
  options: GlobalLeaderboardFilterOptions = {}
): CategoryComparisons {
  const filtered = filterGlobalRecords(records, options);
  const entries = COMPARISON_CATEGORY_KEYS.map(
    (key) => [key, computeModelComparisonFromFiltered(filtered, selectedIds, key)] as const
  );
  return Object.fromEntries(entries) as CategoryComparisons;
}

export interface ModelComparisonDatasetDetail {
  dataset: string;
  scores: CategoryScores;
  ranks: CategoryScores;
  variant: 'zero-shot' | 'fine-tuned' | null;
  sampling: string;
  optimized: boolean;
  platform: string | null;
  splitBreakdown: string | null;
  datasetConfig: string | null;
  notes: string | null;
}

export interface ModelComparisonDetail {
  id: string;
  model: string;
  task: string | null;
  totalModels: number;
  metric: keyof CategoryScores;
  datasets: ModelComparisonDatasetDetail[];
}

// Detail behind the "view details" modal: only the datasets that actually fed the selection's avg
// rank for `metric` (the currently active/sorted column) — not every dataset the model has ever
// reported a result on. Each dataset's other category scores are still shown, ranked against the
// same selected group, when that category also happens to be available.
//
// The score shown for every category always comes from the same underlying record — the "winner"
// for the active metric — and each category's rank is computed against that record's own score,
// not against a different (possibly higher-scoring) record the model happens to have for that
// category. Otherwise a zero-shot run's score could be displayed next to a rank a fine-tuned run
// actually earned.
export function computeModelComparisonDetail(
  records: GlobalPerformanceRecord[],
  id: string,
  selectedIds: string[],
  metric: keyof CategoryScores,
  comparisons: CategoryComparisons,
  options: GlobalLeaderboardFilterOptions = {}
): ModelComparisonDetail {
  const currentEntry = comparisons[metric].entries.find((entry) => entry.id === id);
  const contributingDatasets = currentEntry ? currentEntry.datasetRanks.map((d) => d.dataset) : [];
  const contributingSet = new Set(contributingDatasets);

  const model = currentEntry?.model ?? id;
  const task = currentEntry?.task ?? null;

  const recordsByDataset = new Map<string, GlobalPerformanceRecord[]>();
  for (const record of filterGlobalRecords(records, options)) {
    if (modelOptionId(record.model, record.machine_learning_task) !== id || !contributingSet.has(record.dataset)) continue;
    const list = recordsByDataset.get(record.dataset) ?? [];
    list.push(record);
    recordsByDataset.set(record.dataset, list);
  }

  // Per-category, per-id, per-dataset score lookup built once instead of re-deriving it (via
  // nested .find() calls) inside the per-dataset loop below.
  const scoreLookupByCategory = new Map<keyof CategoryScores, Map<string, Map<string, number>>>(
    COMPARISON_CATEGORY_KEYS.map((key) => [
      key,
      new Map(
        comparisons[key].entries.map((entry) => [entry.id, new Map(entry.datasetRanks.map((d) => [d.dataset, d.score]))])
      ),
    ])
  );

  const datasets: ModelComparisonDatasetDetail[] = contributingDatasets
    .map((dataset) => {
      const candidates = recordsByDataset.get(dataset) ?? [];
      const winner = candidates.reduce<GlobalPerformanceRecord | null>((best, record) => {
        const score = record.scores[metric];
        if (score == null) return best;
        if (!best || (best.scores[metric] ?? -Infinity) < score) return record;
        return best;
      }, null);
      if (!winner) return null;

      // Rank each of the winner's own category scores against the other selected ids' best score
      // for that category on this dataset — substituting the winner's score in place of this id's
      // own (possibly different-record) entry in comparisons[key], so the rank always matches the
      // score displayed alongside it.
      const ranks: CategoryScores = { f1: null, map: null, precision: null, recall: null, miou: null };
      COMPARISON_CATEGORY_KEYS.forEach((key) => {
        const winnerScore = winner.scores[key];
        if (winnerScore == null) return;

        const byId = scoreLookupByCategory.get(key)!;
        const scored = selectedIds
          .map((otherId) => {
            if (otherId === id) return { id, score: winnerScore };
            const score = byId.get(otherId)?.get(dataset);
            return score == null ? null : { id: otherId, score };
          })
          .filter((item): item is { id: string; score: number } => item != null)
          .sort((a, b) => b.score - a.score);

        let rank = 1;
        scored.forEach((item, index) => {
          if (index > 0 && item.score < scored[index - 1].score) rank = index + 1;
          if (item.id === id) ranks[key] = rank;
        });
      });

      return {
        dataset,
        scores: winner.scores,
        ranks,
        variant: winner.variant,
        sampling: winner.sampling,
        optimized: winner.optimized,
        platform: winner.platform,
        splitBreakdown: winner.splitBreakdown,
        datasetConfig: winner.datasetConfig,
        notes: winner.notes,
      };
    })
    .filter((row): row is ModelComparisonDatasetDetail => row != null)
    .sort((a, b) => a.dataset.localeCompare(b.dataset));

  return { id, model, task, totalModels: selectedIds.length, metric, datasets };
}

// One request per page load: the leaderboard page and its method switcher both read global.json.
const globalPerformanceRequests = new Map<string, Promise<GlobalPerformanceRecord[]>>();

function loadGlobalPerformance(url: string): Promise<GlobalPerformanceRecord[]> {
  let request = globalPerformanceRequests.get(url);
  if (!request) {
    request = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load global performance data');
        return response.json();
      })
      .then((json: unknown) =>
        Array.isArray(json)
          ? json.map(normalizeGlobalPerformanceRecord).filter((entry): entry is GlobalPerformanceRecord => entry != null)
          : []
      );
    request.catch(() => globalPerformanceRequests.delete(url));
    globalPerformanceRequests.set(url, request);
  }
  return request;
}

export function useGlobalPerformance(): {
  data: GlobalPerformanceRecord[];
  loading: boolean;
  error: Error | null;
} {
  const url = useBaseUrl('/data/performance/global.json');
  const [data, setData] = useState<GlobalPerformanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    loadGlobalPerformance(url)
      .then((records) => {
        if (!active) return;
        setData(records);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err : new Error('Failed to load global performance data'));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [url]);

  return { data, loading, error };
}

export function useDatasetPerformance(datasetName: string | null): {
  data: DatasetPerformance | null;
  loading: boolean;
  error: Error | null;
} {
  const url = useBaseUrl(`/data/performance/${datasetName ?? ''}.json`);
  const [data, setData] = useState<DatasetPerformance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!datasetName) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    fetch(url)
      .then((response) => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Failed to load performance data for ${datasetName}`);
        return response.json();
      })
      .then((json) => {
        if (!active) return;
        setData(json == null ? { metric: null, entries: [] } : normalizePerformance(json));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err : new Error('Failed to load performance data'));
        setData(null);
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [datasetName, url]);

  return { data, loading, error };
}
