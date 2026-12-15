import { useEffect, useMemo, useState } from 'react';
import BrowserOnly from '@docusaurus/BrowserOnly';
import { useColorMode } from '@docusaurus/theme-common';
import { usePlotlyChrome } from '../lib/plotlyChrome';
import type { GlobalPerformanceRecord } from '../lib/performance';
import { METRIC_LABELS } from '../lib/performance';
import { categoricalPalette, MAX_HIGHLIGHTED_SERIES } from '../lib/chartPalette';
import {
  buildFewShotScaling,
  groupMatrix,
  parseFewShotModel,
  shortModelName,
  taxonomyColumns,
} from '../lib/benchmarkCharts';
import type { ChartMetric, ChartTaxonomy, FewShotSeries, HeatmapRow } from '../lib/benchmarkCharts';
import { ChartControls } from './ChartControls';
import { GroupHeatmap } from './GroupHeatmap';
import styles from './FewShotScalingChart.module.css';

const CLS_SNIPPET = `from datasets import load_dataset
from transformers import AutoImageProcessor, AutoModelForImageClassification
import torch

# 1. Load your labeled dataset (or ImageFolder with k images/class)
ds = load_dataset("Project-AgML/bean_disease_uganda", split="train")
num_labels = ds.features["label"].num_classes

# 2. Load any benchmarked SOTA backbone (e.g. SigLIP2-SO400M, ConvNeXtV2-Large, Swin-B, DINOv2-reg)
model_id = "google/siglip2-so400m-patch14-384"  # or "facebook/convnextv2-large-22k-384"
processor = AutoImageProcessor.from_pretrained(model_id)
model = AutoModelForImageClassification.from_pretrained(
    model_id, num_labels=num_labels, ignore_mismatched_sizes=True
).cuda()

# 3. Fine-tune for 10 epochs on your k labeled images per class (AdamW, lr=5e-5)
optimizer = torch.optim.AdamW(model.parameters(), lr=5e-5, weight_decay=0.01)
model.train()
for epoch in range(10):
    for batch in train_loader:  # pixel_values + labels from your k-shot split
        loss = model(**batch).loss
        loss.backward(); optimizer.step(); optimizer.zero_grad()`;

const DET_EXEMPLAR_SNIPPET = `from transformers import Owlv2Processor, Owlv2ForObjectDetection
from PIL import Image
import torch

# Option A — OWLv2 visual exemplar detection (k cropped object boxes per class, no training)
model_id = "google/owlv2-large-patch14-ensemble"
processor = Owlv2Processor.from_pretrained(model_id)
model = Owlv2ForObjectDetection.from_pretrained(model_id).cuda().eval()

query_crops = [Image.open("exemplar_1.jpg"), Image.open("exemplar_2.jpg")]  # k crops
target_image = Image.open("field_image.jpg")

inputs = processor(images=target_image, query_images=query_crops, return_tensors="pt").to("cuda")
with torch.no_grad():
    outputs = model.image_guided_detection(**inputs)
results = processor.post_process_image_guided_detection(
    outputs=outputs, threshold=0.6, target_sizes=[target_image.size[::-1]]
)

# Option B — YOLOE visual prompting (Ultralytics, k exemplar boxes on reference image)
# from ultralytics import YOLOE
# from ultralytics.models.yolo.yoloe import YOLOEVPSegPredictor
# import numpy as np
# yoloe = YOLOE("yoloe-11l-seg.pt")
# prompts = {"bboxes": np.array([[x1, y1, x2, y2]]), "cls": np.array([0])}
# preds = yoloe.predict("field_image.jpg", refer_image="ref.jpg",
#                       visual_prompts=prompts, predictor=YOLOEVPSegPredictor)`;

const DET_FINETUNE_SNIPPET = `from transformers import AutoImageProcessor, AutoModelForObjectDetection
import torch

# K-shot detector fine-tuning: requires k FULLY annotated images per class
# (all object instances in each support image must be boxed)
# SOTA HF checkpoints: "ustc-community/dfine-xlarge-obj2coco",
#                      "Roboflow/rf-detr-large", "PekingU/rtdetr_v2_r101vd"
model_id = "ustc-community/dfine-xlarge-obj2coco"
processor = AutoImageProcessor.from_pretrained(model_id)
model = AutoModelForObjectDetection.from_pretrained(
    model_id, num_labels=num_classes, ignore_mismatched_sizes=True
).cuda()

optimizer = torch.optim.AdamW(model.parameters(), lr=5e-5, weight_decay=0.01)
model.train()
for epoch in range(10):
    for pixel_values, labels in train_loader:  # COCO xywh -> normalized cxcywh
        loss = model(pixel_values=pixel_values, labels=labels).loss
        loss.backward(); optimizer.step(); optimizer.zero_grad()`;

const DEFAULT_HIGHLIGHTS = 4;
// Up to this many highlighted curves also get a name label at their right end.
const MAX_DIRECT_LABELS = 4;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function seriesLabel(series: FewShotSeries): string {
  return shortModelName(series.base);
}

// Nudges end labels apart so none overlap: sorted top to bottom, each sits at least `gap` below the
// one above it.
function spreadLabels(values: number[], gap: number): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => b.value - a.value);
  const out = [...values];
  let previous = Infinity;
  for (const { value, index } of order) {
    const y = Math.min(value, previous - gap);
    out[index] = y;
    previous = y;
  }
  return out;
}

export function FewShotScalingChart({
  records,
  metric,
  selectedCropCount,
  taxonomy,
}: {
  records: GlobalPerformanceRecord[];
  metric: ChartMetric;
  selectedCropCount: number;
  taxonomy?: ChartTaxonomy | null;
}) {
  const chrome = usePlotlyChrome();
  const { colorMode } = useColorMode();
  const palette = categoricalPalette(colorMode);
  const [selectedMetric, setSelectedMetric] = useState<ChartMetric>(metric);
  const [codeOpen, setCodeOpen] = useState(false);
  const [detTab, setDetTab] = useState<'exemplar' | 'finetune'>('exemplar');
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<'ranking' | 'groups'>('ranking');
  const [sharedPref, setSharedPref] = useState<boolean | null>(null);
  // series key -> color slot. null until the user picks, so the default follows the data.
  const [picked, setPicked] = useState<Map<string, number> | null>(null);
  const [groupK, setGroupK] = useState<number | null>(null);

  const isDetection = metric === 'map';

  useEffect(() => {
    setSelectedMetric(metric);
  }, [metric]);

  const availableMetrics: { key: ChartMetric; label: string }[] = isDetection
    ? [
        { key: 'map', label: 'mAP' },
        { key: 'f1', label: 'F1' },
        { key: 'precision', label: 'Precision' },
        { key: 'recall', label: 'Recall' },
      ]
    : [
        { key: 'f1', label: 'F1' },
        { key: 'precision', label: 'Precision' },
        { key: 'recall', label: 'Recall' },
      ];

  const activeMetric: ChartMetric = !isDetection && selectedMetric === 'map' ? 'f1' : selectedMetric;
  const metricLabel = METRIC_LABELS[activeMetric];

  const allScaling = useMemo(
    () => buildFewShotScaling(records, activeMetric, { sharedOnly: false }),
    [records, activeMetric],
  );
  const shared = allScaling.shared;
  const sharedViable = shared.included.length >= 2 && shared.datasets.size >= 3;
  const sharedOnly = sharedViable && (sharedPref ?? true);
  const scaling = useMemo(
    () => (sharedOnly ? buildFewShotScaling(records, activeMetric, { sharedOnly: true }) : allScaling),
    [sharedOnly, records, activeMetric, allScaling],
  );
  const { series, kValues, sawExemplar, sawShot } = scaling;

  const highlightSlots = useMemo(() => {
    if (picked) {
      // Models a filter has removed keep no slot, so they don't count toward the highlight limit.
      const present = new Set(series.map((s) => s.key));
      return new Map([...picked].filter(([key]) => present.has(key)));
    }
    return new Map(series.slice(0, DEFAULT_HIGHLIGHTS).map((s, index) => [s.key, index]));
  }, [picked, series]);

  const toggleSeries = (key: string) => {
    const next = new Map(highlightSlots);
    if (next.has(key)) {
      next.delete(key);
    } else {
      if (next.size >= MAX_HIGHLIGHTED_SERIES) return;
      const used = new Set(next.values());
      let slot = 0;
      while (used.has(slot)) slot += 1;
      next.set(key, slot);
    }
    setPicked(next);
  };

  const modeLabel =
    sawExemplar && !sawShot
      ? 'k = cropped exemplar boxes per class (training-free)'
      : sawShot && !sawExemplar
        ? 'k = labeled images per class (fine-tuned)'
        : 'k per class (dashed = exemplar boxes · solid = fully labeled images)';

  const { traces, annotations, yRange, xRange } = useMemo(() => {
    const background = series.filter((s) => !highlightSlots.has(s.key));
    const foreground = series
      .filter((s) => highlightSlots.has(s.key))
      .sort((a, b) => highlightSlots.get(a.key)! - highlightSlots.get(b.key)!);

    const hover = (s: FewShotSeries) =>
      s.points.map(
        (point) =>
          `<b>${seriesLabel(s)}</b>${s.kind === 'exemplar' ? ' (exemplar)' : ''}<br>` +
          `k = ${point.k} ${s.kind === 'exemplar' ? 'exemplar box(es)' : 'labeled image(s)'} per class<br>` +
          `Mean ${metricLabel}: <b>${point.stats.mean.toFixed(3)}</b> over ${point.stats.count} dataset${point.stats.count === 1 ? '' : 's'}` +
          (point.stats.count > 1 ? `<br>Range ${point.stats.min.toFixed(2)}–${point.stats.max.toFixed(2)}` : '') +
          `<br><i>Click to ${highlightSlots.has(s.key) ? 'un-highlight' : 'highlight'}</i>`,
      );

    const builtTraces = [
      ...background.map((s) => ({
        type: 'scatter' as const,
        mode: 'lines+markers' as const,
        name: seriesLabel(s),
        meta: s.key,
        x: s.points.map((point) => point.k),
        y: s.points.map((point) => point.stats.mean),
        hovertext: hover(s),
        hoverinfo: 'text' as const,
        opacity: 0.45,
        line: { width: 1.25, color: chrome.text, dash: s.kind === 'exemplar' ? ('dash' as const) : ('solid' as const) },
        marker: { size: 5, color: chrome.text },
      })),
      ...foreground.map((s) => {
        const color = palette[highlightSlots.get(s.key)! % palette.length];
        return {
          type: 'scatter' as const,
          mode: 'lines+markers' as const,
          name: seriesLabel(s),
          meta: s.key,
          x: s.points.map((point) => point.k),
          y: s.points.map((point) => point.stats.mean),
          hovertext: hover(s),
          hoverinfo: 'text' as const,
          line: { width: 2.25, color, dash: s.kind === 'exemplar' ? ('dash' as const) : ('solid' as const) },
          marker: { size: 8, color, line: { width: 1.5, color: chrome.markerRing } },
        };
      }),
    ];

    const ys = series.flatMap((s) => s.points.map((point) => point.stats.mean));
    let range: [number, number] = [0, 1];
    if (ys.length > 0) {
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const spanY = Math.max(maxY - minY, 0.02);
      range = [Math.max(0, minY - spanY * 0.08), Math.min(1.02, maxY + spanY * 0.08)];
    }

    const labelled = foreground.length <= MAX_DIRECT_LABELS ? foreground : [];
    const ends = labelled.map((s) => s.points[s.points.length - 1]);
    const spread = spreadLabels(
      ends.map((point) => point.stats.mean),
      (range[1] - range[0]) * 0.065,
    );
    const builtAnnotations = labelled.map((s, index) => ({
      x: Math.log10(ends[index].k),
      y: spread[index],
      xref: 'x' as const,
      yref: 'y' as const,
      xanchor: 'left' as const,
      xshift: 10,
      showarrow: false,
      text: truncate(seriesLabel(s), 24),
      font: { size: 11, color: chrome.tooltipText },
    }));

    const minK = kValues[0] ?? 1;
    const maxK = kValues[kValues.length - 1] ?? 10;
    return {
      traces: builtTraces,
      annotations: builtAnnotations,
      yRange: range,
      xRange: [Math.log10(minK) - 0.06, Math.log10(maxK) + 0.06] as [number, number],
    };
  }, [series, highlightSlots, palette, chrome, metricLabel, kValues]);

  const heatmapK = groupK != null && kValues.includes(groupK) ? groupK : kValues[kValues.length - 1];
  const heatmap = useMemo(() => {
    if (!taxonomy || view !== 'groups' || heatmapK == null) return null;
    const keys = new Set(series.map((s) => s.key));
    const available = new Set<string>();
    for (const record of records) {
      if (record.scores?.[activeMetric] == null) continue;
      if (sharedOnly && !shared.datasets.has(record.dataset)) continue;
      available.add(record.dataset);
    }
    const groups = taxonomyColumns(taxonomy.tree, taxonomy.nodeId, available);
    const cells = groupMatrix(
      records,
      activeMetric,
      groups.columns,
      (record) => {
        const parsed = parseFewShotModel(record.model);
        return parsed && parsed.k === heatmapK && keys.has(parsed.seriesKey) ? parsed.seriesKey : null;
      },
      sharedOnly ? shared.datasets : undefined,
    );
    const rows: HeatmapRow[] = series.map((s) => ({
      key: s.key,
      label: seriesLabel(s),
      tag: s.kind === 'exemplar' ? 'exemplar' : undefined,
    }));
    return { groups, cells, rows };
  }, [taxonomy, view, heatmapK, series, records, activeMetric, sharedOnly, shared]);

  if (allScaling.series.length === 0) return null;

  const filterNote = [
    taxonomy?.nodeId ? taxonomy.tree.byId.get(taxonomy.nodeId)?.label : null,
    selectedCropCount > 0 ? `${selectedCropCount} crop label${selectedCropCount === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const directLabels = annotations.length > 0;

  const effectiveDetTab: 'exemplar' | 'finetune' =
    sawExemplar && !sawShot ? 'exemplar' : sawShot && !sawExemplar ? 'finetune' : detTab;

  const activeSnippet = isDetection
    ? effectiveDetTab === 'exemplar'
      ? DET_EXEMPLAR_SNIPPET
      : DET_FINETUNE_SNIPPET
    : CLS_SNIPPET;

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(activeSnippet).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      });
    }
  };

  return (
    <section className={styles.panel} aria-label="Few-shot scaling curve">
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>
            {view === 'ranking'
              ? `${metricLabel} as k grows (examples per class)`
              : `${metricLabel} by plant group at k = ${heatmapK}`}
          </h2>
          <p className={styles.subtitle}>
            {sharedOnly
              ? `${series.length} models; every point averages the same ${shared.datasets.size} datasets.`
              : 'Each curve averages the datasets that model has results for at every k, so curves can differ in datasets.'}
            {filterNote ? ` Filtered to ${filterNote}.` : ''}
          </p>
        </div>
        <button
          type="button"
          className={styles.codeToggle}
          aria-expanded={codeOpen}
          onClick={() => setCodeOpen((prev) => !prev)}
        >
          {codeOpen ? 'Hide training & protocol info ▴' : 'Training, protocol & Python usage ▾'}
        </button>
      </div>
      <ChartControls
        metrics={availableMetrics}
        metric={activeMetric}
        onMetric={setSelectedMetric}
        sharedViable={sharedViable}
        sharedOnly={sharedOnly}
        sharedCount={shared.datasets.size}
        onShared={setSharedPref}
        view={taxonomy ? view : null}
        onView={setView}
        viewLabels={{ ranking: 'Scaling curves', groups: 'By plant group' }}
        extra={
          view === 'groups' && kValues.length > 1 ? (
            <div className={styles.controlGroup}>
              <span className={styles.controlLabel}>k</span>
              <div className={styles.codeTabs} role="tablist" aria-label="k for the plant-group view">
                {kValues.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={heatmapK === k}
                    className={`${styles.codeTab} ${heatmapK === k ? styles.codeTabActive : ''}`}
                    onClick={() => setGroupK(k)}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
          ) : null
        }
      />
      {sharedOnly && shared.excluded.length > 0 && (
        <p className={styles.note}>
          Not in this comparison (too few datasets to share):{' '}
          {shared.excluded.map((key) => shortModelName(key.split('|||')[0])).join(', ')}. Pick <em>All results</em> to
          see them.
        </p>
      )}
      {codeOpen && (
        <>
          <p className={styles.protocolNote}>
            <strong>Zero-leakage split protocol (seed=42):</strong> For each dataset and <code>k</code>,{' '}
            <code>split_k_shot_indices()</code> first draws up to <code>k</code> support examples per class (reserving
            at least 1 image per class for holdout; on multi-class detection images, an image containing multiple
            classes counts toward each of those classes so total support images are ≤ <code>k × num_classes</code>),
            removes all support row indices from the pool, and samples the <code>10/class</code> evaluation set
            strictly from the remaining disjoint indices (<code>support ∩ eval = ∅</code>).
            {isDetection && (
              <>
                {' '}
                <strong>Labeling effort note:</strong>{' '}
                {sawExemplar && (
                  <>
                    <code>k-exemplar</code> (dashed, e.g. OWLv2) uses only{' '}
                    <strong>k cropped object boxes per class</strong> with zero training.
                  </>
                )}{' '}
                {sawShot || !sawExemplar ? (
                  <>
                    <code>k-shot</code> (solid, e.g. DETR / RT-DETR) fine-tunes on{' '}
                    <strong>k fully annotated images per class</strong> (every object instance in those images boxed).
                  </>
                ) : (
                  <>
                    Compare this against fine-tuned <code>k-shot</code> detectors, which require{' '}
                    <strong>k fully annotated images per class</strong> (every object in each image boxed).
                  </>
                )}
              </>
            )}
          </p>
          <div className={styles.codeBox}>
            <div className={styles.codeBoxHeader}>
              {isDetection && sawExemplar && sawShot ? (
                <div className={styles.codeTabs} role="tablist" aria-label="Few-shot detection method">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveDetTab === 'exemplar'}
                    className={`${styles.codeTab} ${effectiveDetTab === 'exemplar' ? styles.codeTabActive : ''}`}
                    onClick={() => {
                      setDetTab('exemplar');
                      setCopied(false);
                    }}
                  >
                    k-Exemplar (OWLv2 / YOLOE · k boxes, no training)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveDetTab === 'finetune'}
                    className={`${styles.codeTab} ${effectiveDetTab === 'finetune' ? styles.codeTabActive : ''}`}
                    onClick={() => {
                      setDetTab('finetune');
                      setCopied(false);
                    }}
                  >
                    k-Shot Fine-Tuning (D-FINE / RF-DETR / RT-DETRv2 · k labeled images)
                  </button>
                </div>
              ) : isDetection ? (
                <span className={styles.codeBoxLabel}>
                  {effectiveDetTab === 'exemplar'
                    ? 'Training-free visual exemplar detection (k cropped object boxes/class)'
                    : 'K-shot detector fine-tuning (k fully annotated images/class)'}
                </span>
              ) : (
                <span className={styles.codeBoxLabel}>Fine-tuning on k labeled images per class</span>
              )}
              <button type="button" className={styles.copyBtn} onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy snippet'}
              </button>
            </div>
            <pre className={styles.codePre}>
              <code>{activeSnippet}</code>
            </pre>
          </div>
        </>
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
        <div className={styles.scalingLayout}>
          <div>
            {sawExemplar && sawShot && (
              <ul className={styles.legend} aria-label="Line styles">
                <li className={styles.legendItem}>
                  <span className={`${styles.swatch} ${styles.swatchSolid}`} />
                  k fully labeled images / class (fine-tuned)
                </li>
                <li className={styles.legendItem}>
                  <span className={`${styles.swatch} ${styles.swatchDashed}`} />
                  k cropped exemplar boxes / class (no training)
                </li>
              </ul>
            )}
            <div className={styles.chartWrap}>
              <BrowserOnly fallback={<div className={styles.fallback}>Loading scaling curve…</div>}>
                {() => {
                  const Plot = require('react-plotly.js').default;
                  return (
                    <Plot
                      data={traces}
                      layout={{
                        autosize: true,
                        height: 360,
                        margin: { t: 12, r: directLabels ? 170 : 24, b: 52, l: 56 },
                        paper_bgcolor: 'transparent',
                        plot_bgcolor: 'transparent',
                        font: { color: chrome.text, family: chrome.fontFamily, size: 12 },
                        xaxis: {
                          type: 'log' as const,
                          range: xRange,
                          title: { text: modeLabel, standoff: 10 },
                          tickvals: kValues,
                          ticktext: kValues.map((k) => `k=${k}`),
                          gridcolor: chrome.grid,
                          zeroline: false,
                          fixedrange: true,
                        },
                        yaxis: {
                          title: { text: `Mean ${metricLabel}`, standoff: 8 },
                          range: yRange,
                          gridcolor: chrome.grid,
                          zeroline: false,
                          fixedrange: true,
                        },
                        annotations,
                        showlegend: false,
                        hovermode: 'closest',
                        hoverlabel: {
                          bgcolor: chrome.tooltipBg,
                          bordercolor: chrome.tooltipBorder,
                          font: { color: chrome.tooltipText, family: chrome.fontFamily, size: 12 },
                        },
                      }}
                      config={{ displayModeBar: false, responsive: true }}
                      style={{ width: '100%', height: '360px' }}
                      useResizeHandler
                      onClick={(event: { points?: { data?: { meta?: unknown } }[] }) => {
                        const key = event.points?.[0]?.data?.meta;
                        if (typeof key === 'string') toggleSeries(key);
                      }}
                    />
                  );
                }}
              </BrowserOnly>
            </div>
          </div>
          <div className={styles.seriesPanel}>
            <div className={styles.seriesPanelHeader}>
              <span>Models, best at highest k first. Click to highlight (up to {MAX_HIGHLIGHTED_SERIES}).</span>
              {picked && (
                <button type="button" onClick={() => setPicked(null)}>
                  Reset
                </button>
              )}
            </div>
            <ul className={styles.seriesList}>
              {series.map((s) => {
                const slot = highlightSlots.get(s.key);
                const active = slot != null;
                const first = s.points[0];
                const last = s.points[s.points.length - 1];
                const full = !active && highlightSlots.size >= MAX_HIGHLIGHTED_SERIES;
                return (
                  <li key={s.key}>
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={full}
                      className={`${styles.seriesButton} ${active ? styles.seriesButtonActive : ''}`}
                      title={`${s.base}${s.kind === 'exemplar' ? ' (exemplar)' : ''}: ${s.datasets.size} dataset${s.datasets.size === 1 ? '' : 's'}${full ? '. Un-highlight another model first.' : ''}`}
                      onClick={() => toggleSeries(s.key)}
                    >
                      <span
                        className={styles.seriesSwatch}
                        style={active ? { background: palette[slot % palette.length], borderColor: 'transparent' } : undefined}
                      />
                      <span className={styles.seriesName}>
                        {seriesLabel(s)}
                        {s.kind === 'exemplar' && <span className={styles.seriesTag}>exemplar</span>}
                      </span>
                      <span className={styles.seriesValues}>
                        {first === last
                          ? `${last.stats.mean.toFixed(2)} @k=${last.k}`
                          : `${first.stats.mean.toFixed(2)} → ${last.stats.mean.toFixed(2)}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
