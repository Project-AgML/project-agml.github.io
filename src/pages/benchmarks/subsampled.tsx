import { useDeferredValue, useMemo, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import {
	COLUMN_LABELS,
	TASK_BOARDS,
	boardFor,
	formatCount,
	itemsFor,
	rankEntries,
	useBenchmarkIndex,
	useBenchmarkResults,
} from '../../lib/agmlBench';
import type { BenchEntry, BenchmarkResults, Cell, TaskBoard } from '../../lib/agmlBench';
import { BenchmarkVersionBadge } from '../../components/BenchmarkVersionBadge';
import styles from './subsampled.module.css';

const PAGE = 25;

function fmt(v: number | null | undefined, digits = 1): string {
	return v == null ? '–' : v.toFixed(digits);
}

function entryName(e: BenchEntry): string {
	return e.self_judged ? `${e.label} †` : e.label;
}

function useParams() {
	const location = useLocation();
	const history = useHistory();
	const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
	const set = (changes: Record<string, string | null>) => {
		const next = new URLSearchParams(location.search);
		for (const [k, v] of Object.entries(changes)) {
			if (v == null) next.delete(k);
			else next.set(k, v);
		}
		history.replace({ search: next.toString() });
	};
	return { params, set };
}

/* Horizontal bars, one per entry: mean over datasets with a 95% bootstrap CI whisker. Single hue for models,
   neutral for reference rows (YOLO, chance), so color never carries identity; every value is also in the table. */
function ScoreChart({ data, column, board }: { data: BenchmarkResults; column: string; board: TaskBoard }) {
	const { models, references } = rankEntries(data.entries, column);
	const [hover, setHover] = useState<{ e: BenchEntry; c: Cell; y: number } | null>(null);
	const chance = references.find((e) => e.kind === 'chance')?.cells[column]?.mean ?? null;
	const row = (e: BenchEntry, i: number, ref: boolean) => {
		const c = e.cells[column];
		if (!c || c.mean == null) return null;
		return (
			<div
				key={e.label}
				className={ref ? `${styles.barRow} ${styles.refRow}` : styles.barRow}
				onMouseEnter={(ev) => setHover({ e, c, y: (ev.currentTarget as HTMLElement).offsetTop })}
				onMouseLeave={() => setHover(null)}
			>
				<span className={styles.rank}>{ref ? '' : i + 1}</span>
				<span className={styles.barLabel} title={e.model_id ?? e.method}>
					{entryName(e)}
				</span>
				<span className={styles.track}>
					<span className={ref ? `${styles.bar} ${styles.barRef}` : styles.bar} style={{ width: `${c.mean}%` }} />
					{c.lo != null && c.hi != null && (
						<span className={styles.whisker} style={{ left: `${c.lo}%`, width: `${Math.max(c.hi - c.lo, 0.4)}%` }} />
					)}
					{chance != null && !ref && <span className={styles.chanceLine} style={{ left: `${chance}%` }} />}
				</span>
				<span className={styles.barValue}>{fmt(c.mean)}</span>
			</div>
		);
	};
	return (
		<figure className={styles.chart}>
			<figcaption className={styles.chartTitle}>
				{board.metric}, {COLUMN_LABELS[column]}: mean over {models[0]?.cells[column]?.datasets ?? 0} datasets with
				95% bootstrap CI
			</figcaption>
			<div className={styles.bars} onMouseLeave={() => setHover(null)}>
				{models.map((e, i) => row(e, i, false))}
				{references.length > 0 && <div className={styles.refDivider}>Reference rows</div>}
				{references.map((e, i) => row(e, i, true))}
				<div className={styles.axis}>
					<span />
					<span />
					<span className={styles.axisTicks}>
						{[0, 25, 50, 75, 100].map((t) => (
							<span key={t} style={{ left: `${t}%` }}>
								{t}
							</span>
						))}
					</span>
					<span />
				</div>
				{hover && (
					<div className={styles.tooltip} style={{ top: hover.y + 30 }}>
						<strong>{entryName(hover.e)}</strong>
						<span>
							{fmt(hover.c.mean)}% · 95% CI [{fmt(hover.c.lo)}, {fmt(hover.c.hi)}]
						</span>
						<span>
							{hover.c.datasets} datasets · {hover.e.replicates} {hover.e.kind === 'yolo' ? 'training subsets' : 'seeds'}
						</span>
						{hover.e.model_id && <code>{hover.e.model_id}</code>}
					</div>
				)}
			</div>
			{chance != null && (
				<p className={styles.chartNote}>
					<span className={styles.chanceSwatch} /> chance ({fmt(chance)}%). Hover a bar for its interval and
					replicates.
				</p>
			)}
		</figure>
	);
}

function ScoreTable({ data, board, sortColumn }: { data: BenchmarkResults; board: TaskBoard; sortColumn: string }) {
	const { models, references } = rankEntries(data.entries, sortColumn);
	const best = Object.fromEntries(
		board.columns.map((c) => [c, Math.max(...models.map((e) => e.cells[c]?.mean ?? -Infinity))]),
	);
	const line = (e: BenchEntry, ref: boolean) => (
		<tr key={e.label} className={ref ? styles.refTr : undefined}>
			<td className={styles.nameCell}>
				{entryName(e)}
				{e.model_id && <span className={styles.modelId}>{e.model_id}</span>}
			</td>
			{board.columns.map((c) => {
				const cell = e.cells[c];
				const isBest = !ref && cell?.mean != null && cell.mean === best[c];
				return (
					<td key={c} className={styles.num}>
						<span className={isBest ? styles.best : undefined}>{fmt(cell?.mean)}</span>
						{cell?.lo != null && (
							<span className={styles.ci}>
								[{fmt(cell.lo)}, {fmt(cell.hi)}]
							</span>
						)}
					</td>
				);
			})}
			<td className={styles.numMuted}>{e.replicates}</td>
		</tr>
	);
	return (
		<div className={styles.tableWrap}>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Model</th>
						{board.columns.map((c) => (
							<th key={c} className={styles.num}>
								{COLUMN_LABELS[c]}
							</th>
						))}
						<th className={styles.num} title="Generation seeds (YOLO: training subsets) averaged per dataset">
							Runs
						</th>
					</tr>
				</thead>
				<tbody>
					{models.map((e) => line(e, false))}
					{references.map((e) => line(e, true))}
				</tbody>
			</table>
		</div>
	);
}

function AgTaskTable({ data, column }: { data: BenchmarkResults; column: string }) {
	const { models, references } = rankEntries(data.entries, column);
	const rows = [...models, ...references];
	const best = Object.fromEntries(
		data.ag_tasks.map((a) => [a.key, Math.max(...models.map((e) => e.ag[`${column}|${a.key}`] ?? -Infinity))]),
	);
	return (
		<div className={styles.tableWrap}>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Model</th>
						{data.ag_tasks.map((a) => (
							<th key={a.key} className={styles.num}>
								{a.label}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((e) => (
						<tr key={e.label} className={e.kind !== 'model' ? styles.refTr : undefined}>
							<td className={styles.nameCell}>{entryName(e)}</td>
							{data.ag_tasks.map((a) => {
								const v = e.ag[`${column}|${a.key}`];
								return (
									<td key={a.key} className={styles.num}>
										<span className={e.kind === 'model' && v != null && v === best[a.key] ? styles.best : undefined}>
											{fmt(v)}
										</span>
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function DatasetTable({ data, column }: { data: BenchmarkResults; column: string }) {
	const [query, setQuery] = useState('');
	const q = useDeferredValue(query.trim().toLowerCase());
	const [agTask, setAgTask] = useState('');
	const [sortBy, setSortBy] = useState<number | null>(null); // entry index, null = dataset name
	const [page, setPage] = useState(0);
	const order = data.entries
		.map((e, i) => ({ e, i }))
		.filter(({ e }) => e.cells[column]?.mean != null)
		.sort((a, b) => {
			const k = { model: 0, yolo: 1, chance: 2 } as const;
			return k[a.e.kind] - k[b.e.kind] || (b.e.cells[column].mean ?? 0) - (a.e.cells[column].mean ?? 0);
		});
	const rows = useMemo(() => {
		let r = data.datasets.filter((d) => d.column === column);
		if (q) r = r.filter((d) => d.dataset.toLowerCase().includes(q));
		if (agTask) r = r.filter((d) => d.ag_task === agTask);
		if (sortBy != null) r = [...r].sort((a, b) => (b.scores[sortBy] ?? -1) - (a.scores[sortBy] ?? -1));
		return r;
	}, [data, column, q, agTask, sortBy]);
	const pages = Math.max(1, Math.ceil(rows.length / PAGE));
	const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
	const isCls = ['mcqa_across', 'mcqa_within', 'oeq'].includes(column);
	return (
		<div className={styles.stack}>
			<div className={styles.filters}>
				<input
					className={styles.search}
					placeholder="Search datasets…"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setPage(0);
					}}
				/>
				{isCls && (
					<select
						className={styles.selectInput}
						value={agTask}
						onChange={(e) => {
							setAgTask(e.target.value);
							setPage(0);
						}}
					>
						<option value="">All agricultural tasks</option>
						{data.ag_tasks.map((a) => (
							<option key={a.key} value={a.key}>
								{a.label}
							</option>
						))}
					</select>
				)}
				<span className={styles.count}>
					{rows.length} datasets{sortBy != null ? ` · sorted by ${data.entries[sortBy].label}` : ''}
				</span>
			</div>
			<div className={styles.tableWrap}>
				<table className={`${styles.table} ${styles.dense}`}>
					<thead>
						<tr>
							<th>
								<button type="button" className={styles.sortButton} onClick={() => setSortBy(null)}>
									Dataset{sortBy == null ? ' ↓' : ''}
								</button>
							</th>
							{order.map(({ e, i }) => (
								<th key={e.label} className={styles.num}>
									<button
										type="button"
										className={styles.sortButton}
										onClick={() => setSortBy(i)}
										title={`Sort by ${e.label}`}
									>
										{e.label}
										{sortBy === i ? ' ↓' : ''}
									</button>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{shown.map((d) => {
							const modelScores = order.filter(({ e }) => e.kind === 'model').map(({ i }) => d.scores[i] ?? -1);
							const top = Math.max(...modelScores);
							return (
								<tr key={d.dataset}>
									<td className={styles.nameCell}>
										<Link to={`/datasets?q=${encodeURIComponent(d.dataset)}`}>{d.dataset}</Link>
										{d.ag_task && <span className={styles.modelId}>{d.ag_task.replace('_', ' ')}</span>}
									</td>
									{order.map(({ e, i }) => (
										<td key={e.label} className={e.kind === 'model' ? styles.num : styles.numMuted}>
											<span className={e.kind === 'model' && d.scores[i] === top && top > 0 ? styles.best : undefined}>
												{fmt(d.scores[i])}
											</span>
										</td>
									))}
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
			{pages > 1 && (
				<div className={styles.pager}>
					<button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
						← Previous
					</button>
					<span>
						Page {page + 1} of {pages}
					</span>
					<button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
						Next →
					</button>
				</div>
			)}
		</div>
	);
}

function Footnotes({ data }: { data: BenchmarkResults }) {
	const judge = data.benchmark.judge.model.split('/').pop();
	const refs = data.entries.filter((e) => e.note);
	return (
		<section className={styles.footnotes}>
			<p>
				Each item is scored per run, averaged per dataset over the runs (generation seeds), and the score is the
				mean over datasets with a 95% bootstrap confidence interval over datasets. Open-ended answers are scored
				by {judge} with a fixed prompt (sha {data.benchmark.judge.prompt_sha}); † marks a model that is also the
				judge, so its open-ended scores are self-judged.
			</p>
			{refs.map((e) => (
				<p key={e.label}>
					<strong>{e.label}.</strong> {e.note}
				</p>
			))}
			<p>
				Generated {data.generated.slice(0, 10)} with agml-bench {data.agml_bench_version ?? ''}. Reproduce or add a
				model: <Link to="/docs/benchmarks">Benchmarks guide</Link> ·{' '}
				<Link href={data.benchmark.repo}>agml-bench</Link>.
			</p>
		</section>
	);
}

export default function SubsampledLeaderboardPage() {
	const { params, set } = useParams();
	const { data: index } = useBenchmarkIndex();
	const versions = index?.versions ?? [];
	const subsampled = versions.filter((v) => v.kind === 'subsampled' && v.status !== 'planned');
	const version = subsampled.find((v) => v.name === params.get('version')) ?? subsampled.find((v) => v.status === 'current');
	const { data, loading, error } = useBenchmarkResults(version?.file ?? null);
	const board = boardFor(params.get('task'));
	const column = board.columns.includes(params.get('format') ?? '') ? params.get('format')! : board.columns[0];

	return (
		<Layout title={`${board.label} · Subsampled benchmark`} description="agml-bench leaderboard on a frozen benchmark version.">
			<main className={styles.page}>
				<div className={styles.container}>
					<Link to="/benchmarks?tab=subsampled" className={styles.back}>
						← All benchmarks
					</Link>
					<header className={styles.header}>
						<div>
							<div className={styles.tags}>
								<span className={styles.tag}>Zero-shot</span>
								<span className={styles.tagMuted}>Subsampled</span>
							</div>
							<h1 className={styles.title}>{board.label}</h1>
							<p className={styles.subtitle}>{board.description}</p>
						</div>
					</header>
					<nav className={styles.pills} aria-label="Task">
						{TASK_BOARDS.map((b) => (
							<button
								key={b.key}
								type="button"
								className={b.key === board.key ? `${styles.pill} ${styles.pillActive}` : styles.pill}
								onClick={() => set({ task: b.key, format: null })}
							>
								{b.badge}
							</button>
						))}
					</nav>
					{!index || loading ? (
						<p className={styles.muted}>Loading…</p>
					) : error || !data ? (
						<p className={styles.muted}>Could not load the benchmark results.</p>
					) : (
						<div className={styles.stack}>
							<BenchmarkVersionBadge
								meta={data.benchmark}
								versions={versions}
								selected={version?.name}
								onSelect={(name) => set({ version: name })}
							/>
							<p className={styles.scope}>
								{board.datasetCount(data.benchmark)} datasets ·{' '}
								{formatCount(itemsFor(data.benchmark, board))} {board.key === 'vqa' ? 'questions' : 'images'}
								{board.key === 'classification' ? ', each asked in all three formats' : ''}
							</p>
							{board.columns.length > 1 && (
								<div className={styles.segmented} role="tablist" aria-label="Question format">
									{board.columns.map((c) => (
										<button
											key={c}
											type="button"
											role="tab"
											aria-selected={c === column}
											className={c === column ? `${styles.seg} ${styles.segActive}` : styles.seg}
											onClick={() => set({ format: c })}
										>
											{COLUMN_LABELS[c]}
										</button>
									))}
								</div>
							)}
							<ScoreChart data={data} column={column} board={board} />
							<h2 className={styles.h2}>Scores</h2>
							<ScoreTable data={data} board={board} sortColumn={column} />
							{board.key === 'classification' && (
								<>
									<h2 className={styles.h2}>By agricultural task · {COLUMN_LABELS[column]}</h2>
									<AgTaskTable data={data} column={column} />
								</>
							)}
							<h2 className={styles.h2}>By dataset · {COLUMN_LABELS[column]}</h2>
							<DatasetTable key={column} data={data} column={column} />
							<Footnotes data={data} />
						</div>
					)}
				</div>
			</main>
		</Layout>
	);
}
