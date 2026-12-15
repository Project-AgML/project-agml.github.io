// Aggregation helpers for the leaderboard charts (zero-shot ranking bars, few-shot scaling curves,
// and the model × plant-group heatmap). Pure functions, free of React/Docusaurus imports so they can
// be unit-tested directly (tests/benchmark-charts.test.ts).
//
// The recurring problem these solve: models are evaluated on very different numbers of datasets
// (5 vs 231 on the same board), so a plain "mean over everything each model ran on" compares
// averages over different datasets. Every view here can instead restrict to the datasets that all
// compared models share, and always reports how many datasets sit behind each number.

import type { GlobalPerformanceRecord } from './performance';
import type { TaxonomyTree, TreeNode } from './taxonomy';

export type ChartMetric = 'f1' | 'map' | 'precision' | 'recall' | 'miou';

export interface ScoreStats {
  mean: number;
  median: number;
  min: number;
  max: number;
  count: number;
}

export function summarize(values: number[]): ScoreStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    count: sorted.length,
  };
}

export function shortModelName(full: string): string {
  const idx = full.lastIndexOf('/');
  return idx >= 0 ? full.slice(idx + 1) : full;
}

function scoreOf(record: GlobalPerformanceRecord, metric: ChartMetric): number | null {
  const value = record.scores?.[metric];
  return value != null && Number.isFinite(value) ? value : null;
}

function intersect(a: Set<string> | null, b: Set<string>): Set<string> {
  if (a == null) return new Set(b);
  const out = new Set<string>();
  for (const value of a) if (b.has(value)) out.add(value);
  return out;
}

// ------------------------------------------------------------------------------------------------
// Shared-dataset selection
// ------------------------------------------------------------------------------------------------

export interface SharedSelection {
  /** Keys compared head-to-head (coverage at least `minShare` of the best-covered key). */
  included: string[];
  /** Keys left out because they cover too few datasets to share a meaningful set. */
  excluded: string[];
  /** Datasets every included key was evaluated on. */
  datasets: Set<string>;
}

// Picks the keys with reasonable coverage and the datasets they all share. Keys covering less than
// `minShare` of the best-covered key are dropped first, so one 5-dataset model can't collapse a
// 200-dataset intersection to 5.
export function selectSharedDatasets(coverage: Map<string, Set<string>>, minShare = 0.5): SharedSelection {
  const maxCount = Math.max(0, ...Array.from(coverage.values(), (set) => set.size));
  const included: string[] = [];
  const excluded: string[] = [];
  for (const [key, set] of coverage) {
    if (set.size > 0 && set.size >= maxCount * minShare) included.push(key);
    else excluded.push(key);
  }
  let shared: Set<string> | null = null;
  for (const key of included) shared = intersect(shared, coverage.get(key)!);
  return { included, excluded, datasets: shared ?? new Set() };
}

// ------------------------------------------------------------------------------------------------
// Zero-shot ranking (one bar per model)
// ------------------------------------------------------------------------------------------------

export interface ModelFamily {
  id: 'vlm' | 'sam' | 'encoder' | 'open-vocab';
  label: string;
}

const VLM_PATTERN = /gemma|qwen|glm|mistral|kimi|llava|internvl|molmo|pixtral|paligemma|phi-?\d/i;

export function classifyModelFamily(model: string, isDetection: boolean): ModelFamily {
  if (VLM_PATTERN.test(model)) return { id: 'vlm', label: 'Vision-language model (VLM)' };
  if (/sam3|sam-3|sam 3/i.test(model)) return { id: 'sam', label: 'SAM 3' };
  return isDetection
    ? { id: 'open-vocab', label: 'Open-vocabulary detector' }
    : { id: 'encoder', label: 'Vision-language encoder (CLIP-style)' };
}

export interface ModelBar {
  model: string;
  family: ModelFamily;
  stats: ScoreStats;
  /** Datasets this model has a score on (before any shared-dataset restriction). */
  coverage: number;
}

export interface ModelRanking {
  bars: ModelBar[];
  /** Distinct datasets with any score for this metric. */
  totalDatasets: number;
  shared: SharedSelection;
}

export function rankModels(
  records: GlobalPerformanceRecord[],
  metric: ChartMetric,
  isDetection: boolean,
  { sharedOnly }: { sharedOnly: boolean },
): ModelRanking {
  const scores = new Map<string, Map<string, number>>();
  const allDatasets = new Set<string>();
  for (const record of records) {
    const score = scoreOf(record, metric);
    if (score == null) continue;
    allDatasets.add(record.dataset);
    const byDataset = scores.get(record.model) ?? new Map<string, number>();
    byDataset.set(record.dataset, score);
    scores.set(record.model, byDataset);
  }

  const coverage = new Map(Array.from(scores, ([model, byDataset]) => [model, new Set(byDataset.keys())]));
  const shared = selectSharedDatasets(coverage);
  const models = sharedOnly ? shared.included : Array.from(scores.keys());

  const bars: ModelBar[] = [];
  for (const model of models) {
    const byDataset = scores.get(model)!;
    const values = Array.from(byDataset)
      .filter(([dataset]) => !sharedOnly || shared.datasets.has(dataset))
      .map(([, score]) => score);
    const stats = summarize(values);
    if (stats) bars.push({ model, family: classifyModelFamily(model, isDetection), stats, coverage: byDataset.size });
  }
  bars.sort((a, b) => b.stats.mean - a.stats.mean || a.model.localeCompare(b.model));
  return { bars, totalDatasets: allDatasets.size, shared };
}

// ------------------------------------------------------------------------------------------------
// Few-shot scaling curves (one line per base model × mode, points at each k)
// ------------------------------------------------------------------------------------------------

const K_PATTERN = /^(.*?)\s*\((\d+)-(shot|exemplar)\)\s*$/i;

export interface FewShotModel {
  base: string;
  k: number;
  kind: 'shot' | 'exemplar';
  seriesKey: string;
}

export function parseFewShotModel(model: string): FewShotModel | null {
  const match = K_PATTERN.exec(model);
  if (!match) return null;
  const base = match[1].trim();
  const kind = match[3].toLowerCase() === 'exemplar' ? 'exemplar' : 'shot';
  return { base, k: Number(match[2]), kind, seriesKey: `${base}|||${kind}` };
}

export interface FewShotSeries {
  key: string;
  base: string;
  kind: 'shot' | 'exemplar';
  /** One point per k, each averaged over the same datasets (see `datasets`). */
  points: { k: number; stats: ScoreStats }[];
  /** Datasets behind every point of this curve. */
  datasets: Set<string>;
}

export interface FewShotScaling {
  series: FewShotSeries[];
  kValues: number[];
  totalDatasets: number;
  shared: SharedSelection;
  sawShot: boolean;
  sawExemplar: boolean;
}

export function buildFewShotScaling(
  records: GlobalPerformanceRecord[],
  metric: ChartMetric,
  { sharedOnly }: { sharedOnly: boolean },
): FewShotScaling {
  // seriesKey -> k -> dataset -> score
  const raw = new Map<string, { base: string; kind: 'shot' | 'exemplar'; byK: Map<number, Map<string, number>> }>();
  const allKs = new Set<number>();
  const allDatasets = new Set<string>();
  let sawShot = false;
  let sawExemplar = false;

  for (const record of records) {
    const score = scoreOf(record, metric);
    if (score == null) continue;
    const parsed = parseFewShotModel(record.model);
    if (!parsed) continue;
    if (parsed.kind === 'exemplar') sawExemplar = true;
    else sawShot = true;
    allKs.add(parsed.k);
    allDatasets.add(record.dataset);
    const entry = raw.get(parsed.seriesKey) ?? { base: parsed.base, kind: parsed.kind, byK: new Map() };
    const byDataset = entry.byK.get(parsed.k) ?? new Map<string, number>();
    byDataset.set(record.dataset, score);
    entry.byK.set(parsed.k, byDataset);
    raw.set(parsed.seriesKey, entry);
  }

  // A curve only means something if every point averages the same datasets: a dataset missing at
  // one k would otherwise show up as a jump. Keep each series' datasets present at all of its ks.
  const consistent = new Map<string, Set<string>>();
  for (const [key, entry] of raw) {
    let datasets: Set<string> | null = null;
    for (const byDataset of entry.byK.values()) datasets = intersect(datasets, new Set(byDataset.keys()));
    consistent.set(key, datasets ?? new Set());
  }

  const shared = selectSharedDatasets(consistent);
  const keys = sharedOnly ? shared.included : Array.from(raw.keys());

  const series: FewShotSeries[] = [];
  for (const key of keys) {
    const entry = raw.get(key)!;
    const datasets = sharedOnly ? shared.datasets : consistent.get(key)!;
    if (datasets.size === 0) continue;
    const points = Array.from(entry.byK)
      .sort(([a], [b]) => a - b)
      .map(([k, byDataset]) => ({
        k,
        stats: summarize(Array.from(datasets, (dataset) => byDataset.get(dataset)).filter((v): v is number => v != null)),
      }))
      .filter((point): point is { k: number; stats: ScoreStats } => point.stats != null);
    if (points.length > 0) series.push({ key, base: entry.base, kind: entry.kind, points, datasets });
  }
  series.sort((a, b) => lastMean(b) - lastMean(a) || a.base.localeCompare(b.base));

  return {
    series,
    kValues: Array.from(allKs).sort((a, b) => a - b),
    totalDatasets: allDatasets.size,
    shared,
    sawShot,
    sawExemplar,
  };
}

export function lastMean(series: FewShotSeries): number {
  return series.points[series.points.length - 1]?.stats.mean ?? 0;
}

// ------------------------------------------------------------------------------------------------
// Plant-group heatmap (rows = models, columns = taxonomy nodes)
// ------------------------------------------------------------------------------------------------

export interface GroupColumn {
  id: string;
  label: string;
  /** Benchmarked datasets under this column (after the current filters). */
  datasets: Set<string>;
  /** False for the folded "Other" column and leaf nodes with nothing to drill into. */
  drillable: boolean;
}

export interface GroupColumns {
  /** The node whose children are the columns (the tree root when nothing is selected). */
  parent: TreeNode;
  /** What the columns are ("Crop group", "Family", ...). */
  level: string;
  columns: GroupColumn[];
}

// Columns for the heatmap: the children of the selected node (or of the root), restricted to the
// datasets that have results, largest first. Past `maxColumns`, the rest fold into one "Other"
// column. A leaf node shows itself as the only column.
export function taxonomyColumns(
  tree: TaxonomyTree,
  nodeId: string,
  available: Set<string>,
  maxColumns = 10,
): GroupColumns {
  const parent = tree.byId.get(nodeId) ?? tree.root;
  const restrict = (node: TreeNode) => new Set([...node.datasets].filter((dataset) => available.has(dataset)));

  if (parent.children.length === 0) {
    return {
      parent,
      level: parent.level,
      columns: [{ id: parent.id, label: parent.label, datasets: restrict(parent), drillable: false }],
    };
  }

  const columns = parent.children
    .map((child) => ({ id: child.id, label: child.label, datasets: restrict(child), drillable: child.children.length > 0 }))
    .filter((column) => column.datasets.size > 0)
    .sort((a, b) => b.datasets.size - a.datasets.size || a.label.localeCompare(b.label));

  if (columns.length > maxColumns) {
    const kept = columns.slice(0, maxColumns - 1);
    const rest = columns.slice(maxColumns - 1);
    const other = new Set(rest.flatMap((column) => [...column.datasets]));
    kept.push({ id: '__other__', label: `Other (${rest.length})`, datasets: other, drillable: false });
    return { parent, level: parent.childLevel ?? 'Group', columns: kept };
  }
  return { parent, level: parent.childLevel ?? 'Group', columns };
}

export interface HeatmapRow {
  key: string;
  label: string;
  tag?: string;
}

// cells.get(rowKey).get(columnId) = stats over that row's datasets in that column. `rowOf` maps a
// record to its row (or null to skip it). When `datasets` is given, only those datasets count
// (used for the shared-datasets mode).
export function groupMatrix(
  records: GlobalPerformanceRecord[],
  metric: ChartMetric,
  columns: GroupColumn[],
  rowOf: (record: GlobalPerformanceRecord) => string | null,
  datasets?: Set<string>,
): Map<string, Map<string, ScoreStats>> {
  const values = new Map<string, Map<string, number[]>>();
  for (const record of records) {
    const score = scoreOf(record, metric);
    if (score == null) continue;
    if (datasets && !datasets.has(record.dataset)) continue;
    const row = rowOf(record);
    if (row == null) continue;
    for (const column of columns) {
      if (!column.datasets.has(record.dataset)) continue;
      const byColumn = values.get(row) ?? new Map<string, number[]>();
      const list = byColumn.get(column.id) ?? [];
      list.push(score);
      byColumn.set(column.id, list);
      values.set(row, byColumn);
    }
  }
  const cells = new Map<string, Map<string, ScoreStats>>();
  for (const [row, byColumn] of values) {
    const out = new Map<string, ScoreStats>();
    for (const [column, list] of byColumn) {
      const stats = summarize(list);
      if (stats) out.set(column, stats);
    }
    cells.set(row, out);
  }
  return cells;
}

// What the leaderboard page hands each chart so it can show the plant-group breakdown and let a
// column click narrow the page's plant-group filter.
export interface ChartTaxonomy {
  tree: TaxonomyTree;
  nodeId: string;
  rootLabel: string;
  onSelectNode: (id: string) => void;
}

// Stable color slot per model family, so a family keeps its color when a filter removes another.
export const FAMILY_SLOTS: Record<ModelFamily['id'], number> = {
  encoder: 0,
  'open-vocab': 0,
  vlm: 1,
  sam: 2,
};
