import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import {
  computeModelComparisonDetail,
  computeModelComparisons,
  computeModelOptions,
  filterGlobalRecords,
  isNearChance,
  METRIC_LABELS,
  SMALL_SAMPLE_N,
  useGlobalPerformance,
} from '../../lib/performance';
import type { CategoryComparisons, CategoryScores, GlobalPerformanceRecord, ModelOption } from '../../lib/performance';
import {
  filterRecordsForLeaderboard,
  getLeaderboardById,
  LEADERBOARD_DEFINITIONS,
  summarizeLeaderboard,
} from '../../lib/leaderboards';
import type { LeaderboardBadgeKind, LeaderboardDefinition, LeaderboardSummary } from '../../lib/leaderboards';
import { MultiSelectDropdown } from '../../components/MultiSelectDropdown';
import { LeaderboardDetailModal } from '../../components/LeaderboardDetailModal';
import { DatasetBenchmarksView } from '../../components/DatasetBenchmarksView';
import { FewShotScalingChart } from '../../components/FewShotScalingChart';
import { ZeroShotOverviewChart } from '../../components/ZeroShotOverviewChart';
import { TaxonomyGroupSelect } from '../../components/TaxonomyGroupSelect';
import { useAllBenchmarks } from '../../lib/benchmarks';
import { useTaxonomyData } from '../../lib/collectionCode';
import { buildTree, resolveDatasets } from '../../lib/taxonomy';
import type { TreeKind } from '../../lib/taxonomy';
import type { ChartTaxonomy } from '../../lib/benchmarkCharts';
import { useDatasets } from '../../lib/datasets';
import { toDisplayLabel } from '../../lib/labelOverrides';
import styles from './index.module.css';

const DATASET_BENCHMARKS_TYPE = 'dataset-benchmarks-classification';

type SortField = 'f1' | 'map' | 'precision' | 'recall' | 'miou';

const SORT_FIELDS: { value: SortField; label: string }[] = [
  { value: 'f1', label: 'Avg F1 rank' },
  { value: 'map', label: 'Avg mAP rank' },
  { value: 'precision', label: 'Avg Precision rank' },
  { value: 'recall', label: 'Avg Recall rank' },
  { value: 'miou', label: 'Avg mIoU rank' },
];

// Models with fewer shared datasets than this are left out of the default selection: their
// average rank rests on too few datasets and shrinks everyone's shared set.
const MIN_DEFAULT_DATASETS = 10;

function boardDefaultMetric(board: { badgeKind: LeaderboardBadgeKind; id: string }): SortField {
  if (board.badgeKind === 'segmentation') return 'miou';
  return board.badgeKind === 'detection' && board.id.startsWith('few-shot-') ? 'map' : 'f1';
}

function boardSortFields(kind: LeaderboardBadgeKind) {
  if (kind === 'segmentation') return SORT_FIELDS.filter((f) => f.value === 'miou');
  if (kind === 'detection') return SORT_FIELDS.filter((f) => f.value !== 'miou');
  return SORT_FIELDS.filter((f) => f.value !== 'map' && f.value !== 'miou');
}

const MATRIX_PAGE_SIZE = 15;

const TREE_ROOT_LABELS: Record<TreeKind, string> = {
  role: 'All plant roles',
  group: 'All crop groups',
  botanical: 'All families',
};
const MODEL_LIST_PAGE_SIZE = 15;

function shortTaskLabel(value: string) {
  const lower = value.toLowerCase();
  if (lower.includes('classif')) return 'Classification';
  if (lower.includes('detect')) return 'Detection';
  if (lower.includes('segment')) return 'Segmentation';
  return toDisplayLabel(value);
}

function formatAvgRank(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function badgeClassName(kind: LeaderboardBadgeKind): string {
  switch (kind) {
    case 'classification':
      return styles.badgeClassification;
    case 'detection':
      return styles.badgeDetection;
    case 'segmentation':
      return styles.badgeSegmentation;
    default:
      return styles.badgeOther;
  }
}

function CheckboxFilterGroup({
  label,
  options,
  selected,
  onToggle,
  formatOption = (value: string) => value,
}: {
  label: string;
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
  formatOption?: (value: string) => string;
}) {
  return (
    <div className={styles.filterGroup}>
      <p className={styles.filterGroupLabel}>{label}</p>
      <div className={styles.filterGroupOptions}>
        {options.map((option) => (
          <label key={option} className={styles.checkboxRow}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={selected.includes(option)}
              onChange={() => onToggle(option)}
            />
            <span>{formatOption(option)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

type HubCategory = 'full' | 'sampled' | 'datasets';

const HUB_CATEGORIES: { id: HubCategory; label: string; description: string }[] = [
  {
    id: 'full',
    label: 'Full-Dataset Models',
    description: 'Models evaluated across every image in each benchmarked AgML dataset.',
  },
  {
    id: 'sampled',
    label: 'Sampled Models',
    description: 'Stratified subset evaluations (e.g., 10 samples per class) for faster, broader model coverage.',
  },
  {
    id: 'datasets',
    label: 'Dataset Quality',
    description: 'Structural quality, content difficulty, diversity, and annotation reliability across AgML datasets.',
  },
];

function LeaderboardHub({
  summaries,
  datasetBenchmarkCount,
  loading,
  error,
}: {
  summaries: Map<string, LeaderboardSummary>;
  datasetBenchmarkCount: number;
  loading: boolean;
  error: Error | null;
}) {
  const [activeCategory, setActiveCategory] = useState<HubCategory>('full');
  const currentMeta = HUB_CATEGORIES.find((c) => c.id === activeCategory) ?? HUB_CATEGORIES[0];

  const boardsForCategory = useMemo(
    () =>
      activeCategory === 'datasets'
        ? []
        : LEADERBOARD_DEFINITIONS.filter((board) => board.group === activeCategory),
    [activeCategory]
  );

  return (
    <div className={styles.hub}>
      <header className={styles.hubHeader}>
        <div className={styles.hubHeaderRow}>
          <div>
            <h1 className={styles.hubTitle}>AgML Benchmarks</h1>
            <p className={styles.hubSubtitle}>
              Select a benchmark category to explore model leaderboards or dataset quality evaluations.
            </p>
          </div>
          <div className={styles.hubCategoryTabs} role="tablist" aria-label="Benchmark category">
            {HUB_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.id}
                className={`${styles.hubCategoryTab} ${activeCategory === cat.id ? styles.hubCategoryTabActive : ''}`}
                onClick={() => setActiveCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>
        <p className={styles.hubCategoryDesc}>{currentMeta.description}</p>
      </header>

      {loading && <p className={styles.status}>Loading benchmarks…</p>}
      {error && <p className={styles.status}>Error: {error.message}</p>}

      {!loading && !error && activeCategory !== 'datasets' && (
        <div className={styles.hubGrid}>
          {boardsForCategory.map((board) => {
            const summary = summaries.get(board.id) ?? {
              recordCount: 0,
              modelCount: 0,
              datasetCount: 0,
              hasData: false,
            };

            const cardContent = (
              <>
                <div className={styles.hubCardTop}>
                  <span className={`${styles.taskBadge} ${badgeClassName(board.badgeKind)}`}>{board.badge}</span>
                  <span className={styles.scopePill}>{board.scopeLabel}</span>
                  {!summary.hasData && <span className={styles.comingSoonPill}>Coming soon</span>}
                </div>
                <h3 className={styles.hubCardTitle}>{board.title}</h3>
                <p className={styles.hubCardDescription}>{board.description}</p>
                <div className={styles.hubCardFooter}>
                  {summary.hasData ? (
                    <>
                      <span className={styles.hubCardStats}>
                        {summary.modelCount} model{summary.modelCount === 1 ? '' : 's'} · {summary.datasetCount}{' '}
                        dataset{summary.datasetCount === 1 ? '' : 's'}
                      </span>
                      <span className={styles.hubCardAction}>Open leaderboard →</span>
                    </>
                  ) : (
                    <span className={styles.hubCardStats}>Benchmark results coming soon</span>
                  )}
                </div>
              </>
            );

            if (!summary.hasData) {
              return (
                <div key={board.id} className={`${styles.hubCard} ${styles.hubCardDisabled}`} aria-disabled="true">
                  {cardContent}
                </div>
              );
            }

            return (
              <Link
                key={board.id}
                to={`/leaderboard?type=${encodeURIComponent(board.id)}`}
                className={styles.hubCard}
              >
                {cardContent}
              </Link>
            );
          })}
        </div>
      )}

      {!loading && !error && activeCategory === 'datasets' && (
        <div className={styles.hubGrid}>
          <Link
            to={`/leaderboard?type=${encodeURIComponent(DATASET_BENCHMARKS_TYPE)}`}
            className={styles.hubCard}
          >
            <div className={styles.hubCardTop}>
              <span className={`${styles.taskBadge} ${styles.badgeClassification}`}>Image Classification</span>
              <span className={styles.scopePill}>Dataset quality</span>
            </div>
            <h3 className={styles.hubCardTitle}>Image Classification Dataset Quality</h3>
            <p className={styles.hubCardDescription}>
              Sortable quality scores (Structural, Difficulty, Diversity, Annotation), duplicate rates, class imbalance, and label noise across benchmarked classification datasets.
            </p>
            <div className={styles.hubCardFooter}>
              <span className={styles.hubCardStats}>
                {datasetBenchmarkCount.toLocaleString()} dataset{datasetBenchmarkCount === 1 ? '' : 's'} · 4 quality axes
              </span>
              <span className={styles.hubCardAction}>Open benchmarks →</span>
            </div>
          </Link>

          <div className={`${styles.hubCard} ${styles.hubCardDisabled}`} aria-disabled="true">
            <div className={styles.hubCardTop}>
              <span className={`${styles.taskBadge} ${styles.badgeDetection}`}>Object Detection</span>
              <span className={styles.scopePill}>Dataset quality</span>
              <span className={styles.comingSoonPill}>Coming soon</span>
            </div>
            <h3 className={styles.hubCardTitle}>Object Detection Dataset Quality</h3>
            <p className={styles.hubCardDescription}>
              Box geometry, class balance, duplicate, and annotation reliability benchmarks for AgML object detection datasets.
            </p>
            <div className={styles.hubCardFooter}>
              <span className={styles.hubCardStats}>Benchmark pipeline in progress</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ScopedLeaderboardView({
  leaderboard,
  records,
  activeBoards,
  loading,
  error,
}: {
  leaderboard: LeaderboardDefinition;
  records: GlobalPerformanceRecord[];
  activeBoards: LeaderboardDefinition[];
  loading: boolean;
  error: Error | null;
}) {
  const { data: datasets } = useDatasets();

  const [search, setSearch] = useState('');
  const searchDeferred = useDeferredValue(search);
  const [cropTypes, setCropTypes] = useState<string[]>([]);
  const [mlTasks, setMlTasks] = useState<string[]>([]);
  const [agTasks, setAgTasks] = useState<string[]>([]);
  const [tuned, setTuned] = useState<('tuned' | 'not-tuned')[]>([]);
  const [optimizedValues, setOptimizedValues] = useState<('optimized' | 'not-optimized')[]>([]);
  const [platforms, setPlatforms] = useState<string[]>([]);
  // Plant-group filter (shared taxonomy with the dataset browser). Crop group is the default view.
  const [treeKind, setTreeKind] = useState<TreeKind>('group');
  const [taxNodeId, setTaxNodeId] = useState('');
  const defaultMetric: SortField = boardDefaultMetric(leaderboard);
  const [sortBy, setSortBy] = useState<SortField>(defaultMetric);
  const [breakdownMetric, setBreakdownMetric] = useState<SortField>(defaultMetric);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);

  // Reset filters and selection when switching between leaderboard types so stale state never leaks.
  useEffect(() => {
    const nextMetric: SortField = boardDefaultMetric(leaderboard);
    setSearch('');
    setCropTypes([]);
    setMlTasks([]);
    setAgTasks([]);
    setTuned([]);
    setOptimizedValues([]);
    setPlatforms([]);
    setTaxNodeId('');
    setSortBy(nextMetric);
    setBreakdownMetric(nextMetric);
    setSelectedIds([]);
    setDetailId(null);
  }, [leaderboard.id, leaderboard.badgeKind]);

  const { cropTypeOptions, mlTaskOptions, platformOptions, datasetSet } = useMemo(() => {
    const cropSet = new Set<string>();
    const taskSet = new Set<string>();
    const platformSet = new Set<string>();
    const dsSet = new Set<string>();
    for (const record of records) {
      record.crop_types?.forEach((crop) => cropSet.add(crop));
      if (record.machine_learning_task) taskSet.add(record.machine_learning_task);
      if (record.platform) platformSet.add(record.platform);
      dsSet.add(record.dataset);
    }
    return {
      cropTypeOptions: Array.from(cropSet).sort((a, b) => a.localeCompare(b)),
      mlTaskOptions: Array.from(taskSet).sort((a, b) => a.localeCompare(b)),
      platformOptions: Array.from(platformSet).sort((a, b) => a.localeCompare(b)),
      datasetSet: dsSet,
    };
  }, [records]);

  const { agTaskOptions, datasetsByAgTask } = useMemo(() => {
    const agTaskSet = new Set<string>();
    const byAgTask = new Map<string, string[]>();
    for (const dataset of datasets) {
      // VLM agricultural tasks aren't standardized yet, so they're left out of this filter.
      if (!dataset.agricultural_task || dataset.dataset_type === 'vlm') continue;
      if (datasetSet.size > 0 && !datasetSet.has(dataset.name)) continue;
      for (const task of [dataset.agricultural_task].flat()) {
        agTaskSet.add(task);
        const list = byAgTask.get(task) ?? [];
        list.push(dataset.name);
        byAgTask.set(task, list);
      }
    }
    return {
      agTaskOptions: Array.from(agTaskSet).sort((a, b) => a.localeCompare(b)),
      datasetsByAgTask: byAgTask,
    };
  }, [datasets, datasetSet]);

  const agTaskDatasets = useMemo(() => {
    if (!agTasks.length) return [];
    return agTasks.flatMap((task) => datasetsByAgTask.get(task) ?? []);
  }, [agTasks, datasetsByAgTask]);

  // Taxonomy tree over this leaderboard's datasets, resolved from each record's crop labels.
  const { taxonomy } = useTaxonomyData();
  const taxonomyTree = useMemo(() => {
    if (!taxonomy || records.length === 0) return null;
    const cropsByDataset = new Map<string, string[] | null>();
    for (const record of records) {
      if (!cropsByDataset.has(record.dataset)) cropsByDataset.set(record.dataset, record.crop_types);
    }
    const inputs = Array.from(cropsByDataset, ([name, crop_types]) => ({ name, crop_types }));
    return buildTree(treeKind, resolveDatasets(inputs, taxonomy, null).resolved, taxonomy, { includeINatAg: false });
  }, [taxonomy, records, treeKind]);
  const selectedTaxNode = (taxNodeId && taxonomyTree?.byId.get(taxNodeId)) || null;

  const changeTreeKind = (kind: TreeKind) => {
    setTreeKind(kind);
    setTaxNodeId(''); // node ids differ between trees
  };

  // Datasets allowed by the ag-task and plant-group filters together. An empty intersection must
  // still filter everything out, hence the sentinel (filterGlobalRecords treats [] as "no filter").
  const scopedDatasets = useMemo(() => {
    if (!agTaskDatasets.length && !selectedTaxNode) return [];
    let names = agTaskDatasets.length ? agTaskDatasets : Array.from(selectedTaxNode!.datasets);
    if (agTaskDatasets.length && selectedTaxNode) names = names.filter((name) => selectedTaxNode.datasets.has(name));
    return names.length ? names : ['__no_matching_dataset__'];
  }, [agTaskDatasets, selectedTaxNode]);

  const toggleValue = <T,>(setter: (updater: (current: T[]) => T[]) => void, value: T) => {
    setter((current) => (current.includes(value) ? current.filter((v) => v !== value) : [...current, value]));
  };

  const hasActiveFilters =
    Boolean(taxNodeId) ||
    cropTypes.length > 0 ||
    mlTasks.length > 0 ||
    agTasks.length > 0 ||
    tuned.length > 0 ||
    optimizedValues.length > 0 ||
    platforms.length > 0;
  const clearFilters = () => {
    setTaxNodeId('');
    setCropTypes([]);
    setMlTasks([]);
    setAgTasks([]);
    setTuned([]);
    setOptimizedValues([]);
    setPlatforms([]);
  };

  const filterOptions = useMemo(
    () => ({
      cropTypes,
      mlTasks,
      tuned,
      optimizedValues,
      platforms,
      datasets: scopedDatasets,
    }),
    [cropTypes, mlTasks, tuned, optimizedValues, platforms, scopedDatasets]
  );

  // Datasets with results under every filter except the plant group: the selector's counts.
  const taxonomyAvailable = useMemo(
    () => new Set(filterGlobalRecords(records, { ...filterOptions, datasets: agTaskDatasets }).map((record) => record.dataset)),
    [records, filterOptions, agTaskDatasets]
  );

  const chartTaxonomy: ChartTaxonomy | null = useMemo(
    () =>
      taxonomyTree
        ? {
            tree: taxonomyTree,
            nodeId: taxNodeId,
            rootLabel: TREE_ROOT_LABELS[treeKind],
            onSelectNode: setTaxNodeId,
          }
        : null,
    [taxonomyTree, taxNodeId, treeKind]
  );

  const modelOptions = useMemo(() => computeModelOptions(records, filterOptions), [records, filterOptions]);

  const initializedBoardRef = useRef<string | null>(null);

  // Filters can shrink the eligible model pool out from under an existing selection — drop any
  // selected model that no longer has a matching result rather than silently comparing stale data.
  // On non-few-shot leaderboards, auto-select the largest subset of models that share a meaningful
  // dataset overlap on the board's primary metric (avoiding disjoint metric sets or tiny 4-dataset
  // models collapsing the shared intersection to zero).
  useEffect(() => {
    if (!leaderboard.id.startsWith('few-shot-') && modelOptions.length > 0 && initializedBoardRef.current !== leaderboard.id) {
      initializedBoardRef.current = leaderboard.id;
      const primaryMetric: keyof CategoryScores = boardDefaultMetric(leaderboard);
      const fallbackMetric: keyof CategoryScores = primaryMetric === 'map' ? 'f1' : primaryMetric === 'miou' ? 'miou' : 'map';

      const buildDatasetSets = (metricKey: keyof CategoryScores) => {
        const sets = new Map<string, Set<string>>();
        for (const r of records) {
          if (r.scores?.[metricKey] == null) continue;
          const id = `${r.model}|||${r.machine_learning_task ?? ''}`;
          let s = sets.get(id);
          if (!s) {
            s = new Set<string>();
            sets.set(id, s);
          }
          s.add(r.dataset);
        }
        return sets;
      };

      let byId = buildDatasetSets(primaryMetric);
      if (byId.size < 2) byId = buildDatasetSets(fallbackMetric);

      const withData = modelOptions.filter((opt) => (byId.get(opt.id)?.size ?? 0) > 0);
      const wellCovered = withData.filter((opt) => (byId.get(opt.id)?.size ?? 0) >= MIN_DEFAULT_DATASETS);
      const candidates = (wellCovered.length >= 2 ? wellCovered : withData)
        .sort((a, b) => (byId.get(b.id)?.size ?? 0) - (byId.get(a.id)?.size ?? 0));

      const chosen: string[] = [];
      let intersection: Set<string> | null = null;
      const minOverlap = Math.min(5, candidates.length >= 2 ? (byId.get(candidates[1].id)?.size ?? 1) : 1);

      for (const opt of candidates) {
        const dsSet = byId.get(opt.id)!;
        if (intersection === null) {
          intersection = new Set(dsSet);
          chosen.push(opt.id);
        } else {
          const next = new Set<string>();
          for (const d of intersection) {
            if (dsSet.has(d)) next.add(d);
          }
          if (next.size >= minOverlap || (chosen.length < 2 && next.size > 0)) {
            intersection = next;
            chosen.push(opt.id);
          }
        }
      }

      setSelectedIds(chosen.length >= 2 ? chosen : modelOptions.map((option) => option.id));
      return;
    }
    setSelectedIds((current) => {
      const available = new Set(modelOptions.map((option) => option.id));
      const next = current.filter((id) => available.has(id));
      return next.length === current.length ? current : next;
    });
  }, [modelOptions, leaderboard.id, leaderboard.badgeKind, records]);

  const visibleModelOptions = useMemo(() => {
    const q = searchDeferred.trim().toLowerCase();
    if (!q) return modelOptions;
    return modelOptions.filter((option) => option.model.toLowerCase().includes(q));
  }, [modelOptions, searchDeferred]);

  // Group the selector list by CV task when multiple tasks exist in the same leaderboard.
  const modelSections = useMemo(() => {
    const groups = new Map<string, { task: string | null; options: typeof visibleModelOptions }>();
    for (const option of visibleModelOptions) {
      const key = option.task ?? '';
      const group = groups.get(key) ?? { task: option.task, options: [] };
      group.options.push(option);
      groups.set(key, group);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.task == null) return 1;
      if (b.task == null) return -1;
      return shortTaskLabel(a.task).localeCompare(shortTaskLabel(b.task));
    });
  }, [visibleModelOptions]);

  const showTaskHeaders = modelSections.length > 1;

  const modelListRows = useMemo(() => {
    const rows: ({ kind: 'header'; key: string; task: string | null } | { kind: 'option'; key: string; option: ModelOption })[] = [];
    for (const section of modelSections) {
      if (showTaskHeaders) {
        rows.push({ kind: 'header', key: `header-${section.task ?? '__none__'}`, task: section.task });
      }
      for (const option of section.options) rows.push({ kind: 'option', key: option.id, option });
    }
    return rows;
  }, [modelSections, showTaskHeaders]);

  const [modelListPage, setModelListPage] = useState(0);
  useEffect(() => {
    setModelListPage(0);
  }, [modelListRows]);

  const modelListTotalPages = Math.max(1, Math.ceil(modelListRows.length / MODEL_LIST_PAGE_SIZE));
  const modelListPageStart = modelListPage * MODEL_LIST_PAGE_SIZE;
  const modelListPageRows = useMemo(() => {
    const slice = modelListRows.slice(modelListPageStart, modelListPageStart + MODEL_LIST_PAGE_SIZE);
    if (showTaskHeaders && slice.length && slice[0].kind === 'option') {
      for (let i = modelListPageStart - 1; i >= 0; i--) {
        const prior = modelListRows[i];
        if (prior.kind === 'header') return [prior, ...slice];
      }
    }
    return slice;
  }, [modelListRows, modelListPageStart, showTaskHeaders]);

  const toggleModel = (id: string) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((v) => v !== id) : [...current, id]));
  };

  const canSelectAll =
    visibleModelOptions.length >= 2 &&
    visibleModelOptions.length <= 12 &&
    visibleModelOptions.some((option) => !selectedIds.includes(option.id));

  const comparisons: CategoryComparisons = useMemo(
    () => computeModelComparisons(records, selectedIds, filterOptions),
    [records, selectedIds, filterOptions]
  );

  const modelOptionById = useMemo(() => new Map(modelOptions.map((option) => [option.id, option])), [modelOptions]);

  const filteredRecordsForChart = useMemo(
    () => filterGlobalRecords(records, filterOptions),
    [records, filterOptions]
  );

  const comparisonRows = useMemo(() => {
    const avgRankById = (field: SortField) => new Map(comparisons[field].entries.map((entry) => [entry.id, entry.avgRank]));
    const f1ById = avgRankById('f1');
    const mapById = avgRankById('map');
    const precisionById = avgRankById('precision');
    const recallById = avgRankById('recall');
    const miouById = avgRankById('miou');
    const sortEntryById = new Map(comparisons[sortBy].entries.map((entry) => [entry.id, entry]));

    return selectedIds
      .map((id) => {
        const option = modelOptionById.get(id);
        const sortEntry = sortEntryById.get(id);
        return {
          id,
          model: option?.model ?? id,
          task: option?.task ?? null,
          f1: f1ById.get(id) ?? null,
          map: mapById.get(id) ?? null,
          precision: precisionById.get(id) ?? null,
          recall: recallById.get(id) ?? null,
          miou: miouById.get(id) ?? null,
          meanScore: sortEntry?.meanScore ?? null,
          nearChanceCount: sortEntry?.nearChanceCount ?? 0,
        };
      })
      .sort((a, b) => {
        const rankA = a[sortBy];
        const rankB = b[sortBy];
        if (rankA == null && rankB == null) return 0;
        if (rankA == null) return 1;
        if (rankB == null) return -1;
        return rankA - rankB;
      });
  }, [selectedIds, comparisons, sortBy, modelOptionById]);

  const activeSortFields = useMemo(() => boardSortFields(leaderboard.badgeKind), [leaderboard.badgeKind]);
  const showChance = sortBy === 'f1' && leaderboard.badgeKind === 'classification';

  const compareGridStyle = useMemo(
    () => ({
      gridTemplateColumns: `minmax(40px, 0.3fr) minmax(180px, 1.8fr) minmax(90px, 0.8fr)${showChance ? ' minmax(90px, 0.8fr)' : ''} repeat(${activeSortFields.length}, minmax(100px, 1fr))`,
    }),
    [activeSortFields.length, showChance]
  );

  const hasAnyComparison = activeSortFields.some((field) => comparisons[field.value].datasets.length > 0);
  const currentDatasetCount = comparisons[sortBy].datasets.length;

  const breakdownComparison = comparisons[breakdownMetric];
  const breakdownEntries = useMemo(
    () => [...breakdownComparison.entries].sort((a, b) => a.model.localeCompare(b.model)),
    [breakdownComparison]
  );
  const matrixGridStyle = {
    gridTemplateColumns: `minmax(160px, 1.6fr) repeat(${breakdownEntries.length}, minmax(100px, 1fr))`,
  };

  const [matrixPage, setMatrixPage] = useState(0);
  useEffect(() => {
    setMatrixPage(0);
  }, [breakdownComparison]);
  const matrixTotalPages = Math.max(1, Math.ceil(breakdownComparison.datasets.length / MATRIX_PAGE_SIZE));
  const matrixPageStart = matrixPage * MATRIX_PAGE_SIZE;
  const matrixPageDatasets = breakdownComparison.datasets.slice(matrixPageStart, matrixPageStart + MATRIX_PAGE_SIZE);

  const detail = useMemo(
    () =>
      detailId && selectedIds.includes(detailId)
        ? computeModelComparisonDetail(records, detailId, selectedIds, sortBy, comparisons, filterOptions)
        : null,
    [records, detailId, selectedIds, sortBy, comparisons, filterOptions]
  );

  return (
    <>
      <LeaderboardDetailModal detail={detail} open={detail != null} onClose={() => setDetailId(null)} />

      <div className={styles.boardHeaderBar}>
        <div className={styles.boardHeaderLeft}>
          <Link to="/leaderboard" className={styles.backLink}>
            ← All benchmarks
          </Link>
          <span className={styles.boardHeaderDivider} aria-hidden="true">/</span>
          <h1 className={styles.boardHeaderTitle}>{leaderboard.title}</h1>
          <span className={`${styles.taskBadge} ${badgeClassName(leaderboard.badgeKind)}`}>{leaderboard.badge}</span>
          <span className={styles.scopePill}>{leaderboard.scopeLabel}</span>
        </div>
        {activeBoards.length > 1 && (
          <nav className={styles.boardSwitcher} aria-label="Switch leaderboard">
            {activeBoards.map((board) => (
              <Link
                key={board.id}
                to={`/leaderboard?type=${encodeURIComponent(board.id)}`}
                className={`${styles.switcherPill} ${board.id === leaderboard.id ? styles.switcherPillActive : ''}`}
                aria-current={board.id === leaderboard.id ? 'page' : undefined}
              >
                {board.shortTitle}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <div className={styles.toolbar}>
        <input
          type="search"
          placeholder="search models..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className={styles.searchInput}
        />
        <div className={styles.toolbarRight}>
          <span className={styles.resultCount}>
            {modelOptions.length.toLocaleString()} model{modelOptions.length === 1 ? '' : 's'} ·{' '}
            {datasetSet.size.toLocaleString()} dataset{datasetSet.size === 1 ? '' : 's'}
          </span>
          {hasActiveFilters && (
            <button type="button" className={styles.clearButton} onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      <div className={styles.body}>
        <aside className={styles.sidebar}>
          <TaxonomyGroupSelect
            tree={taxonomyTree}
            kind={treeKind}
            onKindChange={changeTreeKind}
            nodeId={taxNodeId}
            onNodeChange={setTaxNodeId}
            available={taxonomyAvailable}
          />
          {!leaderboard.lockedFilters.mlTask && mlTaskOptions.length > 1 && (
            <CheckboxFilterGroup
              label="CV Task"
              options={mlTaskOptions}
              selected={mlTasks}
              onToggle={(value) => toggleValue(setMlTasks, value)}
              formatOption={shortTaskLabel}
            />
          )}
          <div className={styles.filterGroup}>
            <MultiSelectDropdown
              label="Agricultural Task"
              options={agTaskOptions}
              selected={agTasks}
              onToggle={(value) => toggleValue(setAgTasks, value)}
              formatOption={toDisplayLabel}
            />
          </div>
          <div className={styles.filterGroup}>
            <MultiSelectDropdown
              label="Exact crop label"
              options={cropTypeOptions}
              selected={cropTypes}
              onToggle={(value) => toggleValue(setCropTypes, value)}
              formatOption={toDisplayLabel}
            />
          </div>
          {!leaderboard.lockedFilters.tuned && (
            <CheckboxFilterGroup
              label="Tuned"
              options={['tuned', 'not-tuned']}
              selected={tuned}
              onToggle={(value) => toggleValue(setTuned, value as 'tuned' | 'not-tuned')}
              formatOption={(value) => (value === 'tuned' ? 'Tuned' : 'Not tuned')}
            />
          )}
          <CheckboxFilterGroup
            label="Optimized"
            options={['optimized', 'not-optimized']}
            selected={optimizedValues}
            onToggle={(value) => toggleValue(setOptimizedValues, value as 'optimized' | 'not-optimized')}
            formatOption={(value) => (value === 'optimized' ? 'Optimized' : 'Not optimized')}
          />
          {platformOptions.length > 0 && (
            <CheckboxFilterGroup
              label="Platform"
              options={platformOptions}
              selected={platforms}
              onToggle={(value) => toggleValue(setPlatforms, value)}
              formatOption={toDisplayLabel}
            />
          )}
        </aside>

        <section className={styles.results}>
          {loading && <p className={styles.status}>Loading leaderboard…</p>}
          {error && <p className={styles.status}>Error: {error.message}</p>}
          {!loading && !error && records.length === 0 && (
            <p className={styles.status}>No benchmark results have been published for this leaderboard yet.</p>
          )}
          {!loading && !error && records.length > 0 && (
            <>
              {leaderboard.id.startsWith('few-shot-') && filteredRecordsForChart.length > 0 && (
                <FewShotScalingChart
                  key={leaderboard.id}
                  records={filteredRecordsForChart}
                  metric={leaderboard.badgeKind === 'detection' ? 'map' : 'f1'}
                  selectedCropCount={cropTypes.length}
                  taxonomy={chartTaxonomy}
                />
              )}
              {!leaderboard.id.startsWith('few-shot-') && filteredRecordsForChart.length > 0 && (
                <ZeroShotOverviewChart
                  key={leaderboard.id}
                  records={filteredRecordsForChart}
                  isDetection={leaderboard.badgeKind === 'detection'}
                  isSegmentation={leaderboard.badgeKind === 'segmentation'}
                  selectedCropCount={cropTypes.length}
                  taxonomy={chartTaxonomy}
                />
              )}
              <div className={styles.compareLayout}>
              <div className={styles.selectorPanel}>
                <div className={styles.selectorHeader}>
                  <p className={styles.filterGroupLabel}>Select models to compare</p>
                  <div className={styles.selectorHeaderRight}>
                    <span className={styles.resultCount}>{selectedIds.length} selected</span>
                    {canSelectAll && (
                      <button
                        type="button"
                        className={styles.clearButton}
                        onClick={() => setSelectedIds(visibleModelOptions.map((option) => option.id))}
                      >
                        Select all
                      </button>
                    )}
                    {selectedIds.length > 0 && (
                      <button type="button" className={styles.clearButton} onClick={() => setSelectedIds([])}>
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <div className={styles.modelList}>
                  {visibleModelOptions.length === 0 ? (
                    <p className={styles.status}>No models match the current filters.</p>
                  ) : (
                    modelListPageRows.map((row) =>
                      row.kind === 'header' ? (
                        <p key={row.key} className={styles.modelSectionHeading}>
                          {row.task ? shortTaskLabel(row.task) : 'Other'}
                        </p>
                      ) : (
                        <label
                          key={row.key}
                          className={`${styles.modelRow} ${selectedIds.includes(row.option.id) ? styles.modelRowSelected : ''}`}
                        >
                          <input
                            type="checkbox"
                            className={styles.checkbox}
                            checked={selectedIds.includes(row.option.id)}
                            onChange={() => toggleModel(row.option.id)}
                          />
                          <span className={styles.modelRowName}>{row.option.model}</span>
                          <span className={styles.modelRowMeta}>
                            {row.option.datasetCount} dataset{row.option.datasetCount === 1 ? '' : 's'}
                          </span>
                        </label>
                      )
                    )
                  )}
                </div>
                {modelListTotalPages > 1 && (
                  <div className={styles.pagination}>
                    <button
                      type="button"
                      className={styles.paginationButton}
                      onClick={() => setModelListPage((page) => Math.max(0, page - 1))}
                      disabled={modelListPage === 0}
                    >
                      Previous
                    </button>
                    <span className={styles.paginationStatus}>
                      Page {modelListPage + 1} of {modelListTotalPages} · {visibleModelOptions.length} models
                    </span>
                    <button
                      type="button"
                      className={styles.paginationButton}
                      onClick={() => setModelListPage((page) => Math.min(modelListTotalPages - 1, page + 1))}
                      disabled={modelListPage >= modelListTotalPages - 1}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>

              <div className={styles.comparePanel}>
                {selectedIds.length < 2 ? (
                  <p className={styles.status}>Select at least 2 models on the left to compare their average ranking.</p>
                ) : !hasAnyComparison ? (
                  <p className={styles.status}>
                    The selected models have no {activeSortFields.map((f) => METRIC_LABELS[f.value]).join(', ')} results
                    on a shared dataset under the current filters.
                  </p>
                ) : (
                  <>
                    <div className={styles.compareHeader}>
                      <h2 className={styles.tableHeading}>Average ranking</h2>
                      <span className={styles.resultCount}>
                        {currentDatasetCount} shared dataset{currentDatasetCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <details className={styles.readingNote}>
                      <summary>How to read these numbers</summary>
                      <ul>
                        <li>
                          <strong>Rank and score.</strong> Each model is ranked against the other selected models on every
                          dataset they share, and the ranks are averaged. The mean score is shown next to it: a first place
                          at a low mean score is still a weak result.
                        </li>
                        {leaderboard.group === 'sampled' && (
                          <li>
                            <strong>Small samples.</strong> Sampled boards score each dataset on a stratified subset (10
                            images per class, seed 42, or 50 held-out images for segmentation). A two-class dataset is scored
                            on 20 images, where one image moves F1 by about five points. Cells scored on fewer than{' '}
                            {SMALL_SAMPLE_N} images carry an <em>n=</em> tag; treat differences of a few points there as noise.
                          </li>
                        )}
                        {leaderboard.badgeKind === 'classification' && (
                          <li>
                            <strong>Chance level.</strong> Random guessing scores a macro-F1 of about 1/number of classes.
                            Scores under 1.5x that are shown in grey italics and counted under <em>Near chance</em>.
                          </li>
                        )}
                        {leaderboard.badgeKind === 'classification' && (
                          <li>
                            <strong>Unanswered images.</strong> Vision-language models answer in text; an answer that
                            doesn't name a class counts as wrong. Older runs dropped those images instead, so cells where
                            10% or more were unanswered are tagged with the share skipped.
                          </li>
                        )}
                        {leaderboard.badgeKind === 'detection' && (
                          <li>
                            <strong>F1 vs mAP.</strong> Vision-language models return boxes without confidence scores, so
                            they have F1 at IoU 0.5 but no mAP. Compare them with detectors on F1; mAP compares detectors only.
                          </li>
                        )}
                        {leaderboard.badgeKind === 'segmentation' && (
                          <li>
                            <strong>Mean IoU.</strong> Each mask value is treated as a class. Mean IoU averages the classes
                            that appear in the ground truth or the predictions, background included.
                          </li>
                        )}
                      </ul>
                    </details>

                    <div className={styles.tableWrap}>
                      <div className={`${styles.leaderboardTable} ${styles.compareTable}`} role="table">
                        <div className={styles.tableRow} role="row" style={compareGridStyle}>
                          <span role="columnheader">#</span>
                          <span role="columnheader">Model</span>
                          <span role="columnheader" title={`Mean ${METRIC_LABELS[sortBy]} over the shared datasets`}>
                            Mean {METRIC_LABELS[sortBy]}
                          </span>
                          {showChance && (
                            <span
                              role="columnheader"
                              title="Shared datasets where this model's macro-F1 is below 1.5x random guessing (1/number of classes)"
                            >
                              Near chance
                            </span>
                          )}
                          {activeSortFields.map((field) => (
                            <span role="columnheader" key={field.value}>
                              <button
                                type="button"
                                className={`${styles.sortHeader} ${sortBy === field.value ? styles.sortHeaderActive : ''}`}
                                onClick={() => setSortBy(field.value)}
                              >
                                <span>{field.label}</span>
                                <span>{sortBy === field.value ? '▲' : '▾'}</span>
                              </button>
                            </span>
                          ))}
                        </div>
                        {comparisonRows.map((row, index) => {
                          const hasDetail = row[sortBy] != null;
                          return (
                            <div
                              key={row.id}
                              role="row"
                              style={compareGridStyle}
                              tabIndex={hasDetail ? 0 : -1}
                              className={`${styles.tableRow} ${hasDetail ? styles.clickableRow : ''}`}
                              onClick={hasDetail ? () => setDetailId(row.id) : undefined}
                              onKeyDown={
                                hasDetail
                                  ? (event) => {
                                      if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        setDetailId(row.id);
                                      }
                                    }
                                  : undefined
                              }
                            >
                              <span role="cell" className={styles.rankPosition}>
                                {index + 1}
                              </span>
                              <span role="cell">
                                <span className={styles.modelName}>
                                  {row.model}
                                  {showTaskHeaders && row.task ? ` · ${shortTaskLabel(row.task)}` : ''}
                                </span>
                              </span>
                              <span role="cell" className={styles.avgRankValue}>
                                {row.meanScore == null ? <span className={styles.metricEmpty}>—</span> : row.meanScore.toFixed(3)}
                              </span>
                              {showChance && (
                                <span role="cell" className={styles.avgRankValue}>
                                  {row.nearChanceCount} / {currentDatasetCount}
                                </span>
                              )}
                              {activeSortFields.map((field) => (
                                <span role="cell" className={styles.avgRankValue} key={field.value}>
                                  {row[field.value] == null ? (
                                    <span className={styles.metricEmpty}>—</span>
                                  ) : (
                                    formatAvgRank(row[field.value]!)
                                  )}
                                </span>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className={styles.matrixSection}>
                      <div className={styles.matrixHeader}>
                        <p className={styles.filterGroupLabel}>Per-dataset breakdown</p>
                        <div className={styles.breakdownMetricTabs} role="tablist" aria-label="Breakdown score">
                          {activeSortFields.map((field) => (
                            <button
                              key={field.value}
                              type="button"
                              role="tab"
                              aria-selected={breakdownMetric === field.value}
                              className={`${styles.breakdownMetricButton} ${breakdownMetric === field.value ? styles.breakdownMetricButtonActive : ''}`}
                              onClick={() => setBreakdownMetric(field.value)}
                            >
                              {METRIC_LABELS[field.value]}
                            </button>
                          ))}
                        </div>
                      </div>

                      {breakdownComparison.datasets.length === 0 ? (
                        <p className={styles.status}>
                          The selected models have no shared {METRIC_LABELS[breakdownMetric]} results to break down.
                        </p>
                      ) : (
                        <>
                          <div className={styles.tableWrap}>
                            <div className={styles.leaderboardTable} role="table">
                              <div className={styles.tableRow} role="row" style={matrixGridStyle}>
                                <span role="columnheader">Dataset</span>
                                {breakdownEntries.map((entry) => (
                                  <span role="columnheader" key={entry.id}>
                                    {entry.model}
                                    {showTaskHeaders && entry.task ? ` · ${shortTaskLabel(entry.task)}` : ''}
                                  </span>
                                ))}
                              </div>
                              {matrixPageDatasets.map((dataset, pageIndex) => {
                                const datasetIndex = matrixPageStart + pageIndex;
                                return (
                                  <div className={styles.tableRow} role="row" style={matrixGridStyle} key={dataset}>
                                    <span role="cell">{toDisplayLabel(dataset)}</span>
                                    {breakdownEntries.map((entry) => {
                                      const cell = entry.datasetRanks[datasetIndex];
                                      const nearChance = breakdownMetric === 'f1' && isNearChance(cell.score, cell.chance);
                                      const smallSample = cell.n != null && cell.n < SMALL_SAMPLE_N;
                                      const highSkip = cell.skipRate != null && cell.skipRate >= 0.1;
                                      const hints = [
                                        cell.n != null ? `${cell.n} images scored` : null,
                                        cell.chance != null ? `chance ≈ ${cell.chance.toFixed(3)}` : null,
                                        nearChance ? 'near chance' : null,
                                        highSkip ? `${Math.round(cell.skipRate! * 100)}% of images got no usable answer` : null,
                                      ].filter(Boolean);
                                      return (
                                        <span
                                          role="cell"
                                          key={entry.id}
                                          className={nearChance ? styles.matrixNearChance : undefined}
                                          title={hints.join(' · ') || undefined}
                                        >
                                          {cell.score.toFixed(3)} <span className={styles.matrixRank}>(#{cell.rank})</span>
                                          {(smallSample || highSkip) && (
                                            <span className={styles.matrixFlag}>
                                              {smallSample ? ` n=${cell.n}` : ''}
                                              {highSkip ? ` · ${Math.round(cell.skipRate! * 100)}% skipped` : ''}
                                            </span>
                                          )}
                                        </span>
                                      );
                                    })}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                          {matrixTotalPages > 1 && (
                            <div className={styles.pagination}>
                              <button
                                type="button"
                                className={styles.paginationButton}
                                onClick={() => setMatrixPage((page) => Math.max(0, page - 1))}
                                disabled={matrixPage === 0}
                              >
                                Previous
                              </button>
                              <span className={styles.paginationStatus}>
                                Datasets {matrixPageStart + 1}–
                                {Math.min(matrixPageStart + MATRIX_PAGE_SIZE, breakdownComparison.datasets.length)} of{' '}
                                {breakdownComparison.datasets.length}
                              </span>
                              <button
                                type="button"
                                className={styles.paginationButton}
                                onClick={() => setMatrixPage((page) => Math.min(matrixTotalPages - 1, page + 1))}
                                disabled={matrixPage >= matrixTotalPages - 1}
                              >
                                Next
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}

export default function GlobalLeaderboardPage() {
  const { data: records, loading, error } = useGlobalPerformance();
  const { data: datasetBenchmarks, loading: benchmarksLoading } = useAllBenchmarks();
  const location = useLocation();

  const typeParam = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('type');
  }, [location.search]);

  const isDatasetBenchmarks = typeParam === DATASET_BENCHMARKS_TYPE;

  const activeLeaderboard = useMemo(
    () => (isDatasetBenchmarks ? null : getLeaderboardById(typeParam)),
    [typeParam, isDatasetBenchmarks]
  );

  const summaries = useMemo(() => {
    const map = new Map<string, LeaderboardSummary>();
    for (const board of LEADERBOARD_DEFINITIONS) {
      map.set(board.id, summarizeLeaderboard(records, board));
    }
    return map;
  }, [records]);

  const activeBoards = useMemo(
    () => LEADERBOARD_DEFINITIONS.filter((board) => summaries.get(board.id)?.hasData),
    [summaries]
  );

  const scopedRecords = useMemo(
    () => (activeLeaderboard ? filterRecordsForLeaderboard(records, activeLeaderboard) : []),
    [records, activeLeaderboard]
  );

  const datasetBenchmarkCount = useMemo(() => Object.keys(datasetBenchmarks).length, [datasetBenchmarks]);

  const pageTitle = isDatasetBenchmarks
    ? 'Dataset Benchmarks'
    : activeLeaderboard
      ? `${activeLeaderboard.title} Benchmark`
      : 'Benchmarks';
  const pageDescription = isDatasetBenchmarks
    ? 'Compare structural quality, difficulty, diversity, and annotation reliability across AgML classification datasets.'
    : activeLeaderboard
      ? activeLeaderboard.description
      : 'Explore model leaderboards and dataset quality benchmarks across AgML datasets.';

  return (
    <Layout title={pageTitle} description={pageDescription}>
      <div className={styles.page}>
        {isDatasetBenchmarks ? (
          <DatasetBenchmarksView results={datasetBenchmarks} loading={benchmarksLoading} />
        ) : activeLeaderboard ? (
          <ScopedLeaderboardView
            leaderboard={activeLeaderboard}
            records={scopedRecords}
            activeBoards={activeBoards}
            loading={loading}
            error={error}
          />
        ) : (
          <LeaderboardHub
            summaries={summaries}
            datasetBenchmarkCount={datasetBenchmarkCount}
            loading={loading}
            error={error}
          />
        )}
      </div>
    </Layout>
  );
}
