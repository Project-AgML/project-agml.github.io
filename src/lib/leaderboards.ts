import type { GlobalPerformanceRecord } from './performance';

export type LeaderboardGroupId = 'full' | 'sampled' | 'sampled_500';
export type LeaderboardBadgeKind = 'classification' | 'detection' | 'segmentation' | 'other';

export interface LeaderboardMatchCriteria {
  mlTasks?: string[];
  variants?: ('zero-shot' | 'fine-tuned')[];
  /**
   * Matches `record.sampling` (defaults to `'full'` when omitted on raw performance JSON files).
   * Add a `sampling` field (e.g. `"10_per_class"`) to raw benchmark entries in
   * `static/data/performance/<dataset>.json` to route them into a sampled leaderboard.
   */
  sampling?: string;
  /**
   * Optional sub-filter for few-shot tracks to separate `k`-shot fine-tuning (`k` fully labeled
   * images/class) from `k`-exemplar visual prompting (`k` cropped object boxes/class, no training).
   */
  fewShotMode?: 'shot' | 'exemplar';
  /** Inference-optimized runs only (true) or unoptimized only (false); omitted matches both. */
  optimized?: boolean;
}

export interface LeaderboardDefinition {
  id: string;
  title: string;
  shortTitle: string;
  scopeLabel: string;
  group: LeaderboardGroupId;
  badge: string;
  badgeKind: LeaderboardBadgeKind;
  description: string;
  match: LeaderboardMatchCriteria;
  /** Sidebar filters already fixed by this leaderboard's scope so they can be hidden. */
  lockedFilters: {
    mlTask?: boolean;
    tuned?: boolean;
    optimized?: boolean;
  };
}

export interface LeaderboardGroupMeta {
  id: LeaderboardGroupId;
  title: string;
  description: string;
}

export const LEADERBOARD_GROUPS: LeaderboardGroupMeta[] = [
  {
    id: 'full',
    title: 'Full-Dataset Benchmarks',
    description: 'Models evaluated across every image in each benchmarked AgML dataset.',
  },
  {
    id: 'sampled',
    title: 'Sampled Benchmarks',
    description: 'Stratified subset evaluations (e.g., 10 samples per class) enabling faster, broader model comparisons.',
  },
  {
    id: 'sampled_500',
    title: 'Sampled Benchmarks (500 Images)',
    description: 'Zero-shot runs on up to 500 stratified images per dataset (seed 42), an earlier protocol kept as its own boards.',
  },
];

// Add new leaderboard types here. Any leaderboard with zero matching records in global.json
// automatically renders as "Coming soon" on the hub until benchmark results with matching
// task / variant / sampling fields are added to static/data/performance/.
export const LEADERBOARD_DEFINITIONS: LeaderboardDefinition[] = [
  {
    id: 'zero-shot-object-detection',
    title: 'Zero-Shot Object Detection',
    shortTitle: 'Zero-Shot Detection (Full)',
    scopeLabel: 'Full datasets',
    group: 'full',
    badge: 'Object Detection',
    badgeKind: 'detection',
    description: 'Compare zero-shot object detection models evaluated across entire AgML detection datasets.',
    match: {
      mlTasks: ['object_detection'],
      variants: ['zero-shot'],
      sampling: 'full',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'zero-shot-image-classification',
    title: 'Zero-Shot Image Classification',
    shortTitle: 'Zero-Shot Classification (Full)',
    scopeLabel: 'Full datasets',
    group: 'full',
    badge: 'Image Classification',
    badgeKind: 'classification',
    description: 'Compare zero-shot image classification models evaluated across entire AgML classification datasets.',
    match: {
      mlTasks: ['image_classification'],
      variants: ['zero-shot'],
      sampling: 'full',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'zero-shot-classification-10-per-class',
    title: 'Zero-Shot Image Classification (10 / Class)',
    shortTitle: 'Zero-Shot Classification (10/class)',
    scopeLabel: '10 samples / class',
    group: 'sampled',
    badge: 'Image Classification',
    badgeKind: 'classification',
    description: 'Zero-shot classification evaluated on 10 sampled images per class to cover a wider range of models quickly.',
    match: {
      mlTasks: ['image_classification'],
      variants: ['zero-shot'],
      sampling: '10_per_class',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'zero-shot-detection-10-per-class',
    title: 'Zero-Shot Object Detection (10 / Class)',
    shortTitle: 'Zero-Shot Detection (10/class)',
    scopeLabel: '10 samples / class',
    group: 'sampled',
    badge: 'Object Detection',
    badgeKind: 'detection',
    description: 'Zero-shot object detection evaluated on 10 sampled images per class to cover a wider range of models quickly.',
    match: {
      mlTasks: ['object_detection'],
      variants: ['zero-shot'],
      sampling: '10_per_class',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'zero-shot-classification-500-images',
    title: 'Zero-Shot Image Classification (500 Images)',
    shortTitle: 'Zero-Shot Classification (500 images)',
    scopeLabel: 'Up to 500 images / dataset',
    group: 'sampled_500',
    badge: 'Image Classification',
    badgeKind: 'classification',
    description: 'Zero-shot classification on up to 500 images per dataset, stratified by class (seed 42; smaller datasets are used whole). A separate protocol from the 10-per-class boards, so scores are not comparable across them.',
    match: {
      mlTasks: ['image_classification'],
      variants: ['zero-shot'],
      sampling: 'max_500',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'zero-shot-detection-500-images',
    title: 'Zero-Shot Object Detection (500 Images)',
    shortTitle: 'Zero-Shot Detection (500 images)',
    scopeLabel: 'Up to 500 images / dataset',
    group: 'sampled_500',
    badge: 'Object Detection',
    badgeKind: 'detection',
    description: 'Zero-shot object detection on up to 500 images per dataset (seed 42; smaller datasets are used whole). A separate protocol from the 10-per-class boards, so scores are not comparable across them.',
    match: {
      mlTasks: ['object_detection'],
      variants: ['zero-shot'],
      sampling: 'max_500',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'few-shot-classification-10-per-class',
    title: 'Few-Shot Image Classification (10 / Class)',
    shortTitle: 'Few-Shot Classification (10/class)',
    scopeLabel: 'k labeled images · 10/class eval',
    group: 'sampled',
    badge: 'Image Classification',
    badgeKind: 'classification',
    description: 'K-shot fine-tuned classifiers (k=1, 3, 5, 10 labeled images/class) evaluated on a disjoint 10-per-class holdout split (seed=42).',
    match: {
      mlTasks: ['image_classification'],
      variants: ['fine-tuned'],
      sampling: '10_per_class',
      fewShotMode: 'shot',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'few-shot-detection-10-per-class',
    title: 'Few-Shot Object Detection — k-Shot Fine-Tuning (10 / Class)',
    shortTitle: 'Few-Shot Detection: k-Shot Fine-Tuning',
    scopeLabel: 'k labeled images · 10/class eval',
    group: 'sampled',
    badge: 'Object Detection',
    badgeKind: 'detection',
    description: 'Detectors fine-tuned on k fully annotated images per class (every object instance in each support image boxed), evaluated on a disjoint 10/class holdout (seed=42).',
    match: {
      mlTasks: ['object_detection'],
      variants: ['fine-tuned'],
      sampling: '10_per_class',
      fewShotMode: 'shot',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'few-shot-exemplar-detection-10-per-class',
    title: 'Visual Exemplar Object Detection — k-Exemplar (10 / Class)',
    shortTitle: 'Few-Shot Detection: k-Exemplar (No Training)',
    scopeLabel: 'k cropped boxes · training-free',
    group: 'sampled',
    badge: 'Object Detection',
    badgeKind: 'detection',
    description: 'Training-free visual-exemplar detectors prompted with only k cropped object boxes per class (much lower labeling effort than full-image annotation), evaluated on a disjoint 10/class holdout (seed=42).',
    match: {
      mlTasks: ['object_detection'],
      variants: ['fine-tuned'],
      sampling: '10_per_class',
      fewShotMode: 'exemplar',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
  {
    id: 'segmentation-10-shot',
    title: 'Few-Shot Semantic Segmentation (10 Images)',
    shortTitle: 'Segmentation: 10-Image Fine-Tuning',
    scopeLabel: '10 labeled images · 50-image eval',
    group: 'sampled',
    badge: 'Semantic Segmentation',
    badgeKind: 'segmentation',
    description: 'Segmentation heads fine-tuned on 10 labeled images per dataset and scored by mean IoU on up to 50 held-out images (seed=42). Mask values are mapped to classes as stored; mean IoU averages the classes present in the ground truth or predictions.',
    match: {
      mlTasks: ['semantic_segmentation'],
      variants: ['fine-tuned'],
      sampling: 'max_50',
    },
    lockedFilters: {
      mlTask: true,
      tuned: true,
    },
  },
];

const FULL_TASKS: Record<string, { title: string; badgeKind: LeaderboardBadgeKind; noun: string }> = {
  image_classification: { title: 'Image Classification', badgeKind: 'classification', noun: 'classification' },
  object_detection: { title: 'Object Detection', badgeKind: 'detection', noun: 'object detection' },
  semantic_segmentation: { title: 'Semantic Segmentation', badgeKind: 'segmentation', noun: 'segmentation' },
};

/**
 * A full-dataset leaderboard for one task / training variant / inference setting, as linked from the
 * Full-Dataset cards on /benchmarks (`/leaderboard?task=object_detection&variant=zero-shot&optimized=no`).
 * Only records evaluated on the whole split (`sampling` "full") match, so sampled and few-shot runs
 * never appear on a full-dataset board.
 */
export function fullLeaderboardFromQuery(
  task: string | null,
  variant: string | null,
  optimized: string | null
): LeaderboardDefinition | null {
  const meta = task ? FULL_TASKS[task] : undefined;
  if (!task || !meta) return null;
  const v = variant === 'fine-tuned' ? 'fine-tuned' : variant === 'zero-shot' ? 'zero-shot' : null;
  const opt = optimized === 'yes' ? true : optimized === 'no' ? false : undefined;
  const how = [v === 'fine-tuned' ? 'Fine-Tuned' : v === 'zero-shot' ? 'Zero-Shot' : null, opt ? 'Optimized' : null]
    .filter(Boolean)
    .join(' ');
  return {
    id: `full-${task}-${v ?? 'any'}-${opt == null ? 'any' : opt ? 'optimized' : 'unoptimized'}`,
    title: how ? `${how} ${meta.title}` : meta.title,
    shortTitle: `${how ? `${how} ` : ''}${meta.title} (Full)`,
    scopeLabel: 'Full datasets',
    group: 'full',
    badge: meta.title,
    badgeKind: meta.badgeKind,
    description: `Compare ${how ? `${how.toLowerCase()} ` : ''}${meta.noun} models evaluated across entire AgML ${meta.noun} datasets.`,
    match: {
      mlTasks: [task],
      ...(v ? { variants: [v] } : {}),
      sampling: 'full',
      ...(opt != null ? { optimized: opt } : {}),
    },
    lockedFilters: { mlTask: true, tuned: v != null, optimized: opt != null },
  };
}

const EXEMPLAR_MODEL_RE = /\(\d+-exemplar\)\s*$/i;

export function getLeaderboardById(id: string | null | undefined): LeaderboardDefinition | null {
  if (!id) return null;
  return LEADERBOARD_DEFINITIONS.find((board) => board.id === id) ?? null;
}

export function recordMatchesLeaderboard(
  record: GlobalPerformanceRecord,
  leaderboard: LeaderboardDefinition
): boolean {
  const { mlTasks, variants, sampling, fewShotMode, optimized } = leaderboard.match;
  if (optimized != null && Boolean(record.optimized) !== optimized) return false;
  if (mlTasks?.length && !(record.machine_learning_task && mlTasks.includes(record.machine_learning_task))) {
    return false;
  }
  if (variants?.length && !(record.variant && variants.includes(record.variant))) {
    return false;
  }
  if (sampling) {
    const recordSampling = (record.sampling || 'full').toLowerCase();
    if (recordSampling !== sampling.toLowerCase()) return false;
  }
  if (fewShotMode) {
    const isExemplar = EXEMPLAR_MODEL_RE.test(record.model || '');
    if (fewShotMode === 'exemplar' && !isExemplar) return false;
    if (fewShotMode === 'shot' && isExemplar) return false;
  }
  return true;
}

export function filterRecordsForLeaderboard(
  records: GlobalPerformanceRecord[],
  leaderboard: LeaderboardDefinition
): GlobalPerformanceRecord[] {
  return records.filter((record) => recordMatchesLeaderboard(record, leaderboard));
}

export interface LeaderboardSummary {
  recordCount: number;
  modelCount: number;
  datasetCount: number;
  hasData: boolean;
}

export function summarizeLeaderboard(
  records: GlobalPerformanceRecord[],
  leaderboard: LeaderboardDefinition
): LeaderboardSummary {
  const matching = filterRecordsForLeaderboard(records, leaderboard);
  const models = new Set<string>();
  const datasets = new Set<string>();
  for (const record of matching) {
    models.add(`${record.model}|||${record.machine_learning_task ?? ''}`);
    datasets.add(record.dataset);
  }
  return {
    recordCount: matching.length,
    modelCount: models.size,
    datasetCount: datasets.size,
    hasData: matching.length > 0,
  };
}
