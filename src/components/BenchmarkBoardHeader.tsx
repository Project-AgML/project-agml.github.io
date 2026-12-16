import type { ReactNode } from 'react';
import Link from '@docusaurus/Link';
import { benchTaskLabel, methodFamily, useBenchmarkBoards, type BenchTask } from '../lib/benchmarkCatalog';
import styles from './BenchmarkBoardHeader.module.css';

/*
	Header shared by every leaderboard page (full-dataset, agml-bench, sampled, few-shot): a breadcrumb
	back to the task on /benchmarks, the board title, and a switcher between the evaluation methods
	available for the same task. Scores are not comparable across methods, so the switcher says so.
*/
export function BenchmarkBoardHeader({
	task,
	activeId,
	title,
	tags,
}: {
	task: BenchTask;
	activeId: string;
	title: string;
	tags?: ReactNode;
}) {
	const { boards } = useBenchmarkBoards();
	const siblings = boards.filter((b) => b.task === task);
	const active = siblings.find((b) => b.id === activeId);

	return (
		<div className={styles.bar}>
			<div className={styles.crumbs}>
				<Link to="/benchmarks" className={styles.crumbLink}>
					Benchmarks
				</Link>
				<span className={styles.divider} aria-hidden="true">
					/
				</span>
				<Link to={`/benchmarks#${task}`} className={styles.crumbLink}>
					{benchTaskLabel(task)}
				</Link>
				<span className={styles.divider} aria-hidden="true">
					/
				</span>
				<h1 className={styles.title}>{title}</h1>
				{tags}
			</div>
			{siblings.length > 1 && (
				<div className={styles.methods}>
					<span className={styles.methodsLabel}>Method</span>
					<nav className={styles.pills} aria-label={`${benchTaskLabel(task)} evaluation methods`}>
						{siblings.map((b) => (
							<Link
								key={b.id}
								to={b.to}
								title={methodFamily(b.family).description}
								className={`${styles.pill} ${b.id === activeId ? styles.pillActive : ''}`}
								aria-current={b.id === activeId ? 'page' : undefined}
							>
								{b.method}
							</Link>
						))}
					</nav>
					<span className={styles.hint}>Scores are not comparable across methods.</span>
				</div>
			)}
			{active && <p className={styles.methodNote}>{methodFamily(active.family).description}</p>}
		</div>
	);
}
