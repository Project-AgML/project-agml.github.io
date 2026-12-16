import { useEffect, useMemo } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import { Redirect, useLocation } from '@docusaurus/router';
import useBrokenLinks from '@docusaurus/useBrokenLinks';
import { useGlobalPerformance } from '../../lib/performance';
import { useAllBenchmarkResults, useBenchmarkIndex } from '../../lib/agmlBench';
import { BenchmarkVersionBadge } from '../../components/BenchmarkVersionBadge';
import {
	BENCH_TASKS,
	METHOD_FAMILIES,
	agmlBenchBoards,
	fullBoards,
	sampledBoards,
	sortBoards,
	type BoardLink,
} from '../../lib/benchmarkCatalog';
import styles from './index.module.css';

/*
	/benchmarks: every model leaderboard, grouped by CV task. Within a task each card is one evaluation
	method (full dataset, agml-bench, 10 per class, 500 images, few-shot); a leaderboard page switches
	between the methods of its task. Dataset quality lives under Datasets (/datasets/quality).
*/

function BoardCard({ board }: { board: BoardLink }) {
	return (
		<Link to={board.to} className={styles.card}>
			<div className={styles.cardTags}>
				<span className={styles.methodTag} data-variant={board.training}>
					{board.training === 'fine-tuned' ? 'Fine-tuned' : 'Zero-shot'}
				</span>
				{board.optimized && <span className={styles.optimizedTag}>Optimized</span>}
			</div>
			<h3 className={styles.cardTitle}>{board.method}</h3>
			<p className={styles.cardText}>{board.summary}</p>
			{board.leader && <p className={styles.cardLeader}>{board.leader}</p>}
			<div className={styles.cardFoot}>
				<span className={styles.cardStats}>{board.stats ?? ''}</span>
				<span className={styles.cardCta}>Open leaderboard →</span>
			</div>
		</Link>
	);
}

export default function BenchmarksPage() {
	const location = useLocation();
	// Leaderboard pages link to /benchmarks#<task>; register the section ids for the build's anchor check.
	const brokenLinks = useBrokenLinks();
	for (const t of BENCH_TASKS) brokenLinks.collectAnchor(t.key);
	const { data: index } = useBenchmarkIndex();
	const versions = useMemo(() => (index?.versions ?? []).filter((v) => v.kind === 'subsampled' && v.status !== 'planned'), [index]);
	const { data: results, loading: loadingSub } = useAllBenchmarkResults(versions.map((v) => v.file));
	const { data: records, loading: loadingPerf } = useGlobalPerformance();
	const loading = loadingPerf || !index || loadingSub;

	const boards = useMemo(
		() => sortBoards([...fullBoards(records), ...agmlBenchBoards(versions, results), ...sampledBoards(records)]),
		[records, versions, results],
	);
	// Every task section is rendered from the start (so /benchmarks#detection resolves in the static HTML);
	// a task with no boards is dropped once the results have loaded.
	const tasks = BENCH_TASKS.map((t) => ({ ...t, boards: boards.filter((b) => b.task === t.key) })).filter(
		(t) => loading || t.boards.length > 0,
	);

	// Sections render after the data loads, so scroll to #task once they exist.
	useEffect(() => {
		if (loading || !location.hash) return;
		document.getElementById(location.hash.slice(1))?.scrollIntoView();
	}, [loading, location.hash]);

	// The old Dataset Quality tab moved to Datasets.
	if (new URLSearchParams(location.search).get('tab') === 'datasets') return <Redirect to="/datasets/quality" />;

	return (
		<Layout title="Benchmarks" description="AgML model leaderboards by task: full-dataset, agml-bench, sampled and few-shot.">
			<div className={styles.pageBg}>
			<main className={styles.page}>
				<header className={styles.header}>
					<h1 className={styles.title}>AgML Benchmarks</h1>
					<p className={styles.subtitle}>
						Model leaderboards on AgML datasets. Pick a task, then an evaluation method. Scores are only comparable
						within one method.
					</p>
					<nav className={styles.jump} aria-label="Tasks">
						{tasks.map((t) => (
							<a key={t.key} href={`#${t.key}`} className={styles.jumpLink}>
								{t.label}
								{!loading && <span className={styles.jumpCount}>{t.boards.length}</span>}
							</a>
						))}
					</nav>
				</header>

				<details className={styles.methods}>
					<summary className={styles.methodsSummary}>How the evaluation methods differ</summary>
					<dl className={styles.methodsList}>
						{METHOD_FAMILIES.map((m) => (
							<div key={m.key} className={styles.methodRow}>
								<dt>{m.label}</dt>
								<dd>{m.description}</dd>
							</div>
						))}
					</dl>
					<p className={styles.methodsMore}>
						More in the <Link to="/docs/benchmarks">Benchmarks guide</Link>.
					</p>
				</details>

				{tasks.map((t) => (
					<section key={t.key} id={t.key} className={styles.taskSection}>
						<div className={styles.taskHead}>
							<h2 className={styles.taskTitle}>{t.label}</h2>
							<p className={styles.taskBlurb}>{t.blurb}</p>
						</div>
						{loading ? (
							<p className={styles.status}>Loading…</p>
						) : (
							<div className={styles.grid}>
								{t.boards.map((b) => (
									<BoardCard key={b.id} board={b} />
								))}
							</div>
						)}
					</section>
				))}

				<section className={styles.footerGrid}>
					{versions.map((v) =>
						results[v.file] ? <BenchmarkVersionBadge key={v.name} meta={results[v.file].benchmark} versions={index?.versions} /> : null,
					)}
					<div className={styles.placeholder}>
						<span className={styles.scopeTag}>Planned</span>
						<h3 className={styles.placeholderTitle}>Held-out benchmarks</h3>
						<p className={styles.cardText}>
							Every board above uses public AgML images, which a model may have seen during training. Held-out
							benchmarks will score models on images that are not publicly released. See{' '}
							<Link to="/docs/benchmarks#contamination">what we know about contamination</Link>.
						</p>
					</div>
					<div className={styles.placeholder}>
						<span className={styles.scopeTag}>Datasets</span>
						<h3 className={styles.placeholderTitle}>Looking for dataset difficulty?</h3>
						<p className={styles.cardText}>
							Structural quality, content difficulty, diversity and annotation reliability for each dataset are under{' '}
							<Link to="/datasets/quality">Datasets → Quality</Link>.
						</p>
					</div>
				</section>
			</main>
			</div>
		</Layout>
	);
}
