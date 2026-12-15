/*
	Subsampled (and, later, held-out) benchmark results from agml-bench
	(https://github.com/Project-AgML/agml-bench).

	static/data/benchmarks/index.json lists the benchmark versions; each version has one JSON file written by
	`agml-bench eval export-site` (aggregate scores only: macro mean over datasets with a 95% bootstrap CI per task
	and format, per agricultural task, and per dataset). Scores are only comparable within one version: the
	version name and hash identify the exact items.
*/
import { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

export type BenchmarkKind = 'subsampled' | 'heldout';

export interface BenchmarkVersionInfo {
	name: string;
	kind: BenchmarkKind;
	status: 'current' | 'superseded' | 'planned';
	file: string;
	title: string;
	summary: string;
}

export interface BenchmarkIndex {
	repo: string;
	versions: BenchmarkVersionInfo[];
}

export interface Cell {
	mean: number | null;
	lo: number | null;
	hi: number | null;
	datasets: number;
}

export type EntryKind = 'model' | 'yolo' | 'chance';

export interface BenchEntry {
	label: string;
	kind: EntryKind;
	method: string;
	model_id: string | null;
	replicates: number;
	settings: Record<string, string | number | boolean>;
	judge: string | null;
	self_judged: boolean;
	verified: string;
	note: string | null;
	cells: Record<string, Cell>;
	ag: Record<string, number | null>;
	vqa_formats: Record<string, number | null>;
}

export interface BenchDatasetRow {
	column: string;
	dataset: string;
	ag_task: string | null;
	scores: (number | null)[];
}

export interface BenchmarkMeta {
	name: string;
	hash: string;
	description: string;
	created: string;
	kind: string;
	base: { name: string; hash: string } | null;
	datasets: Record<string, number>;
	samples: number;
	images: number;
	items: Record<string, number>;
	judge: { model: string; prompt_sha: string };
	repo: string;
	pull: string;
}

export interface BenchmarkResults {
	schema: number;
	generated: string;
	agml_bench_version: string | null;
	benchmark: BenchmarkMeta;
	columns: { key: string; label: string }[];
	ag_tasks: { key: string; label: string }[];
	formats: { key: string; label: string }[];
	entries: BenchEntry[];
	datasets: BenchDatasetRow[];
}

/* The leaderboards of one benchmark version: one per CV task (classification has three formats). */
export interface TaskBoard {
	key: string;
	label: string;
	badge: string;
	columns: string[]; // result columns shown on this board
	datasetCount: (b: BenchmarkMeta) => number;
	summary: string; // one line for cards
	description: string;
	metric: string;
}

export const TASK_BOARDS: TaskBoard[] = [
	{
		key: 'classification',
		summary: 'Multiple-choice and open-ended questions about each image.',
		label: 'Image Classification',
		badge: 'Classification',
		columns: ['mcqa_across', 'mcqa_within', 'oeq'],
		datasetCount: (b) => b.datasets.classification ?? 0,
		description:
			'Every image asked three ways: multiple choice with distractors from other datasets (MCQA across) or the same dataset (MCQA within), and open-ended (OEQ, scored by an LLM judge).',
		metric: 'Accuracy (%)',
	},
	{
		key: 'detection',
		summary: 'A box and label for every instance.',
		label: 'Object Detection',
		badge: 'Detection',
		columns: ['detection'],
		datasetCount: (b) => b.datasets.detection ?? 0,
		description: 'The model returns a box and label for every instance it finds. An image scores TP / (TP + FP + FN), with a match at IoU ≥ 0.5 and the same label.',
		metric: 'Localization accuracy (%)',
	},
	{
		key: 'segmentation',
		summary: 'Mask regions localized as boxes.',
		label: 'Semantic Segmentation',
		badge: 'Segmentation',
		columns: ['segmentation'],
		datasetCount: (b) => b.datasets.segmentation ?? 0,
		description: 'Ground-truth masks become one box per connected region, and the model is scored like detection (boxes, IoU ≥ 0.5).',
		metric: 'Localization accuracy (%)',
	},
	{
		key: 'vqa',
		summary: "Questions from AgML's own VQA datasets.",
		label: 'Visual Question Answering',
		badge: 'VQA',
		columns: ['itt'],
		datasetCount: (b) => b.datasets.image_text_to_text ?? 0,
		description:
			"Each AgML VQA dataset's own questions: multiple choice, yes/no and numeric answers are graded exactly, open-ended ones by the LLM judge.",
		metric: 'Accuracy (%)',
	},
];

export const COLUMN_LABELS: Record<string, string> = {
	mcqa_across: 'MCQA across',
	mcqa_within: 'MCQA within',
	oeq: 'OEQ (judged)',
	itt: 'VQA',
	detection: 'Detection',
	segmentation: 'Segmentation',
};

export function boardFor(key: string | null | undefined): TaskBoard {
	return TASK_BOARDS.find((b) => b.key === key) ?? TASK_BOARDS[0];
}

export function itemsFor(b: BenchmarkMeta, board: TaskBoard): number {
	const prefix = board.key === 'vqa' ? 'image_text_to_text/' : `${board.key}/`;
	const counts = Object.entries(b.items).filter(([k]) => k.startsWith(prefix));
	// classification items are counted once per format; report images asked, not items x formats
	if (board.key === 'classification') return counts.length ? counts[0][1] : 0;
	return counts.reduce((sum, [, v]) => sum + v, 0);
}

export function formatCount(n: number): string {
	return n.toLocaleString('en-US');
}

export function shortHash(hash: string): string {
	return hash.slice(0, 8);
}

function useJson<T>(path: string | null): { data: T | null; loading: boolean; error: Error | null } {
	const url = useBaseUrl(path ?? '/');
	const [state, setState] = useState<{ data: T | null; loading: boolean; error: Error | null }>({
		data: null,
		loading: path != null,
		error: null,
	});
	useEffect(() => {
		if (path == null) {
			setState({ data: null, loading: false, error: null });
			return;
		}
		let active = true;
		setState((s) => ({ ...s, loading: true, error: null }));
		fetch(url)
			.then((r) => {
				if (!r.ok) throw new Error(`Failed to load ${path}`);
				return r.json();
			})
			.then((json: T) => active && setState({ data: json, loading: false, error: null }))
			.catch((err) => active && setState({ data: null, loading: false, error: err instanceof Error ? err : new Error(String(err)) }));
		return () => {
			active = false;
		};
	}, [url, path]);
	return state;
}

export function useBenchmarkIndex() {
	return useJson<BenchmarkIndex>('/data/benchmarks/index.json');
}

export function useBenchmarkResults(file: string | null) {
	return useJson<BenchmarkResults>(file ? `/data/benchmarks/${file}` : null);
}

/* Entries ranked on one column, models first by score; reference rows (YOLO, chance) kept apart. */
export function rankEntries(entries: BenchEntry[], column: string): { models: BenchEntry[]; references: BenchEntry[] } {
	const score = (e: BenchEntry) => e.cells[column]?.mean ?? -Infinity;
	const models = entries.filter((e) => e.kind === 'model').sort((a, b) => score(b) - score(a));
	const references = entries.filter((e) => e.kind !== 'model' && e.cells[column]?.mean != null);
	return { models, references };
}

/* Results of several versions at once (the hub lists a card per version and task). */
export function useAllBenchmarkResults(files: string[]): {
	data: Record<string, BenchmarkResults>;
	loading: boolean;
} {
	const base = useBaseUrl('/data/benchmarks/');
	const key = files.join('|');
	const [state, setState] = useState<{ data: Record<string, BenchmarkResults>; loading: boolean }>({
		data: {},
		loading: files.length > 0,
	});
	useEffect(() => {
		let active = true;
		if (!files.length) {
			setState({ data: {}, loading: false });
			return;
		}
		setState((s) => ({ ...s, loading: true }));
		Promise.all(
			files.map((f) =>
				fetch(base + f)
					.then((r) => (r.ok ? r.json() : null))
					.catch(() => null)
					.then((json) => [f, json] as const),
			),
		).then((pairs) => {
			if (!active) return;
			const data: Record<string, BenchmarkResults> = {};
			for (const [f, json] of pairs) if (json) data[f] = json as BenchmarkResults;
			setState({ data, loading: false });
		});
		return () => {
			active = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [base, key]);
	return state;
}
