import { useEffect, useMemo, useRef, useState } from 'react';
import styles from './MultiSelectDropdown.module.css';

export function MultiSelectDropdown({
	label,
	options,
	selected,
	onToggle,
	formatOption,
	counts,
}: {
	label: string;
	options: string[];
	selected: string[];
	onToggle: (value: string) => void;
	formatOption?: (value: string) => string;
	counts?: Record<string, number>;
}) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const rootRef = useRef<HTMLDivElement | null>(null);
	const format = formatOption ?? ((value: string) => value);
	const searchable = options.length > 10;

	useEffect(() => {
		if (!open) {
			setQuery('');
			return;
		}
		const handlePointerDown = (event: MouseEvent) => {
			if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
				setOpen(false);
			}
		};
		document.addEventListener('mousedown', handlePointerDown);
		return () => document.removeEventListener('mousedown', handlePointerDown);
	}, [open]);

	const visibleOptions = useMemo(() => {
		const trimmed = query.trim().toLowerCase();
		if (!trimmed) return options;
		return options.filter((opt) => {
			const formatted = format(opt).toLowerCase();
			return formatted.includes(trimmed) || opt.toLowerCase().includes(trimmed);
		});
	}, [options, query, format]);

	return (
		<div ref={rootRef} className={`${styles.dropdown} ${open ? styles.dropdownOpen : ''}`} data-dropdown={label}>
			<label className={styles.dropdownLabel}>{label}</label>
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				aria-expanded={open}
				className={styles.dropdownTrigger}
			>
				<span>
					{selected.length === 0
						? 'All'
						: selected.length === 1
							? format(selected[0])
							: `${selected.length} selected`}
				</span>
				<span className={styles.dropdownChevron} aria-hidden>
					▾
				</span>
			</button>
			{open && (
				<div className={styles.dropdownMenu} role="listbox" aria-multiselectable="true">
					{searchable && (
						<input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder={`Filter ${label.toLowerCase()}…`}
							className={styles.dropdownSearch}
							autoFocus
						/>
					)}
					{visibleOptions.length === 0 && <div className={styles.dropdownEmpty}>No matching options</div>}
					{visibleOptions.map((option) => {
						const isSelected = selected.includes(option);
						const count = counts?.[option];
						return (
							<button
								key={option}
								type="button"
								className={`${styles.dropdownOption} ${isSelected ? styles.dropdownOptionSelected : ''}`}
								onClick={() => onToggle(option)}
							>
								<span className={styles.dropdownCheckbox} aria-hidden>
									{isSelected ? '✓' : ''}
								</span>
								<span className={styles.dropdownOptionLabel}>{format(option)}</span>
								{count != null && <span className={styles.dropdownCount}>{count}</span>}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}
