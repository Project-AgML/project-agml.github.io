import { useState, type ReactNode } from 'react';
import styles from './FilterSidebar.module.css';

/*
	The filter sidebar of the search and leaderboard pages. On wide screens it is always shown; on narrow
	screens it collapses behind a "Filters" button so results are not pushed below every filter.
*/
export function FilterSidebar({ className, children, label = 'Filters' }: { className?: string; children: ReactNode; label?: string }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" className={styles.toggle} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
				<span>{label}</span>
				<span aria-hidden="true">{open ? '▴' : '▾'}</span>
			</button>
			<aside className={`${className ?? ''} ${open ? '' : styles.collapsed}`}>{children}</aside>
		</>
	);
}
