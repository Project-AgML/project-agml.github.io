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
import lb from '../leaderboard/index.module.css';
import styles from './subsampled.module.css';
import { BenchmarkBoardHeader } from '../../components/BenchmarkBoardHeader';
import { agmlBenchBoardId, type BenchTask } from '../../lib/benchmarkCatalog';
import { FilterSidebar } from '../../components/FilterSidebar';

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

function RadioGroup({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: { value: string; label: string; meta?: string }[];
	value: string;
	onChange: (v: string) => void;
}) {
	return (
		<div className={lb.filterGroup}>
			<p className={lb.filterGroupLabel}>{label}</p>
			<div className={lb.filterGroupOptions}>
				{options.map((o) => (
					<label key={o.value} className={lb.checkboxRow}>
						<input
							type="radio"
							className={`${lb.checkbox} ${styles.radio}`}
							checked={value === o.value}
							onChange={() => onChange(o.value)}
						/>
						<span>{o.label}</span>
						{o.meta && <span className={styles.optionMeta}>{o.meta}</span>}
					</label>
				))}
			</div>
		</div>
	);
}

function CheckboxGroup({
	label,
	options,
	selected,
	onToggle,
}: {
	label: string;
	options: { value: string; label: string }[];
	selected: string[];
	onToggle: (v: string) => void;
}) {
	return (
		<div className={lb.filterGroup}>
			<p className={lb.filterGroupLabel}>{label}</p>
			<div className={lb.filterGroupOptions}>
				{options.map((o) => (
					<label key={o.value} className={lb.checkboxRow}>
						<input type="checkbox" className={lb.checkbox} checked={selected.includes(o.value)} onChange={() => onToggle(o.value)} />
						<span>{o.label}</span>
					</label>
				))}
			</div>
		</div>
	);
}

function SectionHeader({ title, right }: { title: string; right?: React.ReactNode }) {
	return (
		<div className={lb.matrixHeader}>
			<p className={lb.filterGroupLabel}>{title}</p>
			{right}
		</div>
	);
}

/* Horizontal bars, one per entry: mean over datasets with a 95% bootstrap CI whisker. Single hue for models,
   neutral hatching for reference rows (YOLO, chance), so color never carries identity; every value is also in the
   table below. */
function ScoreChart({ entries, column, board }: { entries: BenchEntry[]; column: string; board: TaskBoard }) {
	const { models, references } = rankEntries(entries, column);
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
			<div className={lb.selectorHeader}>
				<p className={lb.filterGroupLabel}>
					{board.metric} · {COLUMN_LABELS[column]}
				</p>
				<span className={lb.resultCount}>mean over datasets, 95% bootstrap CI</span>
			</div>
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
				{chance != null && (
					<p className={styles.chartNote}>
						<span className={styles.chanceSwatch} /> chance ({fmt(chance)}%). Hover a bar for its interval and
						replicates.
					</p>
				)}
			</div>
		</figure>
	);
}

function ScoreTable({ entries, board, sortColumn }: { entries: BenchEntry[]; board: TaskBoard; sortColumn: string }) {
	const { models, references } = rankEntries(entries, sortColumn);
	const best = Object.fromEntries(
		board.columns.map((c) => [c, Math.max(...models.map((e) => e.cells[c]?.mean ?? -Infinity))]),
	);
	const line = (e: BenchEntry, ref: boolean) => (
		<tr key={e.label} className={ref ? styles.refTr : undefined}>
			<td className={styles.nameCell}>
				<span className={styles.modelName}>{entryName(e)}</span>
				{e.model_id && <span className={styles.modelId}>{e.model_id}</span>}
			</td>
			{board.columns.map((c) => {
				const cell = e.cells[c];
				const isBest = !ref && models.length > 1 && cell?.mean != null && cell.mean === best[c];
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
		<div className={lb.tableWrap}>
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

function AgTaskTable({ data, entries, column, agTasks }: { data: BenchmarkResults; entries: BenchEntry[]; column: string; agTasks: string[] }) {
	const { models, references } = rankEntries(entries, column);
	const cols = data.ag_tasks.filter((a) => !agTasks.length || agTasks.includes(a.key));
	const best = Object.fromEntries(cols.map((a) => [a.key, Math.max(...models.map((e) => e.ag[`${column}|${a.key}`] ?? -Infinity))]));
	return (
		<div className={lb.tableWrap}>
			<table className={styles.table}>
				<thead>
					<tr>
						<th>Model</th>
						{cols.map((a) => (
							<th key={a.key} className={styles.num}>
								{a.label}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{[...models, ...references].map((e) => (
						<tr key={e.label} className={e.kind !== 'model' ? styles.refTr : undefined}>
							<td className={styles.nameCell}>
								<span className={styles.modelName}>{entryName(e)}</span>
							</td>
							{cols.map((a) => {
								const v = e.ag[`${column}|${a.key}`];
								const isBest = e.kind === 'model' && models.length > 1 && v != null && v === best[a.key];
								return (
									<td key={a.key} className={styles.num}>
										<span className={isBest ? styles.best : undefined}>{fmt(v)}</span>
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

function DatasetTable({ data, entries, column, agTasks }: { data: BenchmarkResults; entries: BenchEntry[]; column: string; agTasks: string[] }) {
	const [query, setQuery] = useState('');
	const q = useDeferredValue(query.trim().toLowerCase());
	const [sortBy, setSortBy] = useState<number | null>(null); // index into data.entries; null = dataset name
	const [page, setPage] = useState(0);
	const order = entries
		.map((e) => ({ e, i: data.entries.indexOf(e) }))
		.filter(({ e }) => e.cells[column]?.mean != null)
		.sort((a, b) => {
			const k = { model: 0, yolo: 1, chance: 2 } as const;
			return k[a.e.kind] - k[b.e.kind] || (b.e.cells[column].mean ?? 0) - (a.e.cells[column].mean ?? 0);
		});
	const rows = useMemo(() => {
		let r = data.datasets.filter((d) => d.column === column);
		if (q) r = r.filter((d) => d.dataset.toLowerCase().includes(q));
		if (agTasks.length) r = r.filter((d) => d.ag_task && agTasks.includes(d.ag_task));
		if (sortBy != null) r = [...r].sort((a, b) => (b.scores[sortBy] ?? -1) - (a.scores[sortBy] ?? -1));
		return r;
	}, [data, column, q, agTasks, sortBy]);
	const pages = Math.max(1, Math.ceil(rows.length / PAGE));
	const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
	return (
		<div className={styles.stack}>
			<div className={styles.filters}>
				<input
					type="search"
					className={lb.searchInput}
					placeholder="search datasets..."
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setPage(0);
					}}
				/>
				<span className={lb.resultCount}>
					{rows.length} datasets{sortBy != null ? ` · sorted by ${data.entries[sortBy].label}` : ''}
				</span>
			</div>
			<div className={lb.tableWrap}>
				<table className={`${styles.table} ${styles.dense}`}>
					<thead>
						<tr>
							<th>
								<button type="button" className={`${lb.sortHeader} ${sortBy == null ? lb.sortHeaderActive : ''}`} onClick={() => setSortBy(null)}>
									Dataset
								</button>
							</th>
							{order.map(({ e, i }) => (
								<th key={e.label} className={styles.num}>
									<button
										type="button"
										className={`${lb.sortHeader} ${styles.sortRight} ${sortBy === i ? lb.sortHeaderActive : ''}`}
										onClick={() => setSortBy(i)}
										title={`Sort by ${e.label}`}
									>
										{e.label}
									</button>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{shown.map((d) => {
							const top = Math.max(...order.filter(({ e }) => e.kind === 'model').map(({ i }) => d.scores[i] ?? -1));
							return (
								<tr key={d.dataset}>
									<td className={styles.nameCell}>
										<Link to={`/datasets?dataset=${encodeURIComponent(d.dataset)}`}>{d.dataset}</Link>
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
				<div className={lb.pagination}>
					<button type="button" className={lb.paginationButton} disabled={page === 0} onClick={() => setPage(page - 1)}>
						Previous
					</button>
					<span className={lb.paginationStatus}>
						Page {page + 1} of {pages}
					</span>
					<button type="button" className={lb.paginationButton} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
						Next
					</button>
				</div>
			)}
		</div>
	);
}

function Footnotes({ data }: { data: BenchmarkResults }) {
	const judge = data.benchmark.judge.model.split('/').pop();
	return (
		<section className={styles.footnotes}>
			<p>
				Each item is scored per run, averaged per dataset over the runs (generation seeds), and the score is the
				mean over datasets with a 95% bootstrap confidence interval over datasets. Open-ended answers are scored
				by {judge} with a fixed prompt (sha {data.benchmark.judge.prompt_sha}); † marks a model that is also the
				judge, so its open-ended scores are self-judged.
			</p>
			{data.entries
				.filter((e) => e.note)
				.map((e) => (
					<p key={e.label}>
						<strong>{e.label}.</strong> {e.note}
					</p>
				))}
			<p>
				Generated {data.generated.slice(0, 10)} with agml-bench {data.agml_bench_version ?? ''}. Reproduce or add a
				model: <Link to="/docs/benchmarks">Benchmarks guide</Link> · <Link href={data.benchmark.repo}>agml-bench</Link>.
			</p>
		</section>
	);
}

export default function SubsampledLeaderboardPage() {
	const { params, set } = useParams();
	const { data: index } = useBenchmarkIndex();
	const versions = (index?.versions ?? []).filter((v) => v.kind === 'subsampled' && v.status !== 'planned');
	const version = versions.find((v) => v.name === params.get('version')) ?? versions.find((v) => v.status === 'current');
	const { data, loading, error } = useBenchmarkResults(version?.file ?? null);
	const board = boardFor(params.get('task'));
	const column = board.columns.includes(params.get('format') ?? '') ? params.get('format')! : board.columns[0];

	const [search, setSearch] = useState('');
	const q = search.trim().toLowerCase();
	const [selected, setSelected] = useState<string[]>([]);
	const [agTasks, setAgTasks] = useState<string[]>([]);
	const [showRefs, setShowRefs] = useState(true);
	const toggle = (setter: (u: (c: string[]) => string[]) => void, v: string) =>
		setter((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v]));

	const models = data ? rankEntries(data.entries, column).models : [];
	const listed = models.filter((e) => !q || `${e.label} ${e.model_id ?? ''}`.toLowerCase().includes(q));
	const shown = data
		? data.entries.filter((e) => (e.kind === 'model' ? !selected.length || selected.includes(e.label) : showRefs))
		: [];
	const hasFilters = selected.length > 0 || agTasks.length > 0 || !showRefs || search !== '';
	const clear = () => {
		setSelected([]);
		setAgTasks([]);
		setShowRefs(true);
		setSearch('');
	};
	const isCls = board.key === 'classification';

	return (
		<Layout title={`${board.label} · Subsampled benchmark`} description="agml-bench leaderboard on a frozen benchmark version.">
			<div className={lb.page}>
				<BenchmarkBoardHeader
					task={board.key as BenchTask}
					activeId={agmlBenchBoardId(version?.name ?? '', board.key)}
					title={`Zero-Shot ${board.label} (agml-bench)`}
					tags={version && <span className={styles.tagMuted}>{version.name}</span>}
				/>
				<div className={lb.toolbar}>
					<input
						type="search"
						placeholder="search models..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className={lb.searchInput}
					/>
					<div className={lb.toolbarRight}>
						<span className={lb.resultCount}>
							{selected.length ? `${selected.length} of ${models.length}` : models.length} models
						</span>
						{hasFilters && (
							<button type="button" className={lb.clearButton} onClick={clear}>
								Clear filters
							</button>
						)}
					</div>
				</div>
				<div className={lb.body}>
					<FilterSidebar className={lb.sidebar}>
						{isCls && (
							<RadioGroup
								label="Question format"
								options={board.columns.map((c) => ({ value: c, label: COLUMN_LABELS[c] }))}
								value={column}
								onChange={(v) => set({ format: v })}
							/>
						)}
						<div className={lb.filterGroup}>
							<div className={styles.groupHead}>
								<p className={lb.filterGroupLabel}>Models</p>
								{selected.length > 0 && (
									<button type="button" className={lb.clearButton} onClick={() => setSelected([])}>
										Show all
									</button>
								)}
							</div>
							<div className={lb.filterGroupOptions}>
								{listed.length === 0 ? (
									<p className={lb.status}>No models match the search.</p>
								) : (
									listed.map((e) => (
										<label key={e.label} className={lb.checkboxRow} title={e.model_id ?? e.label}>
											<input
												type="checkbox"
												className={lb.checkbox}
												checked={selected.includes(e.label)}
												onChange={() => toggle(setSelected, e.label)}
											/>
											<span className={styles.optionName}>{entryName(e)}</span>
											<span className={styles.optionMeta}>{fmt(e.cells[column]?.mean)}</span>
										</label>
									))
								)}
							</div>
						</div>
						{isCls && data && (
							<CheckboxGroup
								label="Agricultural task"
								options={data.ag_tasks.map((a) => ({ value: a.key, label: a.label }))}
								selected={agTasks}
								onToggle={(v) => toggle(setAgTasks, v)}
							/>
						)}
						<CheckboxGroup
							label="Reference rows"
							options={[{ value: 'refs', label: 'YOLO11s and chance' }]}
							selected={showRefs ? ['refs'] : []}
							onToggle={() => setShowRefs(!showRefs)}
						/>
					</FilterSidebar>
					<section className={lb.results}>
						<p className={styles.subtitle}>{board.description}</p>
						{!index || loading ? (
							<p className={lb.status}>Loading…</p>
						) : error || !data ? (
							<p className={lb.status}>Could not load the benchmark results.</p>
						) : (
							<div className={styles.stack}>
								<BenchmarkVersionBadge meta={data.benchmark} versions={index.versions} compact />
								<p className={styles.scope}>
									{board.datasetCount(data.benchmark)} datasets · {formatCount(itemsFor(data.benchmark, board))}{' '}
									{board.key === 'vqa' ? 'questions' : 'images'}
									{isCls ? ', each asked in all three formats' : ''}
								</p>
									<div className={styles.main}>
										<ScoreChart entries={shown} column={column} board={board} />
										<div className={lb.matrixSection}>
											<SectionHeader title="Scores" right={<span className={lb.resultCount}>mean [95% CI]</span>} />
											<ScoreTable entries={shown} board={board} sortColumn={column} />
										</div>
										{isCls && (
											<div className={lb.matrixSection}>
												<SectionHeader title={`By agricultural task · ${COLUMN_LABELS[column]}`} />
												<AgTaskTable data={data} entries={shown} column={column} agTasks={agTasks} />
											</div>
										)}
										<div className={lb.matrixSection}>
											<SectionHeader title={`Per-dataset breakdown · ${COLUMN_LABELS[column]}`} />
											<DatasetTable key={column} data={data} entries={shown} column={column} agTasks={agTasks} />
										</div>
										<Footnotes data={data} />
									</div>
							</div>
						)}
					</section>
				</div>
			</div>
		</Layout>
	);
}
