import { Fragment, useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from '@docusaurus/Link';
import type { BenchmarkData, BenchmarkResults } from '../lib/benchmarks';
import { computeScores } from '../lib/scoring';
import type { AxisScores } from '../lib/scoring';
import { useDatasets } from '../lib/datasets';
import { toDisplayLabel } from '../lib/labelOverrides';
import { MultiSelectDropdown } from './MultiSelectDropdown';
import { ScoringMethodologyModal } from './ScoringMethodologyModal';
import pageStyles from '../pages/leaderboard/index.module.css';
import styles from './DatasetBenchmarksView.module.css';

type SortKey = 'name' | 'overall' | 'structural' | 'difficulty' | 'diversity' | 'annotation' | 'images' | 'noise';

interface BenchmarkRow {
  name: string;
  displayName: string;
  benchmark: BenchmarkData;
  scores: AxisScores;
  crops: string[];
  agTasks: string[];
  totalImages: number | null;
  numClasses: number | null;
  noiseRate: number | null;
  dupRate: number | null;
  allPhases: boolean;
}

const PAGE_SIZE = 25;

function formatScore(value: number | null): string {
  return value == null ? '—' : value.toFixed(1);
}

function formatPct(value: number | null, digits = 1): string {
  return value == null ? '—' : `${(value * 100).toFixed(digits)}%`;
}

function buildRows(
  results: BenchmarkResults,
  datasetMeta: Map<string, { crops: string[]; agTasks: string[] }>
): BenchmarkRow[] {
  return Object.entries(results).map(([name, benchmark]) => {
    const scores = computeScores(benchmark);
    const meta = datasetMeta.get(name) ?? { crops: [], agTasks: [] };
    const m = benchmark.metrics;
    const totalImages = m.exact_duplicate?.total_images ?? m.resolution_consistency?.total_images ?? null;
    const numClasses = m.class_imbalance?.counts ? Object.keys(m.class_imbalance.counts).length : null;
    const noiseRate =
      m.label_noise && !m.label_noise.skipped ? m.label_noise.estimated_noise_rate : null;
    const dupRate =
      m.exact_duplicate && m.near_duplicate
        ? m.exact_duplicate.exact_duplicate_rate + m.near_duplicate.near_duplicate_rate
        : m.exact_duplicate?.exact_duplicate_rate ?? null;
    const phases = benchmark.phases_completed ?? [];
    const allPhases = phases.includes(1) && phases.includes(2) && phases.includes(3);

    return {
      name,
      displayName: toDisplayLabel(name),
      benchmark,
      scores,
      crops: meta.crops,
      agTasks: meta.agTasks,
      totalImages,
      numClasses,
      noiseRate,
      dupRate,
      allPhases,
    };
  });
}

export function DatasetBenchmarksView({
  results,
  loading,
}: {
  results: BenchmarkResults;
  loading: boolean;
}) {
  const { data: datasets } = useDatasets();
  const [search, setSearch] = useState('');
  const searchDeferred = useDeferredValue(search);
  const [crops, setCrops] = useState<string[]>([]);
  const [agTasks, setAgTasks] = useState<string[]>([]);
  const [phaseFilter, setPhaseFilter] = useState<string[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>('overall');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  const datasetMeta = useMemo(() => {
    const map = new Map<string, { crops: string[]; agTasks: string[] }>();
    for (const ds of datasets) {
      const dsCrops = Array.isArray(ds.crop_types) ? ds.crop_types.map((c) => c.toLowerCase()) : [];
      const dsAg = ds.agricultural_task && ds.dataset_type !== 'vlm'
        ? [ds.agricultural_task].flat().filter(Boolean)
        : [];
      map.set(ds.name, { crops: dsCrops, agTasks: dsAg });
    }
    return map;
  }, [datasets]);

  const allRows = useMemo(() => buildRows(results, datasetMeta), [results, datasetMeta]);

  const { cropOptions, agTaskOptions } = useMemo(() => {
    const cropSet = new Set<string>();
    const agSet = new Set<string>();
    for (const row of allRows) {
      row.crops.forEach((c) => cropSet.add(c));
      row.agTasks.forEach((t) => agSet.add(t));
    }
    return {
      cropOptions: Array.from(cropSet).sort((a, b) => a.localeCompare(b)),
      agTaskOptions: Array.from(agSet).sort((a, b) => a.localeCompare(b)),
    };
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = searchDeferred.trim().toLowerCase();
    return allRows.filter((row) => {
      if (crops.length && !row.crops.some((c) => crops.includes(c))) return false;
      if (agTasks.length && !row.agTasks.some((t) => agTasks.includes(t))) return false;
      if (phaseFilter.length) {
        const key = row.allPhases ? 'complete' : 'partial';
        if (!phaseFilter.includes(key)) return false;
      }
      if (q) {
        const hay = `${row.name} ${row.displayName} ${row.crops.join(' ')} ${row.agTasks.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, crops, agTasks, phaseFilter, searchDeferred]);

  const isRankingByScore =
    sortKey === 'overall' ||
    sortKey === 'structural' ||
    sortKey === 'difficulty' ||
    sortKey === 'diversity' ||
    sortKey === 'annotation' ||
    sortKey === 'noise';

  const hasAllAxisScores = (row: BenchmarkRow) =>
    row.scores.structural != null &&
    row.scores.difficulty != null &&
    row.scores.diversity != null &&
    row.scores.annotation != null;

  const { sortedRows, excludedIncompleteCount } = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const getNum = (row: BenchmarkRow): number | null => {
      switch (sortKey) {
        case 'overall':
          return row.scores.overall;
        case 'structural':
          return row.scores.structural;
        case 'difficulty':
          return row.scores.difficulty;
        case 'diversity':
          return row.scores.diversity;
        case 'annotation':
          return row.scores.annotation;
        case 'images':
          return row.totalImages;
        case 'noise':
          return row.noiseRate;
        default:
          return null;
      }
    };

    const eligible = isRankingByScore
      ? filteredRows.filter((row) => hasAllAxisScores(row) && getNum(row) != null)
      : filteredRows;
    const excludedCount = filteredRows.length - eligible.length;

    const sorted = [...eligible].sort((a, b) => {
      if (sortKey === 'name') {
        return a.displayName.localeCompare(b.displayName) * dir;
      }
      const va = getNum(a);
      const vb = getNum(b);
      if (va == null && vb == null) return a.displayName.localeCompare(b.displayName);
      if (va == null) return 1;
      if (vb == null) return -1;
      if (va === vb) return a.displayName.localeCompare(b.displayName);
      return (va - vb) * dir;
    });
    return { sortedRows: sorted, excludedIncompleteCount: excludedCount };
  }, [filteredRows, sortKey, sortDir, isRankingByScore]);

  useEffect(() => {
    setPage(0);
  }, [filteredRows, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const pageStart = page * PAGE_SIZE;
  const pageRows = sortedRows.slice(pageStart, pageStart + PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'noise' ? 'asc' : 'desc');
    }
  };

  const toggleValue = (setter: (fn: (cur: string[]) => string[]) => void, value: string) => {
    setter((cur) => (cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]));
  };

  const toggleExpanded = (name: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const hasActiveFilters = crops.length > 0 || agTasks.length > 0 || phaseFilter.length > 0 || search.trim().length > 0;
  const clearFilters = () => {
    setCrops([]);
    setAgTasks([]);
    setPhaseFilter([]);
    setSearch('');
  };

  const sortArrow = (key: SortKey) => {
    if (sortKey !== key) return '▾';
    return sortDir === 'asc' ? '▲' : '▼';
  };

  return (
    <>
      <ScoringMethodologyModal
        open={methodologyOpen}
        taskType="Image Classification"
        onClose={() => setMethodologyOpen(false)}
      />

      <div className={pageStyles.boardHeaderBar}>
        <div className={pageStyles.boardHeaderLeft}>
          <Link to="/benchmarks?tab=datasets" className={pageStyles.backLink}>
            ← All benchmarks
          </Link>
          <span className={pageStyles.boardHeaderDivider} aria-hidden="true">/</span>
          <h1 className={pageStyles.boardHeaderTitle}>Image Classification Dataset Benchmarks</h1>
          <span className={`${pageStyles.taskBadge} ${pageStyles.badgeClassification}`}>Image Classification</span>
          <span className={pageStyles.scopePill}>Dataset quality</span>
        </div>
        <button
          type="button"
          className={pageStyles.clearButton}
          onClick={() => setMethodologyOpen(true)}
        >
          Scoring methodology
        </button>
      </div>

      <div className={pageStyles.toolbar}>
        <input
          type="search"
          placeholder="search datasets, crops, agricultural tasks..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className={pageStyles.searchInput}
        />
        <div className={pageStyles.toolbarRight}>
          <span className={pageStyles.resultCount}>
            {sortedRows.length.toLocaleString()} of {allRows.length.toLocaleString()} datasets
            {excludedIncompleteCount > 0 ? ` (${excludedIncompleteCount} partial excluded)` : ''}
          </span>
          {hasActiveFilters && (
            <button type="button" className={pageStyles.clearButton} onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </div>

      <div className={pageStyles.body}>
        <aside className={pageStyles.sidebar}>
          <div className={pageStyles.filterGroup}>
            <MultiSelectDropdown
              label="Agricultural Task"
              options={agTaskOptions}
              selected={agTasks}
              onToggle={(value) => toggleValue(setAgTasks, value)}
              formatOption={toDisplayLabel}
            />
          </div>
          <div className={pageStyles.filterGroup}>
            <MultiSelectDropdown
              label="Crop"
              options={cropOptions}
              selected={crops}
              onToggle={(value) => toggleValue(setCrops, value)}
              formatOption={toDisplayLabel}
            />
          </div>
          <div className={pageStyles.filterGroup}>
            <p className={pageStyles.filterGroupLabel}>Pipeline Coverage</p>
            <div className={pageStyles.filterGroupOptions}>
              {[
                ['complete', 'All phases (1–3)'],
                ['partial', 'Partial phases'],
              ].map(([value, label]) => (
                <label key={value} className={pageStyles.checkboxRow}>
                  <input
                    type="checkbox"
                    className={pageStyles.checkbox}
                    checked={phaseFilter.includes(value)}
                    onChange={() => toggleValue(setPhaseFilter, value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </aside>

        <section className={pageStyles.results}>
          {loading && <p className={pageStyles.status}>Loading dataset benchmarks…</p>}
          {!loading && sortedRows.length === 0 && (
            <p className={pageStyles.status}>No benchmarked datasets match the current filters.</p>
          )}
          {!loading && sortedRows.length > 0 && (
            <>
              <div className={pageStyles.tableWrap}>
                <div className={`${pageStyles.leaderboardTable} ${styles.datasetTable}`} role="table">
                  <div className={pageStyles.tableRow} role="row">
                    <span role="columnheader">
                      <button
                        type="button"
                        className={`${pageStyles.sortHeader} ${sortKey === 'name' ? pageStyles.sortHeaderActive : ''}`}
                        onClick={() => toggleSort('name')}
                      >
                        <span>Dataset</span>
                        <span>{sortArrow('name')}</span>
                      </button>
                    </span>
                    {(
                      [
                        ['overall', 'Overall'],
                        ['structural', 'Structural'],
                        ['difficulty', 'Difficulty'],
                        ['diversity', 'Diversity'],
                        ['annotation', 'Annotation'],
                        ['images', 'Images'],
                        ['noise', 'Label Noise'],
                      ] as [SortKey, string][]
                    ).map(([key, label]) => (
                      <span role="columnheader" key={key}>
                        <button
                          type="button"
                          className={`${pageStyles.sortHeader} ${sortKey === key ? pageStyles.sortHeaderActive : ''}`}
                          onClick={() => toggleSort(key)}
                        >
                          <span>{label}</span>
                          <span>{sortArrow(key)}</span>
                        </button>
                      </span>
                    ))}
                  </div>

                  {pageRows.map((row) => {
                    const isOpen = expanded.has(row.name);
                    const m = row.benchmark.metrics;
                    const sep = m.feature_separability && !m.feature_separability.skipped ? m.feature_separability : null;
                    const cart = m.dataset_cartography && !m.dataset_cartography.skipped ? m.dataset_cartography : null;
                    const conf = m.class_confusability && !m.class_confusability.skipped ? m.class_confusability : null;

                    return (
                      <Fragment key={row.name}>
                        <div
                          role="row"
                          tabIndex={0}
                          className={`${pageStyles.tableRow} ${pageStyles.clickableRow}`}
                          onClick={() => toggleExpanded(row.name)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              toggleExpanded(row.name);
                            }
                          }}
                          aria-expanded={isOpen}
                        >
                          <span role="cell" className={styles.datasetCell}>
                            <span className={pageStyles.modelName}>
                              {row.displayName}{' '}
                              <span className={styles.chevron} aria-hidden="true">
                                {isOpen ? '▲' : '▾'}
                              </span>
                            </span>
                            <span className={styles.subMeta}>
                              {row.numClasses != null ? `${row.numClasses} classes` : ''}
                              {row.crops.length > 0
                                ? `${row.numClasses != null ? ' · ' : ''}${row.crops.slice(0, 2).map(toDisplayLabel).join(', ')}`
                                : ''}
                            </span>
                          </span>
                          <span role="cell" className={styles.overallScore}>
                            {formatScore(row.scores.overall)}
                          </span>
                          <span role="cell" className={styles.axisScore}>
                            {formatScore(row.scores.structural)}
                          </span>
                          <span role="cell" className={styles.axisScore}>
                            {formatScore(row.scores.difficulty)}
                          </span>
                          <span role="cell" className={styles.axisScore}>
                            {formatScore(row.scores.diversity)}
                          </span>
                          <span role="cell" className={styles.axisScore}>
                            {formatScore(row.scores.annotation)}
                          </span>
                          <span role="cell" className={styles.monoCell}>
                            {row.totalImages != null ? row.totalImages.toLocaleString() : '—'}
                          </span>
                          <span role="cell" className={styles.monoCell}>
                            {formatPct(row.noiseRate)}
                          </span>
                        </div>

                        {isOpen && (
                          <div className={styles.detailRow}>
                            <div className={styles.detailGrid}>
                              <div>
                                <p className={styles.detailHeading}>Structural Quality</p>
                                <p className={styles.detailLine}>
                                  Imbalance ratio:{' '}
                                  <strong>
                                    {m.class_imbalance ? `${m.class_imbalance.imbalance_ratio.toFixed(2)}×` : '—'}
                                  </strong>{' '}
                                  · Norm. entropy:{' '}
                                  <strong>
                                    {m.class_imbalance ? m.class_imbalance.normalized_entropy.toFixed(3) : '—'}
                                  </strong>
                                </p>
                                <p className={styles.detailLine}>
                                  Exact dups: <strong>{formatPct(m.exact_duplicate?.exact_duplicate_rate ?? null, 2)}</strong> ·
                                  Near dups: <strong>{formatPct(m.near_duplicate?.near_duplicate_rate ?? null, 2)}</strong>
                                </p>
                                <p className={styles.detailLine}>
                                  Mean resolution:{' '}
                                  <strong>
                                    {m.resolution_consistency
                                      ? `${Math.round(m.resolution_consistency.width.mean)}×${Math.round(m.resolution_consistency.height.mean)}`
                                      : '—'}
                                  </strong>{' '}
                                  · Area CV:{' '}
                                  <strong>
                                    {m.resolution_consistency ? m.resolution_consistency.area_cv.toFixed(2) : '—'}
                                  </strong>
                                </p>
                              </div>

                              <div>
                                <p className={styles.detailHeading}>Difficulty & Diversity</p>
                                <p className={styles.detailLine}>
                                  Silhouette: <strong>{sep ? sep.silhouette_score.toFixed(3) : '—'}</strong> · Davies-Bouldin:{' '}
                                  <strong>{sep ? sep.davies_bouldin_index.toFixed(2) : '—'}</strong>
                                </p>
                                <p className={styles.detailLine}>
                                  Mean intra-class diversity:{' '}
                                  <strong>
                                    {m.intra_class_diversity ? m.intra_class_diversity.mean_diversity.toFixed(3) : '—'}
                                  </strong>
                                </p>
                                <p className={styles.detailLine}>
                                  ResNet-18 probe acc: <strong>{conf ? formatPct(conf.accuracy) : '—'}</strong> ·
                                  Cartography easy/ambig/hard:{' '}
                                  <strong>
                                    {cart
                                      ? `${cart.pct_easy.toFixed(0)}% / ${cart.pct_ambiguous.toFixed(0)}% / ${cart.pct_hard.toFixed(0)}%`
                                      : '—'}
                                  </strong>
                                </p>
                              </div>
                            </div>

                            <div className={styles.detailFooter}>
                              <span className={styles.detailMeta}>
                                Benchmarked {row.benchmark.date} · Phases {(row.benchmark.phases_completed ?? []).join(', ') || '—'}
                              </span>
                              <Link
                                to={`/datasets?dataset=${encodeURIComponent(row.name)}`}
                                className={styles.openDatasetLink}
                              >
                                Open full dataset report & UMAP →
                              </Link>
                            </div>
                          </div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              </div>

              {totalPages > 1 && (
                <div className={pageStyles.pagination}>
                  <button
                    type="button"
                    className={pageStyles.paginationButton}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    disabled={page === 0}
                  >
                    Previous
                  </button>
                  <span className={pageStyles.paginationStatus}>
                    Datasets {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, sortedRows.length)} of{' '}
                    {sortedRows.length}
                  </span>
                  <button
                    type="button"
                    className={pageStyles.paginationButton}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    disabled={page >= totalPages - 1}
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
