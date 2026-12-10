import { useDeferredValue, useMemo, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { useGlobalPerformance } from '../../lib/performance';
import {
	TASK_BOARDS,
	formatCount,
	itemsFor,
	rankEntries,
	useAllBenchmarkResults,
	useBenchmarkIndex,
} from '../../lib/agmlBench';
import type { BenchmarkResults, BenchmarkVersionInfo } from '../../lib/agmlBench';
import { BenchmarkVersionBadge } from '../../components/BenchmarkVersionBadge';
import lb from '../leaderboard/index.module.css';
import styles from './index.module.css';

type Tab = 'full' | 'subsampled' | 'heldout';
type Tone = 'green' | 'teal' | 'blue' | 'pink';

const TABS: { key: Tab; label: string; soon?: boolean }[] = [
	{ key: 'full', label: 'Full-Dataset' },
	{ key: 'subsampled', label: 'Subsampled' },
	{ key: 'heldout', label: 'Held-Out', soon: true },
];

const TAB_INTRO: Record<Tab, string> = {
	full: 'Models evaluated on every image of each benchmarked AgML dataset.',
	subsampled:
		'Vision-language models on a frozen, versioned sample of every eligible AgML dataset, built and scored with agml-bench. Scores are comparable only within one benchmark version.',
	heldout: 'Benchmarks on images that are not publicly released, so results cannot come from training on the test set.',
};

const TASK_LABELS: Record<string, string> = {
	classification: 'Classification',
	detection: 'Detection',
	segmentation: 'Segmentation',
	vqa: 'VQA',
};

const TONES: Record<string, Tone> = { classification: 'green', detection: 'teal', segmentation: 'blue', vqa: 'pink' };

/* One card on the hub: a leaderboard for one task in one benchmark (version). */
interface CardSpec {
	id: string;
	task: string; // classification | detection | segmentation | vqa
	badge: string;
	scope: string;
	version: string | null;
	status: string | null;
	title: string;
	summary: string;
	description: string;
	stats: string;
	leader?: string | null;
	to: string;
}

function useTab(): [Tab, (t: Tab) => void] {
	const location = useLocation();
	const history = useHistory();
	const raw = new URLSearchParams(location.search).get('tab');
	const tab: Tab = raw === 'subsampled' || raw === 'heldout' || raw === 'full' ? raw : 'full';
	const set = (t: Tab) => {
		const next = new URLSearchParams(location.search);
		next.set('tab', t);
		history.replace({ search: next.toString() });
	};
	return [tab, set];
}

function CheckboxFilterGroup({
	label,
	options,
	selected,
	onToggle,
	formatOption = (v: string) => v,
}: {
	label: string;
	options: string[];
	selected: string[];
	onToggle: (value: string) => void;
	formatOption?: (value: string) => string;
}) {
	if (!options.length) return null;
	return (
		<div className={lb.filterGroup}>
			<p className={lb.filterGroupLabel}>{label}</p>
			<div className={lb.filterGroupOptions}>
				{options.map((o) => (
					<label key={o} className={lb.checkboxRow}>
						<input type="checkbox" className={lb.checkbox} checked={selected.includes(o)} onChange={() => onToggle(o)} />
						<span>{formatOption(o)}</span>
					</label>
				))}
			</div>
		</div>
	);
}

function TaskCard({ card }: { card: CardSpec }) {
	const [open, setOpen] = useState(false);
	return (
		<div className={styles.card}>
			<div className={styles.cardTags}>
				<span className={styles.taskTag} data-tone={TONES[card.task]}>
					{card.badge}
				</span>
				<span className={styles.methodTag}>Zero-shot</span>
				<span className={styles.scopeTag}>{card.scope}</span>
			</div>
			<h3 className={styles.cardTitle}>
				<Link to={card.to} className={styles.cardTitleLink}>
					{card.title}
				</Link>
			</h3>
			<p className={styles.cardText}>{card.summary}</p>
			<button type="button" className={styles.detailsToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
				{open ? 'Hide details' : 'Details'} <span className={open ? styles.chevronOpen : styles.chevron}>▾</span>
			</button>
			{open && (
				<div className={styles.details}>
					<p>{card.description}</p>
					{card.leader && <p className={styles.cardLeader}>{card.leader}</p>}
				</div>
			)}
			<div className={styles.cardFoot}>
				<span className={styles.cardStats}>{card.stats}</span>
				<Link to={card.to} className={styles.cardCta}>
					Open leaderboard →
				</Link>
			</div>
		</div>
	);
}

function leaderLine(data: BenchmarkResults, column: string, label: string): string | null {
	const top = rankEntries(data.entries, column).models[0];
	if (!top || top.cells[column]?.mean == null) return null;
	return `Best on ${label}: ${top.label} · ${top.cells[column].mean!.toFixed(1)}%`;
}

function useFullDatasetCards(): { cards: CardSpec[]; loading: boolean } {
	const { data: records, loading } = useGlobalPerformance();
	const cards = useMemo(() => {
		const byTask = new Map<string, { models: Set<string>; datasets: Set<string> }>();
		for (const r of records) {
			const t = r.machine_learning_task ?? 'other';
			const v = byTask.get(t) ?? { models: new Set(), datasets: new Set() };
			v.models.add(r.model);
			v.datasets.add(r.dataset);
			byTask.set(t, v);
		}
		const defs = [
			{ key: 'image_classification', task: 'classification', title: 'Image Classification',
			  summary: 'Every image of each AgML classification dataset.',
			  text: 'Compare zero-shot image classification models evaluated across entire AgML classification datasets.' },
			{ key: 'object_detection', task: 'detection', title: 'Object Detection',
			  summary: 'Every image of each AgML detection dataset.',
			  text: 'Compare zero-shot object detection models evaluated across entire AgML detection datasets.' },
		];
		return defs.map((d) => {
			const v = byTask.get(d.key);
			return {
				id: `full-${d.task}`, task: d.task, badge: d.title, scope: 'Full datasets', version: null, status: null,
				title: d.title, summary: d.summary, description: d.text,
				stats: `${v?.models.size ?? 0} models · ${v?.datasets.size ?? 0} datasets`, to: `/leaderboard?task=${d.key}`,
			};
		});
	}, [records]);
	return { cards, loading };
}

function subsampledCards(versions: BenchmarkVersionInfo[], results: Record<string, BenchmarkResults>): CardSpec[] {
	const out: CardSpec[] = [];
	for (const v of versions) {
		const data = results[v.file];
		if (!data) continue;
		const nModels = data.entries.filter((e) => e.kind === 'model').length;
		for (const board of TASK_BOARDS) {
			const lead = board.columns[board.key === 'classification' ? 2 : 0];
			out.push({
				id: `${v.name}-${board.key}`, task: board.key, badge: board.label, scope: v.name, version: v.name,
				status: v.status, title: board.label, summary: board.summary, description: board.description,
				leader: leaderLine(data, lead, board.key === 'classification' ? 'open-ended' : board.badge),
				stats: `${nModels} models · ${board.datasetCount(data.benchmark)} datasets · ${formatCount(itemsFor(data.benchmark, board))} ${board.key === 'vqa' ? 'questions' : 'images'}`,
				to: `/benchmarks/subsampled?version=${encodeURIComponent(v.name)}&task=${board.key}`,
			});
		}
	}
	return out;
}

function HeldOut() {
	return (
		<div className={styles.placeholder}>
			<span className={styles.scopeTag}>Planned</span>
			<h3 className={styles.cardTitle}>Held-out benchmarks</h3>
			<p className={styles.cardText}>
				The full-dataset and subsampled benchmarks use public AgML images, which a model may have seen during
				training. Held-out benchmarks will score models on images that are not publicly released, for a more
				reliable comparison. They will be versioned the same way as the subsampled benchmarks, so scores stay
				tied to one fixed set of images.
			</p>
			<p className={styles.cardText}>
				Until then, see <Link to="/docs/benchmarks#contamination">what we know about contamination</Link> in the
				current versions.
			</p>
		</div>
	);
}

export default function BenchmarksPage() {
	const [tab, setTab] = useTab();
	const { data: index } = useBenchmarkIndex();
	const versions = useMemo(() => (index?.versions ?? []).filter((v) => v.kind === 'subsampled' && v.status !== 'planned'), [index]);
	const { data: results, loading: loadingSub } = useAllBenchmarkResults(versions.map((v) => v.file));
	const { cards: fullCards, loading: loadingFull } = useFullDatasetCards();

	const [search, setSearch] = useState('');
	const q = useDeferredValue(search.trim().toLowerCase());
	const [tasks, setTasks] = useState<string[]>([]);
	const [pickedVersions, setPickedVersions] = useState<string[]>([]);
	const toggle = (setter: (u: (c: string[]) => string[]) => void, v: string) =>
		setter((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v]));

	const all = tab === 'full' ? fullCards : tab === 'subsampled' ? subsampledCards(versions, results) : [];
	const cards = all.filter(
		(c) =>
			(!tasks.length || tasks.includes(c.task)) &&
			(!pickedVersions.length || (c.version && pickedVersions.includes(c.version))) &&
			(!q || `${c.title} ${c.summary} ${c.scope}`.toLowerCase().includes(q)),
	);
	const taskOptions = Object.keys(TASK_LABELS).filter((t) => all.some((c) => c.task === t));
	const versionOptions = [...new Set(all.map((c) => c.version).filter((v): v is string => !!v))];
	const hasFilters = tasks.length + pickedVersions.length > 0 || search !== '';
	const clear = () => {
		setTasks([]);
		setPickedVersions([]);
		setSearch('');
	};
	const shownVersions = versions.filter((v) => cards.some((c) => c.version === v.name));
	const loading = tab === 'full' ? loadingFull : tab === 'subsampled' ? !index || loadingSub : false;

	return (
		<Layout title="Benchmarks" description="AgML model benchmarks: full-dataset, subsampled (agml-bench) and held-out.">
			<div className={lb.page}>
				<div className={lb.toolbar}>
					<input
						type="search"
						placeholder="search benchmarks..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className={lb.searchInput}
					/>
					<div className={lb.toolbarRight}>
						<span className={lb.resultCount}>
							{cards.length} {cards.length === 1 ? 'leaderboard' : 'leaderboards'}
						</span>
						{hasFilters && (
							<button type="button" className={lb.clearButton} onClick={clear}>
								Clear filters
							</button>
						)}
					</div>
				</div>
				<div className={lb.body}>
					<aside className={lb.sidebar}>
						<CheckboxFilterGroup
							label="CV Task"
							options={taskOptions}
							selected={tasks}
							onToggle={(v) => toggle(setTasks, v)}
							formatOption={(v) => TASK_LABELS[v] ?? v}
						/>
						<CheckboxFilterGroup
							label="Benchmark version"
							options={versionOptions}
							selected={pickedVersions}
							onToggle={(v) => toggle(setPickedVersions, v)}
						/>
					</aside>
					<section className={lb.results}>
						<header className={styles.header}>
							<div>
								<h1 className={styles.title}>AgML Benchmarks</h1>
								<p className={styles.subtitle}>Select a benchmark category to explore model leaderboards on AgML datasets.</p>
							</div>
							<div className={styles.tabs} role="tablist" aria-label="Benchmark category">
								{TABS.map((t) => (
									<button
										key={t.key}
										type="button"
										role="tab"
										aria-selected={tab === t.key}
										className={tab === t.key ? `${styles.tab} ${styles.tabActive}` : styles.tab}
										onClick={() => {
											clear();
											setTab(t.key);
										}}
									>
										{t.label}
										{t.soon && <span className={styles.soon}>soon</span>}
									</button>
								))}
							</div>
						</header>
						<p className={styles.intro}>{TAB_INTRO[tab]}</p>
						{tab === 'heldout' ? (
							<HeldOut />
						) : loading ? (
							<p className={lb.status}>Loading…</p>
						) : (
							<div className={styles.stack}>
								{tab === 'subsampled' &&
									shownVersions.map((v) => (
										<BenchmarkVersionBadge key={v.name} meta={results[v.file].benchmark} versions={index?.versions} />
									))}
								{cards.length === 0 ? (
									<p className={lb.status}>No leaderboards match the current filters.</p>
								) : (
									<div className={styles.grid}>
										{cards.map((c) => (
											<TaskCard key={c.id} card={c} />
										))}
									</div>
								)}
							</div>
						)}
					</section>
				</div>
			</div>
		</Layout>
	);
}
