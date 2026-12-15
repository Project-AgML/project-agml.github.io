import { useMemo, useState } from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import { useColorMode } from '@docusaurus/theme-common';
import { usePlotlyChrome } from '../lib/plotlyChrome';
import type { GlobalPerformanceRecord } from '../lib/performance';
import { METRIC_LABELS } from '../lib/performance';
import { categoricalPalette } from '../lib/chartPalette';
import {
  FAMILY_SLOTS,
  groupMatrix,
  rankModels,
  shortModelName,
  taxonomyColumns,
} from '../lib/benchmarkCharts';
import type { ChartMetric, ChartTaxonomy, HeatmapRow, ModelFamily } from '../lib/benchmarkCharts';
import { GroupHeatmap } from './GroupHeatmap';
import { ChartControls } from './ChartControls';
import styles from './FewShotScalingChart.module.css';

type View = 'ranking' | 'groups';

// A bar for a model that covers fewer than this share of the best-covered model's datasets is drawn
// faded in "All results" mode: its mean is over a much smaller (different) set of datasets.
const PARTIAL_COVERAGE = 0.5;

export function ZeroShotOverviewChart({
  records,
  isDetection,
  selectedCropCount,
  taxonomy,
  isSegmentation = false,
}: {
  records: GlobalPerformanceRecord[];
  isDetection: boolean;
  isSegmentation?: boolean;
  selectedCropCount: number;
  taxonomy?: ChartTaxonomy | null;
}) {
  const chrome = usePlotlyChrome();
  const { colorMode } = useColorMode();
  const palette = categoricalPalette(colorMode);
  const [metric, setMetric] = useState<ChartMetric>(isSegmentation ? 'miou' : 'f1');
  const [view, setView] = useState<View>('ranking');
  const [sharedPref, setSharedPref] = useState<boolean | null>(null);

  const availableMetrics: { key: ChartMetric; label: string }[] = isSegmentation
    ? [{ key: 'miou', label: 'mIoU' }]
    : isDetection
    ? [
        { key: 'f1', label: 'F1' },
        { key: 'map', label: 'mAP' },
        { key: 'precision', label: 'Precision' },
        { key: 'recall', label: 'Recall' },
      ]
    : [
        { key: 'f1', label: 'F1' },
        { key: 'precision', label: 'Precision' },
        { key: 'recall', label: 'Recall' },
      ];
  const activeMetric: ChartMetric = isSegmentation ? 'miou' : !isDetection && (metric === 'map' || metric === 'miou') ? 'f1' : metric;
  const metricLabel = METRIC_LABELS[activeMetric];

  const allResults = useMemo(
    () => rankModels(records, activeMetric, isDetection, { sharedOnly: false }),
    [records, activeMetric, isDetection],
  );
  const shared = allResults.shared;
  // Head-to-head needs at least two models on a handful of common datasets; otherwise fall back.
  const sharedViable = shared.included.length >= 2 && shared.datasets.size >= 3;
  const sharedOnly = sharedViable && (sharedPref ?? true);
  const ranking = useMemo(
    () => (sharedOnly ? rankModels(records, activeMetric, isDetection, { sharedOnly: true }) : allResults),
    [sharedOnly, records, activeMetric, isDetection, allResults],
  );
  const bars = ranking.bars;
  const maxCoverage = Math.max(1, ...allResults.bars.map((bar) => bar.coverage));

  const families = useMemo(() => {
    const seen = new Map<ModelFamily['id'], ModelFamily>();
    for (const bar of bars) seen.set(bar.family.id, bar.family);
    return Array.from(seen.values()).sort((a, b) => FAMILY_SLOTS[a.id] - FAMILY_SLOTS[b.id]);
  }, [bars]);

  const heatmap = useMemo(() => {
    if (!taxonomy || view !== 'groups') return null;
    const available = new Set<string>();
    for (const record of records) {
      if (record.scores?.[activeMetric] == null) continue;
      if (sharedOnly && !shared.datasets.has(record.dataset)) continue;
      available.add(record.dataset);
    }
    const groups = taxonomyColumns(taxonomy.tree, taxonomy.nodeId, available);
    const included = new Set(bars.map((bar) => bar.model));
    const cells = groupMatrix(
      records,
      activeMetric,
      groups.columns,
      (record) => (included.has(record.model) ? record.model : null),
      sharedOnly ? shared.datasets : undefined,
    );
    const rows: HeatmapRow[] = bars.map((bar) => ({ key: bar.model, label: shortModelName(bar.model), tag: bar.family.id === 'vlm' ? 'VLM' : undefined }));
    return { groups, cells, rows };
  }, [taxonomy, view, records, activeMetric, sharedOnly, shared, bars]);

  if (allResults.bars.length === 0) return null;

  const chartHeight = Math.max(200, bars.length * 28 + 56);
  const xMax = Math.min(1, Math.max(...bars.map((bar) => bar.stats.mean), 0.05) * 1.1 + 0.03);
  const filterNote = [
    taxonomy?.nodeId ? taxonomy.tree.byId.get(taxonomy.nodeId)?.label : null,
    selectedCropCount > 0 ? `${selectedCropCount} crop label${selectedCropCount === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className={styles.panel} aria-label="Zero-shot model performance overview">
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>
            {view === 'ranking' ? `Mean ${metricLabel} by model` : `Mean ${metricLabel} by plant group`}
          </h2>
          <p className={styles.subtitle}>
            {sharedOnly
              ? `${bars.length} models compared on the ${shared.datasets.size} datasets they were all evaluated on.`
              : `Each model's mean over the datasets it was evaluated on (${allResults.totalDatasets} in total).`}
            {filterNote ? ` Filtered to ${filterNote}.` : ''}
          </p>
        </div>
      </div>

      <ChartControls
        metrics={availableMetrics}
        metric={activeMetric}
        onMetric={setMetric}
        sharedViable={sharedViable}
        sharedOnly={sharedOnly}
        sharedCount={shared.datasets.size}
        onShared={setSharedPref}
        view={taxonomy ? view : null}
        onView={setView}
      />

      {sharedOnly && shared.excluded.length > 0 && (
        <p className={styles.note}>
          Not in this comparison (too few datasets to share): {shared.excluded.map(shortModelName).join(', ')}. Pick{' '}
          <em>All results</em> to see them.
        </p>
      )}

      {view === 'groups' && heatmap && taxonomy ? (
        <GroupHeatmap
          rows={heatmap.rows}
          groups={heatmap.groups}
          cells={heatmap.cells}
          metricLabel={metricLabel}
          rootLabel={taxonomy.rootLabel}
          onSelectNode={taxonomy.onSelectNode}
        />
      ) : (
        <>
          <ul className={styles.legend} aria-label="Legend">
            {families.map((family) => (
              <li key={family.id} className={styles.legendItem}>
                <span className={styles.swatch} style={{ background: palette[FAMILY_SLOTS[family.id]] }} />
                {family.label}
              </li>
            ))}
            {!sharedOnly && bars.some((bar) => bar.coverage < maxCoverage * PARTIAL_COVERAGE) && (
              <li className={styles.legendItem}>
                <span className={`${styles.swatch} ${styles.swatchFaded}`} />
                Faded: under half as many datasets as the best-covered model
              </li>
            )}
          </ul>
          <div className={styles.chartWrap} style={{ minHeight: `${chartHeight}px` }}>
            <BrowserOnly fallback={<div className={styles.fallback}>Loading performance chart…</div>}>
              {() => {
                const Plot = require('react-plotly.js').default;
                return (
                  <Plot
                    data={[
                      {
                        type: 'bar' as const,
                        orientation: 'h' as const,
                        y: bars.map((bar) => bar.model),
                        x: bars.map((bar) => bar.stats.mean),
                        text: bars.map((bar) => `${bar.stats.mean.toFixed(3)}  ·  ${bar.stats.count} ds`),
                        textposition: 'outside' as const,
                        textfont: { size: 11, color: chrome.tooltipText },
                        cliponaxis: false,
                        width: 0.62,
                        marker: {
                          color: bars.map((bar) => palette[FAMILY_SLOTS[bar.family.id]]),
                          opacity: bars.map((bar) =>
                            !sharedOnly && bar.coverage < maxCoverage * PARTIAL_COVERAGE ? 0.4 : 1,
                          ),
                          cornerradius: 4,
                        },
                        hovertext: bars.map(
                          (bar) =>
                            `<b>${bar.model}</b><br>${bar.family.label}<br>` +
                            `Mean ${metricLabel}: <b>${bar.stats.mean.toFixed(3)}</b> over ${bar.stats.count} dataset${bar.stats.count === 1 ? '' : 's'}<br>` +
                            (bar.stats.count > 1
                              ? `Median ${bar.stats.median.toFixed(3)} · range ${bar.stats.min.toFixed(2)}–${bar.stats.max.toFixed(2)}<br>`
                              : '') +
                            `Evaluated on ${bar.coverage} of ${allResults.totalDatasets} datasets`,
                        ),
                        hoverinfo: 'text' as const,
                        hoverlabel: {
                          bgcolor: chrome.tooltipBg,
                          bordercolor: chrome.tooltipBorder,
                          font: { color: chrome.tooltipText, family: chrome.fontFamily, size: 12 },
                        },
                      },
                    ]}
                    layout={{
                      autosize: true,
                      height: chartHeight,
                      margin: { t: 6, r: 100, b: 40, l: 10 },
                      paper_bgcolor: 'transparent',
                      plot_bgcolor: 'transparent',
                      font: { color: chrome.text, family: chrome.fontFamily, size: 12 },
                      xaxis: {
                        title: { text: `Mean ${metricLabel}`, standoff: 6 },
                        range: [0, xMax],
                        gridcolor: chrome.grid,
                        zeroline: true,
                        zerolinecolor: chrome.tooltipBorder,
                        fixedrange: true,
                      },
                      yaxis: {
                        automargin: true,
                        autorange: 'reversed' as const,
                        tickvals: bars.map((bar) => bar.model),
                        ticktext: bars.map((bar) => shortModelName(bar.model)),
                        tickfont: { size: 11, color: chrome.tooltipText },
                        fixedrange: true,
                      },
                      showlegend: false,
                      hovermode: 'closest',
                    }}
                    config={{ displayModeBar: false, responsive: true }}
                    style={{ width: '100%', height: `${chartHeight}px` }}
                    useResizeHandler
                  />
                );
              }}
            </BrowserOnly>
          </div>
        </>
      )}
    </section>
  );
}
