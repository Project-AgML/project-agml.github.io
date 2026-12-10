import { useMemo, useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { useHistory, useLocation } from '@docusaurus/router';
import { useGlobalPerformance } from '../../lib/performance';
import {
	TASK_BOARDS,
	formatCount,
	itemsFor,
	rankEntries,
	useBenchmarkIndex,
	useBenchmarkResults,
} from '../../lib/agmlBench';
import type { BenchmarkResults, BenchmarkVersionInfo } from '../../lib/agmlBench';
import { BenchmarkVersionBadge } from '../../components/BenchmarkVersionBadge';
import styles from './index.module.css';

type Tab = 'full' | 'subsampled' | 'heldout';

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

function useTab(): [Tab, (t: Tab) => void] {
	const location = useLocation();
	const history = useHistory();
	const params = new URLSearchParams(location.search);
	const raw = params.get('tab');
	const tab: Tab = raw === 'subsampled' || raw === 'heldout' || raw === 'full' ? raw : 'full';
	const set = (t: Tab) => {
		const next = new URLSearchParams(location.search);
		next.set('tab', t);
		history.replace({ search: next.toString() });
	};
	return [tab, set];
}

function TaskCard({
	badge,
	scope,
	title,
	summary,
	description,
	stats,
	leader,
	to,
	tone = 'green',
}: {
	badge: string;
	scope: string;
	title: string;
	summary: string;
	description: string;
	stats: string;
	leader?: string | null;
	to: string;
	tone?: 'green' | 'teal' | 'blue' | 'pink';
}) {
	const [open, setOpen] = useState(false);
	return (
		<div className={styles.card}>
			<div className={styles.cardTags}>
				<span className={styles.taskTag} data-tone={tone}>
					{badge}
				</span>
				<span className={styles.methodTag}>Zero-shot</span>
				<span className={styles.scopeTag}>{scope}</span>
			</div>
			<h3 className={styles.cardTitle}>
				<Link to={to} className={styles.cardTitleLink}>
					{title}
				</Link>
			</h3>
			<p className={styles.cardText}>{summary}</p>
			<button
				type="button"
				className={styles.detailsToggle}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{open ? 'Hide details' : 'Details'} <span className={open ? styles.chevronOpen : styles.chevron}>▾</span>
			</button>
			{open && (
				<div className={styles.details}>
					<p>{description}</p>
					{leader && <p className={styles.cardLeader}>{leader}</p>}
				</div>
			)}
			<div className={styles.cardFoot}>
				<span className={styles.cardStats}>{stats}</span>
				<Link to={to} className={styles.cardCta}>
					Open leaderboard →
				</Link>
			</div>
		</div>
	);
}

function FullDatasetTab() {
	const { data: records, loading } = useGlobalPerformance();
	const byTask = useMemo(() => {
		const out = new Map<string, { models: Set<string>; datasets: Set<string> }>();
		for (const r of records) {
			const t = r.machine_learning_task ?? 'other';
			const v = out.get(t) ?? { models: new Set(), datasets: new Set() };
			v.models.add(r.model);
			v.datasets.add(r.dataset);
			out.set(t, v);
		}
		return out;
	}, [records]);
	const cards = [
		{ key: 'object_detection', badge: 'Object Detection', title: 'Object Detection', tone: 'teal' as const,
		  summary: 'Every image of each AgML detection dataset.',
		  text: 'Compare zero-shot object detection models evaluated across entire AgML detection datasets.' },
		{ key: 'image_classification', badge: 'Image Classification', title: 'Image Classification', tone: 'green' as const,
		  summary: 'Every image of each AgML classification dataset.',
		  text: 'Compare zero-shot image classification models evaluated across entire AgML classification datasets.' },
	];
	if (loading) return <p className={styles.muted}>Loading…</p>;
	return (
		<div className={styles.grid}>
			{cards.map((c) => {
				const v = byTask.get(c.key);
				return (
					<TaskCard
						key={c.key}
						badge={c.badge}
						scope="Full datasets"
						title={c.title}
						summary={c.summary}
						description={c.text}
						stats={`${v?.models.size ?? 0} models · ${v?.datasets.size ?? 0} datasets`}
						to="/leaderboard"
						tone={c.tone}
					/>
				);
			})}
		</div>
	);
}

const BOARD_TONES = { classification: 'green', detection: 'teal', segmentation: 'blue', vqa: 'pink' } as const;

function leaderLine(data: BenchmarkResults, column: string, label: string): string | null {
	const { models } = rankEntries(data.entries, column);
	const top = models[0];
	if (!top || top.cells[column]?.mean == null) return null;
	return `Best on ${label}: ${top.label} · ${top.cells[column].mean!.toFixed(1)}%`;
}

function SubsampledTab({ versions, repo }: { versions: BenchmarkVersionInfo[]; repo: string }) {
	const location = useLocation();
	const history = useHistory();
	const subsampled = versions.filter((v) => v.kind === 'subsampled' && v.status !== 'planned');
	const wanted = new URLSearchParams(location.search).get('version');
	const current = subsampled.find((v) => v.name === wanted) ?? subsampled.find((v) => v.status === 'current') ?? subsampled[0];
	const { data, loading, error } = useBenchmarkResults(current?.file ?? null);
	const select = (name: string) => {
		const next = new URLSearchParams(location.search);
		next.set('version', name);
		history.replace({ search: next.toString() });
	};
	if (!current) return <p className={styles.muted}>No subsampled benchmark has been published yet.</p>;
	if (loading) return <p className={styles.muted}>Loading…</p>;
	if (error || !data) return <p className={styles.muted}>Could not load {current.file}.</p>;
	const nModels = data.entries.filter((e) => e.kind === 'model').length;
	return (
		<div className={styles.stack}>
			<BenchmarkVersionBadge meta={data.benchmark} versions={versions} selected={current.name} onSelect={select} />
			<p className={styles.versionSummary}>
				{current.summary} New versions (more datasets, harder subsets, a new judge) get a new name; earlier
				versions and their scores stay listed here. See the <Link href={repo}>agml-bench repository</Link> for
				the changelog.
			</p>
			<div className={styles.grid}>
				{TASK_BOARDS.map((board) => {
					const lead = board.columns[board.key === 'classification' ? 2 : 0];
					const label = board.key === 'classification' ? 'open-ended' : board.badge;
					return (
						<TaskCard
							key={board.key}
							badge={board.label}
							scope={data.benchmark.name}
							title={board.label}
							summary={board.summary}
							description={board.description}
							leader={leaderLine(data, lead, label)}
							stats={`${nModels} models · ${board.datasetCount(data.benchmark)} datasets · ${formatCount(itemsFor(data.benchmark, board))} ${board.key === 'vqa' ? 'questions' : 'images'}`}
							to={`/benchmarks/subsampled?version=${encodeURIComponent(data.benchmark.name)}&task=${board.key}`}
							tone={BOARD_TONES[board.key as keyof typeof BOARD_TONES]}
						/>
					);
				})}
			</div>
		</div>
	);
}

function HeldOutTab() {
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
	return (
		<Layout title="Benchmarks" description="AgML model benchmarks: full-dataset, subsampled (agml-bench) and held-out.">
			<main className={styles.page}>
				<div className={styles.container}>
					<header className={styles.header}>
						<div>
							<h1 className={styles.title}>AgML Benchmarks</h1>
							<p className={styles.subtitle}>
								Select a benchmark category to explore model leaderboards on AgML datasets.
							</p>
						</div>
						<div className={styles.tabs} role="tablist" aria-label="Benchmark category">
							{TABS.map((t) => (
								<button
									key={t.key}
									type="button"
									role="tab"
									aria-selected={tab === t.key}
									className={tab === t.key ? `${styles.tab} ${styles.tabActive}` : styles.tab}
									onClick={() => setTab(t.key)}
								>
									{t.label}
									{t.soon && <span className={styles.soon}>soon</span>}
								</button>
							))}
						</div>
					</header>
					<p className={styles.intro}>{TAB_INTRO[tab]}</p>
					{tab === 'full' && <FullDatasetTab />}
					{tab === 'subsampled' &&
						(index ? (
							<SubsampledTab versions={index.versions} repo={index.repo} />
						) : (
							<p className={styles.muted}>Loading…</p>
						))}
					{tab === 'heldout' && <HeldOutTab />}
				</div>
			</main>
		</Layout>
	);
}
