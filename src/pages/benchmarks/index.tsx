import { useDeferredValue, useMemo, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { useGlobalPerformance } from '../../lib/performance';
import type { GlobalPerformanceRecord } from '../../lib/performance';
import { LEADERBOARD_DEFINITIONS, summarizeLeaderboard } from '../../lib/leaderboards';
import { useAllBenchmarks } from '../../lib/benchmarks';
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

type Tab = 'full' | 'subsampled' | 'sampled' | 'datasets' | 'heldout';
type Tone = 'green' | 'teal' | 'blue' | 'pink';
type Variant = 'zero-shot' | 'fine-tuned';

const VARIANT_LABELS: Record<Variant, string> = { 'zero-shot': 'Zero-shot', 'fine-tuned': 'Fine-tuned' };
const INFERENCE_LABELS: Record<string, string> = { optimized: 'Optimized', 'not-optimized': 'Not optimized' };

const TABS: { key: Tab; label: string; soon?: boolean }[] = [
	{ key: 'full', label: 'Full-Dataset' },
	{ key: 'subsampled', label: 'Subsampled' },
	{ key: 'sampled', label: 'Sampled & Few-Shot' },
	{ key: 'datasets', label: 'Dataset Quality' },
	{ key: 'heldout', label: 'Held-Out', soon: true },
];

const TAB_INTRO: Record<Tab, string> = {
	full: 'Models evaluated on every image of each benchmarked AgML dataset.',
	subsampled:
		'Vision-language models on a frozen, versioned sample of every eligible AgML dataset, built and scored with agml-bench. Scores are comparable only within one benchmark version.',
	sampled:
		'A separate, in-house benchmarking setup, not agml-bench. Each dataset is scored on its own: models answer with that dataset\'s class names (zero-shot classification, F1) or draw its boxes (detection, F1 at IoU 0.5) on 10 stratified images per class (seed 42, one run). The few-shot boards fine-tune on k labelled images per class, or prompt with k cropped boxes, and score a disjoint 10-per-class holdout. The 500-image boards are an earlier protocol (up to 500 stratified images per dataset) kept separate from the 10-per-class ones. It also covers models agml-bench does not, such as CLIP/SigLIP, open-vocabulary detectors and fine-tuned heads. These boards are not frozen versions, and their scores are not comparable with the Subsampled tab.',
	datasets:
		'Not a model benchmark: how hard and how clean each AgML dataset is (structural quality, content difficulty, diversity and annotation reliability), to help read the model scores.',
	heldout: 'Benchmarks on images that are not publicly released, so results cannot come from training on the test set.',
};

const TASK_LABELS: Record<string, string> = {
	classification: 'Classification',
	detection: 'Detection',
	segmentation: 'Segmentation',
	vqa: 'VQA',
	quality: 'Dataset quality',
};

const TONES: Record<string, Tone> = { classification: 'green', detection: 'teal', segmentation: 'blue', vqa: 'pink', quality: 'blue' };

/* One card on the hub: a leaderboard for one task in one benchmark (version). */
interface CardSpec {
	id: string;
	task: string; // classification | detection | segmentation | vqa
	badge: string;
	scope: string;
	version: string | null;
	status: string | null;
	variant: Variant | null; // null: not a model leaderboard (dataset quality)
	optimized: boolean;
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
	const tab: Tab = raw === 'subsampled' || raw === 'sampled' || raw === 'datasets' || raw === 'heldout' || raw === 'full' ? raw : 'full';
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
				{card.variant && (
					<span className={styles.methodTag} data-variant={card.variant}>
						{VARIANT_LABELS[card.variant]}
					</span>
				)}
				{card.optimized && <span className={styles.optimizedTag}>Optimized</span>}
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
		const defs: Record<string, { task: string; title: string; summary: string; noun: string }> = {
			image_classification: { task: 'classification', title: 'Image Classification',
				summary: 'Every image of each AgML classification dataset.', noun: 'classification' },
			object_detection: { task: 'detection', title: 'Object Detection',
				summary: 'Every image of each AgML detection dataset.', noun: 'object detection' },
		};
		const groups = new Map<string, { key: string; variant: Variant; optimized: boolean; models: Set<string>; datasets: Set<string> }>();
		for (const r of records) {
			// Sampled and few-shot runs (sampling "10_per_class", "max_50", ...) have their own tab.
			if ((r.sampling || 'full').toLowerCase() !== 'full') continue;
			const key = r.machine_learning_task ?? '';
			if (!defs[key]) continue;
			const variant: Variant = r.variant === 'fine-tuned' ? 'fine-tuned' : 'zero-shot';
			const id = `${key}|${variant}|${r.optimized}`;
			const g = groups.get(id) ?? { key, variant, optimized: r.optimized, models: new Set(), datasets: new Set() };
			g.models.add(r.model);
			g.datasets.add(r.dataset);
			groups.set(id, g);
		}
		const order = Object.keys(defs);
		return [...groups.values()]
			.sort((x, y) => order.indexOf(x.key) - order.indexOf(y.key) || x.variant.localeCompare(y.variant) || Number(x.optimized) - Number(y.optimized))
			.map((g) => {
				const d = defs[g.key];
				const how = `${g.variant === 'fine-tuned' ? 'fine-tuned' : 'zero-shot'}${g.optimized ? ', inference-optimized' : ''}`;
				const params = new URLSearchParams({ task: g.key, variant: g.variant, optimized: g.optimized ? 'yes' : 'no' });
				return {
					id: `full-${g.key}-${g.variant}-${g.optimized}`, task: d.task, badge: d.title, scope: 'Full datasets',
					version: null, status: null, variant: g.variant, optimized: g.optimized, title: d.title, summary: d.summary,
					description: `Compare ${how} ${d.noun} models evaluated across entire AgML ${d.noun} datasets.`,
					stats: `${g.models.size} models · ${g.datasets.size} datasets`, to: `/leaderboard?${params}`,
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
				status: v.status, variant: 'zero-shot', optimized: false, title: board.label, summary: board.summary, description: board.description,
				leader: leaderLine(data, lead, board.key === 'classification' ? 'open-ended' : board.badge),
				stats: `${nModels} models · ${board.datasetCount(data.benchmark)} datasets · ${formatCount(itemsFor(data.benchmark, board))} ${board.key === 'vqa' ? 'questions' : 'images'}`,
				to: `/benchmarks/subsampled?version=${encodeURIComponent(v.name)}&task=${board.key}`,
			});
		}
	}
	return out;
}

const BADGE_TASK: Record<string, string> = { classification: 'classification', detection: 'detection', segmentation: 'segmentation' };

/* Cards for the in-house sampled and few-shot boards (src/lib/leaderboards.ts, group "sampled"). */
function sampledCards(records: GlobalPerformanceRecord[]): CardSpec[] {
	const out: CardSpec[] = [];
	for (const board of LEADERBOARD_DEFINITIONS) {
		if (board.group !== 'sampled' && board.group !== 'sampled_500') continue;
		const sum = summarizeLeaderboard(records, board);
		if (!sum.hasData) continue;
		out.push({
			id: board.id, task: BADGE_TASK[board.badgeKind] ?? 'classification', badge: board.badge, scope: board.scopeLabel,
			version: null, status: null, variant: board.match.variants?.[0] ?? 'zero-shot', optimized: false,
			title: board.title, summary: board.description, description: `${board.description} In-house AgML protocol, separate from agml-bench.`,
			stats: `${sum.modelCount} models · ${sum.datasetCount} datasets`, to: `/leaderboard?type=${encodeURIComponent(board.id)}`,
		});
	}
	return out;
}

function datasetQualityCards(count: number): CardSpec[] {
	if (!count) return [];
	return [{
		id: 'dataset-benchmarks', task: 'quality', badge: 'Dataset Quality', scope: 'AgML datasets', version: null, status: null,
		variant: null, optimized: false, title: 'Dataset Quality',
		summary: 'Structural quality, content difficulty, diversity and annotation reliability across AgML datasets.',
		description: 'Scores the datasets rather than the models: use it to judge how much a model score on a dataset can be trusted and how hard the dataset is.',
		stats: `${count} datasets · 4 quality axes`, to: '/leaderboard?type=dataset-benchmarks',
	}];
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
	const { data: perfRecords, loading: loadingPerf } = useGlobalPerformance();
	const { data: datasetBenchmarks, loading: loadingQuality } = useAllBenchmarks();

	const [search, setSearch] = useState('');
	const q = useDeferredValue(search.trim().toLowerCase());
	const [tasks, setTasks] = useState<string[]>([]);
	const [pickedVersions, setPickedVersions] = useState<string[]>([]);
	const [variants, setVariants] = useState<string[]>([]);
	const [inference, setInference] = useState<string[]>([]);
	const toggle = (setter: (u: (c: string[]) => string[]) => void, v: string) =>
		setter((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v]));

	const all =
		tab === 'full'
			? fullCards
			: tab === 'subsampled'
				? subsampledCards(versions, results)
				: tab === 'sampled'
					? sampledCards(perfRecords)
					: tab === 'datasets'
						? datasetQualityCards(Object.keys(datasetBenchmarks).length)
						: [];
	const cards = all.filter(
		(c) =>
			(!tasks.length || tasks.includes(c.task)) &&
			(!pickedVersions.length || (c.version && pickedVersions.includes(c.version))) &&
			(!variants.length || (c.variant != null && variants.includes(c.variant))) &&
			(!inference.length || inference.includes(c.optimized ? 'optimized' : 'not-optimized')) &&
			(!q || `${c.title} ${c.summary} ${c.scope}`.toLowerCase().includes(q)),
	);
	const taskOptions = Object.keys(TASK_LABELS).filter((t) => all.some((c) => c.task === t));
	const versionOptions = [...new Set(all.map((c) => c.version).filter((v): v is string => !!v))];
	const hasFilters = tasks.length + pickedVersions.length + variants.length + inference.length > 0 || search !== '';
	const clear = () => {
		setTasks([]);
		setPickedVersions([]);
		setVariants([]);
		setInference([]);
		setSearch('');
	};
	const shownVersions = versions.filter((v) => cards.some((c) => c.version === v.name));
	const loading =
		tab === 'full' ? loadingFull : tab === 'subsampled' ? !index || loadingSub : tab === 'sampled' ? loadingPerf : tab === 'datasets' ? loadingQuality : false;

	return (
		<Layout title="Benchmarks" description="AgML model benchmarks: full-dataset, subsampled (agml-bench), sampled and few-shot, dataset quality and held-out.">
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
						<CheckboxFilterGroup
							label="Training"
							options={Object.keys(VARIANT_LABELS)}
							selected={variants}
							onToggle={(v) => toggle(setVariants, v)}
							formatOption={(v) => `${VARIANT_LABELS[v as Variant]} (${all.filter((c) => c.variant === v).length})`}
						/>
						<CheckboxFilterGroup
							label="Inference"
							options={Object.keys(INFERENCE_LABELS)}
							selected={inference}
							onToggle={(v) => toggle(setInference, v)}
							formatOption={(v) => `${INFERENCE_LABELS[v]} (${all.filter((c) => c.optimized === (v === 'optimized')).length})`}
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
