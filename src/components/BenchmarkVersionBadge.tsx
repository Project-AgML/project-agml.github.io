import { useState } from 'react';
import Link from '@docusaurus/Link';
import type { BenchmarkMeta, BenchmarkVersionInfo } from '../lib/agmlBench';
import { formatCount, shortHash } from '../lib/agmlBench';
import styles from './BenchmarkVersionBadge.module.css';

/*
	Which benchmark version the scores on a page belong to. Scores are comparable only within one version
	(same name and hash = same images, items and judge), so every subsampled view shows this.
*/
export function BenchmarkVersionBadge({
	meta,
	versions,
	selected,
	onSelect,
	compact = false,
}: {
	meta: BenchmarkMeta;
	versions?: BenchmarkVersionInfo[];
	selected?: string;
	onSelect?: (name: string) => void;
	compact?: boolean;
}) {
	const [copied, setCopied] = useState(false);
	const info = versions?.find((v) => v.name === meta.name);
	const status = info?.status ?? 'current';
	const copy = () => {
		navigator.clipboard?.writeText(`pip install agml-bench\n${meta.pull}`).then(() => {
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		});
	};
	const choices = (versions ?? []).filter((v) => v.kind === 'subsampled' && v.status !== 'planned');
	return (
		<div className={compact ? `${styles.badge} ${styles.compact}` : styles.badge} aria-label="Benchmark version">
			<div className={styles.head}>
				<span className={styles.kicker}>Benchmark version</span>
				{choices.length > 1 && onSelect ? (
					<select className={styles.select} value={selected ?? meta.name} onChange={(e) => onSelect(e.target.value)}>
						{choices.map((v) => (
							<option key={v.name} value={v.name}>
								{v.name}
								{v.status === 'current' ? ' (current)' : ''}
							</option>
						))}
					</select>
				) : (
					<code className={styles.name}>{meta.name}</code>
				)}
				<span className={status === 'current' ? styles.statusCurrent : styles.statusOld}>{status}</span>
				<span className={styles.hash} title="Bundle hash: runs on the same name and hash used identical items">
					hash {shortHash(meta.hash)}
				</span>
			</div>
			<div className={styles.facts}>
				<span>
					<strong>{formatCount(meta.datasets.total)}</strong> datasets
				</span>
				<span>
					<strong>{formatCount(meta.images)}</strong> images
				</span>
				<span>
					<strong>{formatCount(meta.items.total)}</strong> items
				</span>
				<span>
					judge <code>{meta.judge.model.split('/').pop()}</code>
				</span>
				<span>frozen {meta.created.slice(0, 10)}</span>
			</div>
			{!compact && (
				<div className={styles.actions}>
					<Link className={styles.link} href={meta.repo}>
						agml-bench on GitHub ↗
					</Link>
					<Link className={styles.link} to="/docs/benchmarks">
						How versions work
					</Link>
					<button type="button" className={styles.copy} onClick={copy} title={meta.pull}>
						{copied ? 'Copied' : 'Copy pull command'}
					</button>
				</div>
			)}
		</div>
	);
}
