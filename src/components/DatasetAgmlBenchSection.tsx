import Link from '@docusaurus/Link';
import { COLUMN_LABELS, useBenchmarkIndex, useBenchmarkResults } from '../lib/agmlBench';
import modalStyles from './DatasetMetadataModal.module.css';
import styles from './DatasetAgmlBenchSection.module.css';

const COLUMN_TASK: Record<string, string> = {
	mcqa_across: 'classification',
	mcqa_within: 'classification',
	oeq: 'classification',
	detection: 'detection',
	segmentation: 'segmentation',
	itt: 'vqa',
};

/*
	agml-bench scores for one dataset in the current benchmark version (dataset modal). The per-dataset
	rows of the version's export hold one score per entry, in the order of `entries`.
*/
export function DatasetAgmlBenchSection({ datasetName }: { datasetName: string }) {
	const { data: index } = useBenchmarkIndex();
	const version = index?.versions.find((v) => v.kind === 'subsampled' && v.status === 'current') ?? null;
	const { data } = useBenchmarkResults(version?.file ?? null);
	if (!version || !data) return null;

	const rows = data.datasets.filter((d) => d.dataset === datasetName);
	if (rows.length === 0) return null;

	const columns = rows.map((r) => r.column);
	const task = COLUMN_TASK[columns[0]] ?? 'classification';
	const entries = data.entries
		.map((e, i) => ({ e, scores: rows.map((r) => r.scores[i] ?? null) }))
		.filter(({ scores }) => scores.some((s) => s != null))
		.sort((a, b) => {
			// models first, ranked on the first column; YOLO and chance reference rows last
			if ((a.e.kind === 'model') !== (b.e.kind === 'model')) return a.e.kind === 'model' ? -1 : 1;
			return (b.scores[0] ?? -1) - (a.scores[0] ?? -1);
		});
	const best = columns.map((_, c) => Math.max(...entries.filter(({ e }) => e.kind === 'model').map(({ scores }) => scores[c] ?? -1)));

	return (
		<section className={modalStyles.section}>
			<h3 className={modalStyles.sectionTitle}>agml-bench · {version.name}</h3>
			<p className={styles.note}>
				Zero-shot vision-language models on a frozen sample of this dataset ({data.benchmark.name}). Scores in %.{' '}
				<Link to={`/benchmarks/subsampled?version=${encodeURIComponent(version.name)}&task=${task}`}>Open the full leaderboard →</Link>
			</p>
			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Model</th>
							{columns.map((c) => (
								<th key={c} className={styles.num}>
									{COLUMN_LABELS[c] ?? c}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{entries.map(({ e, scores }) => (
							<tr key={e.label} className={e.kind === 'model' ? undefined : styles.reference}>
								<td title={e.model_id ?? undefined}>{e.label}</td>
								{scores.map((s, c) => (
									<td key={columns[c]} className={`${styles.num} ${e.kind === 'model' && s != null && s === best[c] ? styles.best : ''}`}>
										{s == null ? '—' : s.toFixed(1)}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}
