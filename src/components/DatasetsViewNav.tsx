import Link from '@docusaurus/Link';
import styles from './DatasetsViewNav.module.css';

export type DatasetsView = 'search' | 'explore' | 'quality';

const VIEWS: { key: DatasetsView; label: string; to: string; hint: string }[] = [
	{ key: 'search', label: 'Search', to: '/datasets', hint: 'Search and filter every dataset' },
	{ key: 'explore', label: 'Taxonomy & map', to: '/datasets/explore', hint: 'Browse by plant role, crop group or botanical family, and by country' },
	{ key: 'quality', label: 'Quality', to: '/datasets/quality', hint: 'Structural quality, difficulty, diversity and annotation reliability' },
];

/* The three ways into the dataset catalog, shown at the top of each of their pages. */
export function DatasetsViewNav({ active, right }: { active: DatasetsView; right?: React.ReactNode }) {
	return (
		<div className={styles.bar}>
			<nav className={styles.views} aria-label="Dataset views">
				{VIEWS.map((v) => (
					<Link
						key={v.key}
						to={v.to}
						title={v.hint}
						className={`${styles.view} ${v.key === active ? styles.viewActive : ''}`}
						aria-current={v.key === active ? 'page' : undefined}
					>
						{v.label}
					</Link>
				))}
			</nav>
			{right && <div className={styles.right}>{right}</div>}
		</div>
	);
}
