import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { DatasetMetadataModal } from '../../components/DatasetMetadataModal';
import { MultiSelectDropdown } from '../../components/MultiSelectDropdown';
import { DatasetCard } from '../../components/DatasetCard';
import { ImageSearchPanel } from '../../components/ImageSearchPanel';
import imageSearchStyles from '../../components/ImageSearchPanel.module.css';
import cardStyles from '../../components/DatasetCard.module.css';
import styles from './index.module.css';
import {
  AG_FOCUS_LABELS,
  computeDatasetStats,
  datasetGroupKey,
  filterDatasets,
  isChildDataset,
  isGroundTruthDataset,
  isNonRgbDataset,
  useDatasets,
} from '../../lib/datasets';
import { toDisplayLabel } from '../../lib/labelOverrides';
import { useSemanticDatasetSearch } from '../../lib/semanticSearch';
import { useImageSimilaritySearch } from '../../lib/imageSearch';
import { buildCollectionApiSnippet, buildExplicitListSnippet, isExternalDataset, useTaxonomyData } from '../../lib/collectionCode';
import { buildTree, resolveDatasets, TREE_KINDS, type TaxonomyDatasetInput, type TreeKind, type TreeNode } from '../../lib/taxonomy';
import { DatasetsViewNav } from '../../components/DatasetsViewNav';
import { FilterSidebar } from '../../components/FilterSidebar';

type CollectionBucket = 'all' | 'rgb_labeled' | 'specialized' | 'ground_truth' | 'unlabeled';

const COLLECTION_BUCKETS: { id: CollectionBucket; label: string; banner?: string; bannerLink?: { to: string; text: string } }[] = [
  { id: 'all', label: 'All' },
  { id: 'rgb_labeled', label: 'RGB Vision (Labeled)' },
  {
    id: 'specialized',
    label: 'Spectral, Thermal & 3D',
    banner:
      'Non-RGB & specialized sensing datasets: multispectral, hyperspectral, thermal, RGB-D / depth, LiDAR / point clouds, SAR, and X-ray.',
  },
  {
    id: 'ground_truth',
    label: 'Ground Truth / Measurements',
    banner:
      'Tabular & numeric field/phenotypic measurement datasets paired with imagery (weight, yield, soil, water stress, root/canopy traits) rather than standard CV labels.',
  },
  {
    id: 'unlabeled',
    label: 'Unlabeled / SSL',
    banner:
      'Unlabeled agricultural imagery collections (including 56 Image Safari field crop sets) — useful for self-supervised pretraining, domain adaptation, or custom annotation.',
  },
];

function isDatasetUnlabeled(dataset: import('../../lib/datasets').Dataset): boolean {
  return String(dataset.machine_learning_task ?? '').toLowerCase().includes('unlabeled');
}

function matchesCollectionBucket(
  dataset: import('../../lib/datasets').Dataset,
  bucket: CollectionBucket
): boolean {
  if (bucket === 'all') return true;
  if (bucket === 'specialized') return isNonRgbDataset(dataset);
  if (bucket === 'ground_truth') return isGroundTruthDataset(dataset);
  if (bucket === 'unlabeled') return isDatasetUnlabeled(dataset);
  // rgb_labeled: labeled RGB CV datasets (hosting is a separate filter)
  return !isDatasetUnlabeled(dataset) && !isNonRgbDataset(dataset) && !isGroundTruthDataset(dataset);
}

type FilterKind = 'checkbox' | 'dropdown';

type FilterSection = 'primary' | 'more' | 'vlm';

type DatasetFilterConfig = {
  key: string;
  label: string;
  field: keyof import('../../lib/datasets').Dataset;
  kind: FilterKind;
  section: FilterSection;
  hint?: string;
  formatOption?: (value: string) => string;
  mode?: 'exact' | 'containsAny';
  // Leave VLM (image-text-to-text) datasets' values out of this filter's options.
  excludeVlm?: boolean;
};

const DATASET_FILTERS: DatasetFilterConfig[] = [
  {
    key: 'ml_task',
    label: 'CV Task',
    hint: 'Annotation / model task',
    field: 'machine_learning_task',
    kind: 'checkbox',
    section: 'primary',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'ag_focus',
    label: 'Agricultural Focus',
    hint: 'Domain problem (independent of CV task)',
    field: 'display_ag_focus',
    kind: 'dropdown',
    section: 'primary',
    mode: 'containsAny',
    formatOption: (value) => AG_FOCUS_LABELS[value] ?? toDisplayLabel(value),
    excludeVlm: true,
  },
  {
    key: 'hosting',
    label: 'Hosting',
    hint: 'Whether AgML hosts the data or only links to it',
    field: 'hosting',
    kind: 'checkbox',
    section: 'primary',
    formatOption: (value) => (value === 'external' ? 'Original source only' : 'Hosted by AgML'),
  },
  {
    key: 'crop_types',
    label: 'Crop / Species',
    field: 'crop_types',
    kind: 'dropdown',
    section: 'more',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'modality',
    label: 'Modality',
    field: 'display_modality',
    kind: 'dropdown',
    section: 'primary',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'platform',
    label: 'Platform',
    field: 'platform',
    kind: 'dropdown',
    section: 'primary',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'location',
    label: 'Location',
    field: 'display_location',
    kind: 'dropdown',
    section: 'more',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'environment',
    label: 'Environment',
    field: 'environment',
    kind: 'checkbox',
    section: 'more',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'real',
    label: 'Data Type',
    field: 'real_or_synthetic',
    kind: 'checkbox',
    section: 'more',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'augmented_counterpart',
    label: 'Augmented',
    field: 'augmented_counterpart',
    kind: 'checkbox',
    section: 'more',
    formatOption: (value) => (value === 'yes' ? 'Yes' : 'No'),
  },
  {
    key: 'qa_type',
    label: 'QA Type',
    field: 'qa_type',
    kind: 'dropdown',
    section: 'vlm',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
  {
    key: 'conversation_type',
    label: 'Conversation Type',
    field: 'conversation_type',
    kind: 'checkbox',
    section: 'vlm',
    mode: 'containsAny',
    formatOption: (value) => toDisplayLabel(value),
  },
];

type FilterKey = (typeof DATASET_FILTERS)[number]['key'];

function getFilterValues(
  datasets: import('../../lib/datasets').Dataset[],
  { field, excludeVlm }: DatasetFilterConfig
): string[] {
  const values = datasets.flatMap((dataset) => {
    if (excludeVlm && dataset.dataset_type === 'vlm') return [];
    const value = dataset[field];
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string');
    return [];
  });
  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

function CheckboxFilterGroup({
  label,
  hint,
  options,
  selected,
  onToggle,
  formatOption = (value: string) => value.replace(/_/g, ' '),
  counts,
}: {
  label: string;
  hint?: string;
  options: string[];
  selected: string[];
  onToggle: (value: string) => void;
  formatOption?: (value: string) => string;
  counts: Record<string, number>;
}) {
  return (
    <div className={styles.filterGroup}>
      <p className={styles.filterGroupLabel}>{label}</p>
      {hint && <p className={styles.filterGroupHint}>{hint}</p>}
      <div className={styles.filterGroupOptions}>
        {options.map((option) => (
          <label key={option} className={styles.checkboxRow}>
            <span className={styles.checkboxRowLeft}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={selected.includes(option)}
                onChange={() => onToggle(option)}
              />
              <span>{formatOption(option)}</span>
            </span>
            <span className={styles.checkboxCount}>{counts[option] ?? 0}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

// QA pairs range filter, in thousands. Stored in the URL as `qa_min` / `qa_max`; either is
// omitted while its handle sits at the end of the track.
const QA_MIN_PARAM = 'qa_min';
const QA_MAX_PARAM = 'qa_max';
// Left end of the slider: a log scale can't start at 0.
const QA_SLIDER_MIN = 1;

function parseThousands(value: string | null): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// The slider's handles move on a log scale so small datasets (a few k) and large ones (hundreds
// of k) are equally easy to pick out; values in between snap to 2 significant figures.
const LOG_SLIDER_STEPS = 1000;

function roundToTwoSignificant(n: number): number {
  return n > 0 ? Number(n.toPrecision(2)) : 0;
}

function RangeSliderFilter({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: [number, number];
  onChange: (next: [number, number]) => void;
}) {
  const toPosition = (n: number) =>
    max > min ? Math.round((LOG_SLIDER_STEPS * Math.log(Math.max(n, min) / min)) / Math.log(max / min)) : 0;
  const fromPosition = (position: number) => {
    if (position <= 0) return min;
    if (position >= LOG_SLIDER_STEPS) return max;
    return Math.min(max, Math.max(min, roundToTwoSignificant(min * (max / min) ** (position / LOG_SLIDER_STEPS))));
  };

  // Local while dragging; committed to the URL after a short pause, like the search box.
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value[0], value[1]]);
  useEffect(() => {
    if (draft[0] === value[0] && draft[1] === value[1]) return;
    const timeout = setTimeout(() => onChange(draft), 200);
    return () => clearTimeout(timeout);
  }, [draft[0], draft[1]]);

  const [low, high] = draft;
  const pct = (n: number) => (toPosition(n) / LOG_SLIDER_STEPS) * 100;

  return (
    <div className={styles.filterGroup}>
      <p className={styles.filterGroupLabel}>{label}</p>
      <div className={styles.rangeSlider}>
        <div className={styles.rangeTrack} />
        <div className={styles.rangeFill} style={{ left: `${pct(low)}%`, right: `${100 - pct(high)}%` }} />
        <input
          type="range"
          aria-label={`${label} minimum (thousands)`}
          min={0}
          max={LOG_SLIDER_STEPS}
          step={1}
          value={toPosition(low)}
          onChange={(event) => setDraft([Math.min(fromPosition(Number(event.target.value)), high), high])}
        />
        <input
          type="range"
          aria-label={`${label} maximum (thousands)`}
          min={0}
          max={LOG_SLIDER_STEPS}
          step={1}
          value={toPosition(high)}
          onChange={(event) => setDraft([low, Math.max(fromPosition(Number(event.target.value)), low)])}
        />
      </div>
      <div className={styles.rangeLabels}>
        <span>{low}k</span>
        <span>{high}k</span>
      </div>
    </div>
  );
}

export default function DatasetBrowserPage() {
  const location = useLocation();
  const history = useHistory();
  const { data, loading, error } = useDatasets();
  const selectedTriggerRef = useRef<HTMLButtonElement | null>(null);
  const selectedScrollYRef = useRef(0);

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const qParam = searchParams.get('q') ?? '';
  const [qLocal, setQLocal] = useState(qParam);
  const qDeferred = useDeferredValue(qLocal);

  useEffect(() => setQLocal(qParam), [qParam]);

  const selections = useMemo(() => {
    const next = {} as Record<FilterKey, string[]>;
    for (const filter of DATASET_FILTERS) {
      next[filter.key] = searchParams.getAll(filter.key);
    }
    return next;
  }, [searchParams]);

  const setSearchParams = useCallback(
    (updater: (params: URLSearchParams) => URLSearchParams, replace = true) => {
      const currentSearch = location.search.startsWith('?')
        ? location.search.slice(1)
        : location.search;
      const next = updater(new URLSearchParams(currentSearch));
      const search = next.toString();
      if (search === currentSearch) return;
      const nextLocation = { ...location, search: search ? `?${search}` : '' };
      if (replace) {
        history.replace(nextLocation);
      } else {
        history.push(nextLocation);
      }
    },
    [history, location]
  );

  useEffect(() => {
    const timeout = setTimeout(() => {
      setSearchParams((prev) => {
        if (qLocal) prev.set('q', qLocal);
        else prev.delete('q');
        return prev;
      });
    }, 250);
    return () => clearTimeout(timeout);
  }, [qLocal, setSearchParams]);

  const toggleMultiFilter = (key: string, value: string) => {
    setSearchParams((prev) => {
      const current = prev.getAll(key);
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      const nextParams = new URLSearchParams(prev);
      nextParams.delete(key);
      next.forEach((v) => nextParams.append(key, v));
      return nextParams;
    });
  };

  const qaMinParam = parseThousands(searchParams.get(QA_MIN_PARAM));
  const qaMaxParam = parseThousands(searchParams.get(QA_MAX_PARAM));
  const qaRangeActive = qaMinParam != null || qaMaxParam != null;

  const treeParam = searchParams.get('tree');
  const treeKind: TreeKind = TREE_KINDS.some((t) => t.kind === treeParam) ? (treeParam as TreeKind) : 'role';
  const taxNodeId = searchParams.get('node') ?? '';

  const setTreeKind = (next: TreeKind) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (next === 'role') p.delete('tree');
      else p.set('tree', next);
      p.delete('node');
      return p;
    });
  };

  const setTaxNodeId = (id: string) => {
    setSearchParams((prev) => {
      const p = new URLSearchParams(prev);
      if (id) p.set('node', id);
      else p.delete('node');
      return p;
    });
  };

  const activeFilterCount =
    DATASET_FILTERS.reduce((count, filter) => count + selections[filter.key].length, 0) +
    (qaRangeActive ? 1 : 0) +
    (taxNodeId ? 1 : 0);
  const hasActiveFilters = Boolean(qDeferred || activeFilterCount);

  const clearFilters = () => {
    setQLocal('');
    setSearchParams(() => new URLSearchParams(), false);
  };

  const safeData = Array.isArray(data) ? data : [];
  const { taxonomy, inatag } = useTaxonomyData();

  const taxonomyTree = useMemo(() => {
    if (!taxonomy || safeData.length === 0) return null;
    const inputs: TaxonomyDatasetInput[] = safeData
      .filter((d) => !isChildDataset(d))
      .map((d) => ({ name: d.name, crop_types: d.crop_types }));
    const resolved = resolveDatasets(inputs, taxonomy, inatag);
    return buildTree(treeKind, resolved.resolved, taxonomy, { includeINatAg: false });
  }, [taxonomy, inatag, safeData, treeKind]);

  const selectedTaxNode: TreeNode | null = useMemo(() => {
    if (!taxonomyTree || !taxNodeId) return null;
    return taxonomyTree.byId.get(taxNodeId) ?? null;
  }, [taxonomyTree, taxNodeId]);

  const stats = useMemo(() => computeDatasetStats(safeData), [safeData]);
  const filterOptions = useMemo(
    () =>
      Object.fromEntries(DATASET_FILTERS.map((filter) => [filter.key, getFilterValues(safeData, filter)])) as Record<FilterKey, string[]>,
    [safeData]
  );
  const filterCounts = useMemo(
    () =>
      Object.fromEntries(
        DATASET_FILTERS.map((filter) => [
          filter.key,
          Object.fromEntries(
            filterOptions[filter.key].map((value) => [
              value,
              new Set(
                safeData
                  .filter((dataset) => {
                    const fieldValue = dataset[filter.field] as string | string[] | null | undefined;
                    return Array.isArray(fieldValue) ? fieldValue.includes(value) : fieldValue === value;
                  })
                  .map(datasetGroupKey)
              ).size,
            ])
          ),
        ])
      ) as Record<FilterKey, Record<string, number>>,
    [safeData, filterOptions]
  );

  const fieldFilterConfigs = useMemo(
    () =>
      DATASET_FILTERS.map((filter) => ({
        field: filter.field,
        values: selections[filter.key],
        mode: filter.mode,
      })),
    [selections]
  );

  const { status: semanticStatus, activate: activateSemanticSearch, search: semanticSearch } =
    useSemanticDatasetSearch(safeData);

  // Field filters alone, over the full corpus — computed once and shared by both
  // `substringFiltered` (below) and the semantic re-ranking path, instead of each running its own
  // full-corpus field-filter pass.
  const qaSliderMax = useMemo(
    () => Math.ceil(Math.max(0, ...safeData.map((dataset) => dataset.num_qa_pairs ?? 0)) / 1000),
    [safeData]
  );
  const qaRange: [number, number] = [qaMinParam ?? QA_SLIDER_MIN, qaMaxParam ?? qaSliderMax];
  const setQaRange = ([low, high]: [number, number]) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (low > QA_SLIDER_MIN) next.set(QA_MIN_PARAM, String(low));
      else next.delete(QA_MIN_PARAM);
      if (high < qaSliderMax) next.set(QA_MAX_PARAM, String(high));
      else next.delete(QA_MAX_PARAM);
      return next;
    });
  };

  const collectionParam = searchParams.get('collection');
  // The old "Externally Hosted" collection is now the Hosting filter.
  useEffect(() => {
    if (collectionParam !== 'external') return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('collection');
      if (!next.getAll('hosting').includes('external')) next.append('hosting', 'external');
      return next;
    });
  }, [collectionParam, setSearchParams]);
  const activeCollection: CollectionBucket =
    collectionParam === 'labeled' || collectionParam === 'rgb_labeled'
      ? 'rgb_labeled'
      : collectionParam === 'specialized' ||
          collectionParam === 'ground_truth' ||
          collectionParam === 'unlabeled'
        ? collectionParam
        : 'all';
  const setActiveCollection = (bucket: CollectionBucket) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (bucket === 'all') next.delete('collection');
      else next.set('collection', bucket);
      return next;
    });
  };

  const collectionCounts = useMemo(() => {
    const buckets: CollectionBucket[] = ['all', 'rgb_labeled', 'specialized', 'ground_truth', 'unlabeled'];
    const counts = {} as Record<CollectionBucket, number>;
    const topLevel = filterDatasets(safeData, { includeChildren: false });
    for (const bucket of buckets) {
      counts[bucket] = new Set(
        topLevel.filter((d) => matchesCollectionBucket(d, bucket)).map(datasetGroupKey)
      ).size;
    }
    return counts;
  }, [safeData]);

  const preTaxonomyFiltered = useMemo(() => {
    const out = filterDatasets(safeData, { fieldFilters: fieldFilterConfigs, includeChildren: false })
      .filter((dataset) => matchesCollectionBucket(dataset, activeCollection));
    if (!qaRangeActive) return out;
    // Datasets without a QA pair count (i.e. vision datasets) drop out once the range is narrowed.
    const low = (qaMinParam ?? 0) * 1000;
    const high = qaMaxParam != null ? qaMaxParam * 1000 : Infinity;
    return out.filter((dataset) => dataset.num_qa_pairs != null && dataset.num_qa_pairs >= low && dataset.num_qa_pairs <= high);
  }, [safeData, fieldFilterConfigs, activeCollection, qaRangeActive, qaMinParam, qaMaxParam]);

  const preTaxonomyWithQuery = useMemo(
    () => filterDatasets(preTaxonomyFiltered, { q: qDeferred || undefined }),
    [preTaxonomyFiltered, qDeferred]
  );

  // Flatten top 2 levels of the active taxonomy tree with live counts matching active collection/filters/query.
  const taxonomyOptions = useMemo(() => {
    if (!taxonomyTree) return [];
    const allowed = new Set(preTaxonomyWithQuery.map((d) => d.name));
    const countNode = (node: TreeNode) => {
      let n = 0;
      for (const name of node.datasets) {
        if (allowed.has(name)) n += 1;
      }
      return n;
    };
    const items: { id: string; label: string; count: number; depth: number }[] = [];
    for (const child of taxonomyTree.root.children) {
      const cCount = countNode(child);
      if (cCount > 0 || child.id === taxNodeId) {
        items.push({ id: child.id, label: child.label, count: cCount, depth: 0 });
      }
      for (const grand of child.children) {
        const gCount = countNode(grand);
        if (gCount > 0 || grand.id === taxNodeId) {
          items.push({ id: grand.id, label: grand.label, count: gCount, depth: 1 });
        }
      }
    }
    return items;
  }, [taxonomyTree, preTaxonomyWithQuery, taxNodeId]);

  const fieldFilteredOnly = useMemo(() => {
    if (!selectedTaxNode) return preTaxonomyFiltered;
    return preTaxonomyFiltered.filter((dataset) => selectedTaxNode.datasets.has(dataset.name));
  }, [preTaxonomyFiltered, selectedTaxNode]);

  // Instant baseline — exact substring-match behavior. Always computed so results never blank
  // out while the semantic engine (model + index, ~46MB on first activation) is loading, or if
  // it errors.
  const substringFiltered = useMemo(
    () => filterDatasets(fieldFilteredOnly, { q: qDeferred || undefined }),
    [fieldFilteredOnly, qDeferred]
  );

  const [semanticOrder, setSemanticOrder] = useState<{ query: string; names: string[] } | null>(null);

  useEffect(() => {
    const query = qDeferred.trim();
    if (!query || semanticStatus !== 'ready') return;
    let cancelled = false;
    semanticSearch(query).then((names) => {
      if (!cancelled && names) setSemanticOrder({ query, names });
    });
    return () => {
      cancelled = true;
    };
  }, [qDeferred, semanticStatus, semanticSearch]);

  // `semanticRankApplied` is true only if at least one semantically-ranked result actually
  // survived the active field filters into `ordered` — otherwise (e.g. field filters exclude
  // every dataset the semantic engine ranked highly) `ordered` falls through entirely to
  // `substringFiltered`'s plain substring-match order, and the "Ranked by relevance" badge
  // (below) must not claim credit for an ordering it didn't produce.
  const [imagePanelOpen, setImagePanelOpen] = useState(false);
  const imageSearch = useImageSimilaritySearch();

  const imageMatchByDataset = useMemo(() => {
    if (!imageSearch.matches) return null;
    return new Map(imageSearch.matches.map((m) => [m.dataset, m]));
  }, [imageSearch.matches]);

  const { filtered, semanticRankApplied } = useMemo(() => {
    if (imageSearch.matches && imageMatchByDataset) {
      const byName = new Map(substringFiltered.map((d) => [d.name, d]));
      const ordered: typeof substringFiltered = [];
      for (const match of imageSearch.matches) {
        const ds = byName.get(match.dataset);
        if (ds) ordered.push(ds);
      }
      return { filtered: ordered, semanticRankApplied: false };
    }

    const query = qDeferred.trim();
    if (!query || semanticOrder?.query !== query) {
      return { filtered: substringFiltered, semanticRankApplied: false };
    }

    // Re-rank by semantic order, but still respect the active structured field filters (already
    // computed above, without `q`, as `fieldFilteredOnly`).
    const byName = new Map(fieldFilteredOnly.map((d) => [d.name, d]));
    const seen = new Set<string>();
    const ordered: typeof substringFiltered = [];
    for (const name of semanticOrder.names) {
      const dataset = byName.get(name);
      if (dataset && !seen.has(name)) {
        ordered.push(dataset);
        seen.add(name);
      }
    }
    const semanticRankApplied = ordered.length > 0;
    for (const dataset of substringFiltered) {
      if (!seen.has(dataset.name)) {
        ordered.push(dataset); // safety net: never regress vs. today's substring results
        seen.add(dataset.name);
      }
    }
    return { filtered: ordered, semanticRankApplied };
  }, [qDeferred, semanticOrder, substringFiltered, fieldFilteredOnly, imageSearch.matches, imageMatchByDataset]);

  const INITIAL_SHOW = 60;
  const [showCount, setShowCount] = useState(INITIAL_SHOW);
  const [selectedDatasetName, setSelectedDatasetName] = useState<string | null>(null);

  // Supports deep links like /datasets?dataset=<name> (e.g. from the leaderboard's
  // "view dataset" link) by opening that dataset's modal once its data has loaded.
  const datasetParam = searchParams.get('dataset');
  useEffect(() => {
    if (datasetParam) setSelectedDatasetName(datasetParam);
  }, [datasetParam]);

  const displayed = useMemo(() => filtered.slice(0, showCount), [filtered, showCount]);
  const hasMore = filtered.length > showCount;
  const distinctDatasetCount = useMemo(
    () => new Set(filtered.map(datasetGroupKey)).size,
    [filtered]
  );
  const selectedDataset = useMemo(
    () => safeData.find((dataset) => dataset.name === selectedDatasetName) ?? null,
    [safeData, selectedDatasetName]
  );

  const openDataset = useCallback((datasetName: string, trigger: HTMLButtonElement) => {
    selectedTriggerRef.current = trigger;
    selectedScrollYRef.current = window.scrollY;
    setSelectedDatasetName(datasetName);
  }, []);

  const closeDataset = useCallback(() => {
    setSelectedDatasetName(null);
    window.requestAnimationFrame(() => {
      selectedTriggerRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: selectedScrollYRef.current, left: window.scrollX, behavior: 'auto' });
    });
  }, []);

  useEffect(() => {
    setShowCount(INITIAL_SHOW);
  }, [qDeferred, activeFilterCount]);

  const primaryFilters = useMemo(() => DATASET_FILTERS.filter((f) => f.section === 'primary'), []);
  const moreFilters = useMemo(() => DATASET_FILTERS.filter((f) => f.section === 'more'), []);
  const vlmFilters = useMemo(() => DATASET_FILTERS.filter((f) => f.section === 'vlm'), []);

  const moreActiveCount = moreFilters.reduce((n, f) => n + selections[f.key].length, 0);
  const showVlmFilters =
    selections.ml_task.includes('image_text_to_text') ||
    vlmFilters.some((f) => selections[f.key].length > 0) ||
    qaRangeActive;

  const [codePanelOpen, setCodePanelOpen] = useState(false);
  const [codeTab, setCodeTab] = useState<'api' | 'explicit'>('api');
  const [copiedCode, setCopiedCode] = useState(false);

  const loadableFiltered = useMemo(
    () => filtered.filter((dataset) => !isExternalDataset(dataset)),
    [filtered]
  );
  const externalFilteredCount = filtered.length - loadableFiltered.length;

  const activeCollectionCode = useMemo(() => {
    if (codeTab === 'explicit') return buildExplicitListSnippet(filtered);
    return buildCollectionApiSnippet({
      node: selectedTaxNode,
      labels: selectedTaxNode ? Array.from(selectedTaxNode.labels).sort() : [],
      crops: selections.crop_types,
      mlTask: selections.ml_task,
      agFocus: selections.ag_focus,
      modality: selections.modality,
      platform: selections.platform,
      country: selections.location,
      environment: selections.environment,
      includeUnlabeled: activeCollection === 'unlabeled',
    });
  }, [codeTab, filtered, selectedTaxNode, selections, activeCollection]);

  const handleCopyCollectionCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(activeCollectionCode).then(() => {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 1800);
      });
    }
  };

  const activeChips = useMemo(() => {
    const chips: { id: string; group: string; label: string; onRemove: () => void }[] = [];
    if (qDeferred.trim()) {
      chips.push({
        id: 'q',
        group: 'Search',
        label: qDeferred.trim(),
        onRemove: () => setQLocal(''),
      });
    }
    if (selectedTaxNode) {
      chips.push({
        id: `tax:${selectedTaxNode.id}`,
        group: selectedTaxNode.level,
        label: selectedTaxNode.label,
        onRemove: () => setTaxNodeId(''),
      });
    }
    for (const filter of DATASET_FILTERS) {
      for (const value of selections[filter.key]) {
        chips.push({
          id: `${filter.key}:${value}`,
          group: filter.label,
          label: filter.formatOption ? filter.formatOption(value) : value,
          onRemove: () => toggleMultiFilter(filter.key, value),
        });
      }
    }
    if (qaRangeActive) {
      chips.push({
        id: 'qa_range',
        group: 'QA Pairs',
        label: `${qaRange[0]}k–${qaRange[1]}k`,
        onRemove: () => setQaRange([QA_SLIDER_MIN, qaSliderMax]),
      });
    }
    return chips;
  }, [qDeferred, selectedTaxNode, selections, qaRangeActive, qaRange, qaSliderMax]);

  const renderFilterControl = (filter: DatasetFilterConfig) =>
    filter.kind === 'checkbox' ? (
      <CheckboxFilterGroup
        key={filter.key}
        label={filter.label}
        hint={filter.hint}
        options={filterOptions[filter.key]}
        selected={selections[filter.key]}
        onToggle={(value) => toggleMultiFilter(filter.key, value)}
        formatOption={filter.formatOption}
        counts={filterCounts[filter.key]}
      />
    ) : (
      <div key={filter.key} className={styles.filterGroup}>
        <MultiSelectDropdown
          label={filter.label}
          options={filterOptions[filter.key]}
          selected={selections[filter.key]}
          onToggle={(value) => toggleMultiFilter(filter.key, value)}
          formatOption={filter.formatOption}
          counts={filterCounts[filter.key]}
        />
        {filter.hint && <p className={styles.filterGroupHintBelow}>{filter.hint}</p>}
      </div>
    );

  return (
    <Layout title="Dataset Search" description="Browse AgML datasets by task, platform, and modality.">
      <div className={styles.page}>
        <DatasetsViewNav active="search" />
        <DatasetMetadataModal
          key={selectedDataset?.name}
          dataset={selectedDataset}
          open={selectedDataset != null}
          onClose={closeDataset}
          onSelectDataset={setSelectedDatasetName}
        />

        <div className={styles.toolbar}>
          <input
            id="dataset-search"
            type="search"
            placeholder="search datasets, tasks, crops..."
            value={qLocal}
            onChange={(event) => setQLocal(event.target.value)}
            onFocus={activateSemanticSearch}
            className={styles.searchInput}
          />
          <button
            type="button"
            className={styles.clearButton}
            onClick={() => {
              setImagePanelOpen((open) => {
                const next = !open;
                if (next) imageSearch.preload();
                return next;
              });
            }}
            aria-expanded={imagePanelOpen || imageSearch.previewUrl != null}
          >
            {imageSearch.matches ? 'Image search active' : 'Search by image'}
          </button>
          <div className={styles.toolbarRight}>
            {semanticStatus === 'loading' && (
              <span className={styles.semanticBadge} aria-live="polite">
                Enabling smart search…
              </span>
            )}
            {semanticStatus === 'ready' && qDeferred.trim() && semanticOrder?.query === qDeferred.trim() && semanticRankApplied && (
              <span className={styles.semanticBadge}>Ranked by relevance</span>
            )}
            <span className={styles.resultCount}>{distinctDatasetCount.toLocaleString()} datasets</span>
            <span className={styles.resultCount}>
              {stats.imageCount.toLocaleString()} images · {stats.taskTypeCount} task types
            </span>
            {hasActiveFilters && (
              <button type="button" className={styles.clearButton} onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
        </div>

        {(imagePanelOpen || imageSearch.previewUrl != null) && (
          <ImageSearchPanel
            status={imageSearch.status}
            modelReady={imageSearch.modelReady}
            error={imageSearch.error}
            previewUrl={imageSearch.previewUrl}
            fileName={imageSearch.fileName}
            matchCount={imageSearch.matches ? filtered.length : null}
            indexedCount={imageSearch.indexedCount}
            onSelectFile={imageSearch.searchByFile}
            onClear={imageSearch.clear}
            onClose={() => {
              imageSearch.clear();
              setImagePanelOpen(false);
            }}
          />
        )}

        <div className={styles.body}>
          <FilterSidebar className={styles.sidebar}>
            {taxonomyTree && (
              <div className={styles.taxonomyGroupBox}>
                <p className={styles.filterGroupLabel}>Group by Taxonomy</p>
                <div className={styles.taxKindRow} role="tablist" aria-label="Taxonomy grouping">
                  {TREE_KINDS.map((t) => (
                    <button
                      key={t.kind}
                      type="button"
                      role="tab"
                      aria-selected={treeKind === t.kind}
                      className={`${styles.taxKindButton} ${treeKind === t.kind ? styles.taxKindButtonActive : ''}`}
                      onClick={() => setTreeKind(t.kind)}
                    >
                      {t.kind === 'role' ? 'Role' : t.kind === 'group' ? 'Crop Group' : 'Botanical'}
                    </button>
                  ))}
                </div>
                <select
                  className={styles.taxSelect}
                  aria-label="Select taxonomy group or family"
                  value={taxNodeId}
                  onChange={(e) => setTaxNodeId(e.target.value)}
                >
                  <option value="">All ({preTaxonomyWithQuery.length})</option>
                  {taxonomyOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.depth === 1 ? `  └ ${opt.label}` : opt.label} ({opt.count})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {primaryFilters.map(renderFilterControl)}

            {showVlmFilters && (
              <div className={styles.vlmSection}>
                <p className={styles.sidebarSectionHeading}>VLM Filters</p>
                {vlmFilters.map((filter) => (
                  <Fragment key={filter.key}>
                    {filter.key === 'conversation_type' && qaSliderMax > QA_SLIDER_MIN && (
                      <RangeSliderFilter label="QA Pairs" min={QA_SLIDER_MIN} max={qaSliderMax} value={qaRange} onChange={setQaRange} />
                    )}
                    {renderFilterControl(filter)}
                  </Fragment>
                ))}
              </div>
            )}

            <details className={styles.moreFilters} open={moreActiveCount > 0 || undefined}>
              <summary className={styles.moreFiltersSummary}>
                <span>More filters</span>
                {moreActiveCount > 0 && <span className={styles.moreFiltersBadge}>{moreActiveCount}</span>}
              </summary>
              <div className={styles.moreFiltersBody}>
                {moreFilters.map(renderFilterControl)}
              </div>
            </details>
          </FilterSidebar>

          <section className={styles.results}>
            <div className={styles.collectionHeaderRow}>
              <div className={styles.collectionBar} role="tablist" aria-label="Dataset collection">
                {COLLECTION_BUCKETS.map((bucket) => (
                  <button
                    key={bucket.id}
                    type="button"
                    role="tab"
                    aria-selected={activeCollection === bucket.id}
                    className={`${styles.collectionTab} ${activeCollection === bucket.id ? styles.collectionTabActive : ''}`}
                    onClick={() => setActiveCollection(bucket.id)}
                  >
                    <span>{bucket.label}</span>
                    <span className={styles.collectionCount}>{collectionCounts[bucket.id].toLocaleString()}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={styles.loadCodeButton}
                aria-expanded={codePanelOpen}
                onClick={() => setCodePanelOpen((open) => !open)}
              >
                {codePanelOpen ? 'Hide load code ▴' : `Load in Python (${filtered.length}) ▾`}
              </button>
            </div>
            {codePanelOpen && (
              <section className={styles.codePanel} aria-label="Load matching datasets in Python">
                <div className={styles.codePanelHeader}>
                  <div className={styles.codeTabs} role="tablist" aria-label="Loader snippet format">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={codeTab === 'api'}
                      className={`${styles.codeTab} ${codeTab === 'api' ? styles.codeTabActive : ''}`}
                      onClick={() => setCodeTab('api')}
                    >
                      AgML Collection API
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={codeTab === 'explicit'}
                      className={`${styles.codeTab} ${codeTab === 'explicit' ? styles.codeTabActive : ''}`}
                      onClick={() => setCodeTab('explicit')}
                    >
                      Explicit Dataset List ({filtered.length})
                    </button>
                  </div>
                  <button type="button" className={styles.copyCodeButton} onClick={handleCopyCollectionCode}>
                    {copiedCode ? 'Copied!' : 'Copy snippet'}
                  </button>
                </div>
                <p className={styles.codeMeta}>
                  {loadableFiltered.length.toLocaleString()} loadable via AgML / Hugging Face
                  {externalFilteredCount > 0
                    ? ` · ${externalFilteredCount.toLocaleString()} not hosted by AgML (download from the original source)`
                    : ''}
                </p>
                <pre className={styles.codeBlock}>
                  <code>{activeCollectionCode}</code>
                </pre>
              </section>
            )}
            {(() => {
              const activeBucketObj = COLLECTION_BUCKETS.find((b) => b.id === activeCollection);
              if (!activeBucketObj?.banner) return null;
              return (
                <p className={styles.collectionBanner}>
                  {activeBucketObj.banner}
                  {activeBucketObj.bannerLink && (
                    <>
                      {' '}
                      <Link to={activeBucketObj.bannerLink.to}>{activeBucketObj.bannerLink.text}</Link>
                    </>
                  )}
                </p>
              );
            })()}
            {activeChips.length > 0 && (
              <div className={styles.activeChipsBar} aria-label="Active filters">
                {activeChips.map((chip) => (
                  <span key={chip.id} className={styles.activeChip}>
                    <span className={styles.activeChipGroup}>{chip.group}:</span> {chip.label}
                    <button
                      type="button"
                      className={styles.activeChipRemove}
                      aria-label={`Remove ${chip.group} filter ${chip.label}`}
                      onClick={chip.onRemove}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button type="button" className={styles.activeChipsClear} onClick={clearFilters}>
                  Clear all
                </button>
              </div>
            )}
            {loading && <p className={styles.status}>Loading datasets…</p>}
            {error && <p className={styles.status}>Error: {error.message}</p>}
            {!loading && !error && (
              <>
                {filtered.length === 0 ? (
                  <p className={styles.status}>No datasets match the current filters.</p>
                ) : (
                  <div className={cardStyles.cardGrid}>
                    {displayed.map((dataset) => {
                      const match = imageMatchByDataset?.get(dataset.name);
                      if (!match) {
                        return (
                          <DatasetCard
                            key={dataset.name}
                            dataset={dataset}
                            onOpen={(trigger) => openDataset(dataset.name, trigger)}
                          />
                        );
                      }
                      const pct = Math.max(0, Math.round(match.score * 100));
                      return (
                        <div key={dataset.name} className={imageSearchStyles.cardWithMatch}>
                          <div className={imageSearchStyles.matchBadgeRow}>
                            <span>{pct}% visual match</span>
                            {match.matchedLabel && (
                              <span className={imageSearchStyles.matchLabel} title={match.matchedLabel}>
                                {match.matchedLabel}
                              </span>
                            )}
                          </div>
                          <DatasetCard
                            dataset={dataset}
                            onOpen={(trigger) => openDataset(dataset.name, trigger)}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {hasMore && (
                  <div className={styles.loadMore}>
                    <button
                      type="button"
                      className={styles.loadMoreButton}
                      onClick={() => setShowCount((count) => count + INITIAL_SHOW)}
                    >
                      Load more results
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </Layout>
  );
}