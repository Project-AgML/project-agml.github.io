import { useEffect, useMemo, useState } from 'react';
import { useColorMode } from '@docusaurus/theme-common';
import { ancestorsOf } from '../lib/taxonomy';
import { sequentialGreen } from '../lib/chartPalette';
import type { GroupColumns, HeatmapRow, ScoreStats } from '../lib/benchmarkCharts';
import styles from './GroupHeatmap.module.css';

const LOW_N = 3;

interface HoverState {
  row: HeatmapRow;
  columnLabel: string;
  stats: ScoreStats;
  x: number;
  y: number;
  below: boolean;
}

// Model × plant-group table: each cell is the model's mean score over the benchmarked datasets in
// that group, shaded on one green ramp. Column headers drill into the group (or filter to it when
// it has no subgroups); the breadcrumb walks back up.
export function GroupHeatmap({
  rows,
  groups,
  cells,
  metricLabel,
  rootLabel,
  onSelectNode,
}: {
  rows: HeatmapRow[];
  groups: GroupColumns;
  cells: Map<string, Map<string, ScoreStats>>;
  metricLabel: string;
  rootLabel: string;
  onSelectNode: (id: string) => void;
}) {
  const { colorMode } = useColorMode();
  const [hover, setHover] = useState<HoverState | null>(null);

  // A fixed tooltip would drift away from its cell when the page scrolls, so hide it instead.
  useEffect(() => {
    if (!hover) return;
    const hide = () => setHover(null);
    window.addEventListener('scroll', hide, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', hide, { capture: true });
  }, [hover]);

  const { min, max, bestByColumn } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    const best = new Map<string, number>();
    for (const byColumn of cells.values()) {
      for (const [column, stats] of byColumn) {
        lo = Math.min(lo, stats.mean);
        hi = Math.max(hi, stats.mean);
        best.set(column, Math.max(best.get(column) ?? -Infinity, stats.mean));
      }
    }
    return { min: Number.isFinite(lo) ? lo : 0, max: Number.isFinite(hi) ? hi : 1, bestByColumn: best };
  }, [cells]);

  const span = Math.max(max - min, 1e-6);
  const visibleRows = rows.filter((row) => (cells.get(row.key)?.size ?? 0) > 0);
  const crumbs = groups.parent.id ? [...ancestorsOf(groups.parent), groups.parent] : [groups.parent];

  // The tooltip is position: fixed (viewport coordinates) so the table's scroll box can't clip it.
  // It opens below the cell when the cell sits near the top of the viewport.
  const showTooltip = (event: React.MouseEvent | React.FocusEvent, row: HeatmapRow, columnLabel: string, stats: ScoreStats) => {
    const cell = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const below = cell.top < 120;
    setHover({ row, columnLabel, stats, x: cell.left + cell.width / 2, y: below ? cell.bottom : cell.top, below });
  };

  if (visibleRows.length === 0 || groups.columns.length === 0) {
    return <p className={styles.empty}>No results fall under these plant groups with the current filters.</p>;
  }

  return (
    <div className={styles.root}>
      <div className={styles.topRow}>
        <nav className={styles.crumbs} aria-label="Plant group breadcrumb">
          {crumbs.map((node, index) => {
            const label = node.id ? node.label : rootLabel;
            const last = index === crumbs.length - 1;
            return (
              <span key={node.id || 'root'} className={styles.crumbItem}>
                {index > 0 && <span aria-hidden="true">›</span>}
                {last ? (
                  <strong>{label}</strong>
                ) : (
                  <button type="button" className={styles.crumbLink} onClick={() => onSelectNode(node.id)}>
                    {label}
                  </button>
                )}
              </span>
            );
          })}
          <span className={styles.levelNote}>
            · columns are {groups.level.toLowerCase()}
            {groups.level.endsWith('s') ? '' : 's'}; click one to drill in
          </span>
        </nav>
        <div className={styles.legend} aria-hidden="true">
          <span>{min.toFixed(2)}</span>
          <span
            className={styles.legendRamp}
            style={{
              background: `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1]
                .map((t) => sequentialGreen(t, colorMode).fill)
                .join(', ')})`,
            }}
          />
          <span>{max.toFixed(2)}</span>
          <span className={styles.legendLabel}>mean {metricLabel}</span>
          <span className={styles.legendLowN} />
          <span className={styles.legendLabel}>fewer than {LOW_N} datasets</span>
        </div>
      </div>

      <div className={styles.tableWrap} onMouseLeave={() => setHover(null)} onScroll={() => setHover(null)}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>
            Mean {metricLabel} per model and plant group. Each cell averages the model's scores over the benchmarked
            datasets in that group.
          </caption>
          <thead>
            <tr>
              <th scope="col" className={styles.rowHeaderCol}>
                Model
              </th>
              {groups.columns.map((column) => {
                const clickable = column.id !== '__other__';
                return (
                  <th key={column.id} scope="col" className={styles.colHeader}>
                    {clickable ? (
                      <button
                        type="button"
                        className={styles.colButton}
                        onClick={() => onSelectNode(column.id)}
                        title={column.drillable ? `Break ${column.label} down further` : `Filter to ${column.label}`}
                      >
                        <span className={styles.colLabel}>{column.label}</span>
                        <span className={styles.colCount}>
                          {column.datasets.size} dataset{column.datasets.size === 1 ? '' : 's'}
                          {column.drillable ? ' ›' : ''}
                        </span>
                      </button>
                    ) : (
                      <span className={styles.colStatic}>
                        <span className={styles.colLabel}>{column.label}</span>
                        <span className={styles.colCount}>{column.datasets.size} datasets</span>
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const byColumn = cells.get(row.key)!;
              return (
                <tr key={row.key}>
                  <th scope="row" className={styles.rowHeader} title={row.label}>
                    <span className={styles.rowLabel}>{row.label}</span>
                    {row.tag && <span className={styles.rowTag}>{row.tag}</span>}
                  </th>
                  {groups.columns.map((column) => {
                    const stats = byColumn.get(column.id);
                    if (!stats) {
                      return (
                        <td key={column.id} className={styles.emptyCell}>
                          <span aria-label="no results">–</span>
                        </td>
                      );
                    }
                    const { fill, text } = sequentialGreen((stats.mean - min) / span, colorMode);
                    const isBest = bestByColumn.get(column.id) === stats.mean && visibleRows.length > 1;
                    const lowN = stats.count < LOW_N;
                    return (
                      <td
                        key={column.id}
                        tabIndex={0}
                        className={`${styles.cell} ${isBest ? styles.bestCell : ''} ${lowN ? styles.lowNCell : ''}`}
                        style={{ background: fill, color: text }}
                        onMouseEnter={(event) => showTooltip(event, row, column.label, stats)}
                        onFocus={(event) => showTooltip(event, row, column.label, stats)}
                        onBlur={() => setHover(null)}
                        aria-label={`${row.label}, ${column.label}: mean ${metricLabel} ${stats.mean.toFixed(3)} over ${stats.count} dataset${stats.count === 1 ? '' : 's'}${isBest ? ', best in group' : ''}`}
                      >
                        {stats.mean.toFixed(2)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {hover && (
          <div
            className={`${styles.tooltip} ${hover.below ? styles.tooltipBelow : ''}`}
            style={{ left: hover.x, top: hover.y }}
            role="tooltip"
          >
            <strong>{hover.row.label}</strong>
            {hover.row.tag ? ` · ${hover.row.tag}` : ''}
            <div className={styles.tooltipMuted}>{hover.columnLabel}</div>
            <div>
              Mean {metricLabel}: <strong>{hover.stats.mean.toFixed(3)}</strong>
            </div>
            <div className={styles.tooltipMuted}>
              {hover.stats.count} dataset{hover.stats.count === 1 ? '' : 's'}
              {hover.stats.count > 1
                ? ` · median ${hover.stats.median.toFixed(3)} · range ${hover.stats.min.toFixed(2)}–${hover.stats.max.toFixed(2)}`
                : ''}
            </div>
          </div>
        )}
      </div>
      <p className={styles.footnote}>
        Outlined cell = best in its column. Rows are sorted by overall mean; a model can score well overall and still
        trail in your group.
      </p>
    </div>
  );
}
