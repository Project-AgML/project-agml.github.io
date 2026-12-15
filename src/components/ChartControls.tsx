import type { ReactNode } from 'react';
import type { ChartMetric } from '../lib/benchmarkCharts';
import styles from './FewShotScalingChart.module.css';

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: T; label: ReactNode; title?: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.controlGroup}>
      <span className={styles.controlLabel}>{label}</span>
      <div className={styles.codeTabs} role="tablist" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={value === option.key}
            title={option.title}
            disabled={option.disabled}
            className={`${styles.codeTab} ${value === option.key ? styles.codeTabActive : ''}`}
            onClick={() => onChange(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// One row of chart controls shared by the zero-shot and few-shot charts: metric, comparison basis
// (shared datasets vs. every result), and view (overall vs. by plant group). `extra` slots in
// chart-specific controls such as the few-shot k picker.
export function ChartControls({
  metrics,
  metric,
  onMetric,
  sharedViable,
  sharedOnly,
  sharedCount,
  onShared,
  view,
  onView,
  viewLabels = { ranking: 'Overall', groups: 'By plant group' },
  extra,
}: {
  metrics: { key: ChartMetric; label: string }[];
  metric: ChartMetric;
  onMetric: (metric: ChartMetric) => void;
  sharedViable: boolean;
  sharedOnly: boolean;
  sharedCount: number;
  onShared: (shared: boolean) => void;
  view: 'ranking' | 'groups' | null;
  onView: (view: 'ranking' | 'groups') => void;
  viewLabels?: { ranking: string; groups: string };
  extra?: ReactNode;
}) {
  return (
    <div className={styles.controls}>
      {view != null && (
        <Segmented
          label="View"
          value={view}
          onChange={onView}
          options={[
            { key: 'ranking', label: viewLabels.ranking },
            { key: 'groups', label: viewLabels.groups, title: 'Mean score per model in each crop group, family or role' },
          ]}
        />
      )}
      <Segmented label="Metric" value={metric} onChange={onMetric} options={metrics} />
      <Segmented
        label="Compare on"
        value={sharedOnly ? 'shared' : 'all'}
        onChange={(value) => onShared(value === 'shared')}
        options={[
          {
            key: 'shared',
            label: sharedViable ? `Shared datasets (${sharedCount})` : 'Shared datasets',
            title: sharedViable
              ? 'Average every model over the same datasets, so the numbers are directly comparable'
              : 'The models here share too few datasets for a head-to-head comparison',
            disabled: !sharedViable,
          },
          { key: 'all', label: 'All results', title: "Average each model over every dataset it was evaluated on" },
        ]}
      />
      {extra}
    </div>
  );
}
