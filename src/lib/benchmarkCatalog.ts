/*
	Every model leaderboard on the site, organized by CV task first and evaluation method second.

	The /benchmarks hub lists these grouped by task, and every leaderboard page shows the other
	methods for its task as a switcher (BenchmarkBoardHeader), so a visitor picks "detection" first
	and the protocol (full dataset, agml-bench, 10 per class, 500 images, few-shot) second.
*/
import { useMemo } from 'react';
import type { BenchmarkResults, BenchmarkVersionInfo } from './agmlBench';
import { COLUMN_LABELS, TASK_BOARDS, formatCount, itemsFor, rankEntries, useBenchmarkIndex } from './agmlBench';
import type { GlobalPerformanceRecord } from './performance';
import { useGlobalPerformance } from './performance';
import { LEADERBOARD_DEFINITIONS, summarizeLeaderboard } from './leaderboards';

export type BenchTask = 'classification' | 'detection' | 'segmentation' | 'vqa';

export const BENCH_TASKS: { key: BenchTask; label: string; mlTask: string | null; blurb: string }[] = [
	{ key: 'classification', label: 'Image Classification', mlTask: 'image_classification', blurb: 'Name the class of each image.' },
	{ key: 'detection', label: 'Object Detection', mlTask: 'object_detection', blurb: 'Find and label every object instance.' },
	{ key: 'segmentation', label: 'Semantic Segmentation', mlTask: 'semantic_segmentation', blurb: 'Label every region of each image.' },
	{ key: 'vqa', label: 'Visual Question Answering', mlTask: null, blurb: "Answer questions from AgML's VQA datasets." },
];

export function benchTaskLabel(task: BenchTask): string {
	return BENCH_TASKS.find((t) => t.key === task)?.label ?? task;
}

/** Evaluation-method families, in the order they are listed under each task. */
export type MethodFamily = 'full' | 'agml-bench' | 'sampled' | 'sampled_500' | 'few-shot';

export const METHOD_FAMILIES: { key: MethodFamily; label: string; description: string }[] = [
	{
		key: 'full',
		label: 'Full dataset',
		description: 'Models evaluated on every image of each benchmarked AgML dataset.',
	},
	{
		key: 'agml-bench',
		label: 'agml-bench',
		description:
			'Vision-language models on a frozen, versioned sample of every eligible AgML dataset, built and scored with agml-bench. Scores are comparable only within one benchmark version.',
	},
	{
		key: 'sampled',
		label: '10 per class',
		description:
			"In-house protocol: each dataset is scored on its own, on 10 stratified images per class (seed 42, one run). Classification models answer with the dataset's class names (F1); detectors draw its boxes (F1 at IoU 0.5). Covers models agml-bench does not, such as CLIP/SigLIP and open-vocabulary detectors.",
	},
	{
		key: 'sampled_500',
		label: '500 images',
		description: 'An earlier in-house protocol: up to 500 stratified images per dataset (seed 42), kept separate from the 10-per-class boards.',
	},
	{
		key: 'few-shot',
		label: 'Few-shot',
		description:
			'Models fine-tuned on k labeled images per class, or prompted with k cropped boxes, then scored on a disjoint 10-per-class holdout.',
	},
];

export function methodFamily(key: MethodFamily) {
	return METHOD_FAMILIES.find((m) => m.key === key)!;
}

export interface BoardLink {
	id: string;
	task: BenchTask;
	family: MethodFamily;
	/** Short label for the method switcher, e.g. "10 per class" or "Few-shot · k-exemplar". */
	method: string;
	training: 'zero-shot' | 'fine-tuned';
	optimized: boolean;
	title: string;
	summary: string;
	to: string;
	stats?: string;
	leader?: string | null;
}

const ML_TO_TASK: Record<string, BenchTask> = {
	image_classification: 'classification',
	object_detection: 'detection',
	semantic_segmentation: 'segmentation',
};

/* Method labels for the in-house boards in LEADERBOARD_DEFINITIONS. */
const SAMPLED_METHOD: Record<string, { family: MethodFamily; method: string }> = {
	'zero-shot-classification-10-per-class': { family: 'sampled', method: '10 per class' },
	'zero-shot-detection-10-per-class': { family: 'sampled', method: '10 per class' },
	'zero-shot-classification-500-images': { family: 'sampled_500', method: '500 images' },
	'zero-shot-detection-500-images': { family: 'sampled_500', method: '500 images' },
	'few-shot-classification-10-per-class': { family: 'few-shot', method: 'Few-shot · k-shot' },
	'few-shot-detection-10-per-class': { family: 'few-shot', method: 'Few-shot · k-shot' },
	'few-shot-exemplar-detection-10-per-class': { family: 'few-shot', method: 'Few-shot · k-exemplar (no training)' },
	'segmentation-10-shot': { family: 'few-shot', method: 'Few-shot · 10 images' },
};

const FAMILY_ORDER: MethodFamily[] = METHOD_FAMILIES.map((m) => m.key);

/** Full-dataset boards: one per task / training variant / inference setting present in the records. */
export function fullBoards(records: GlobalPerformanceRecord[]): BoardLink[] {
	const groups = new Map<string, { ml: string; variant: 'zero-shot' | 'fine-tuned'; optimized: boolean; models: Set<string>; datasets: Set<string> }>();
	for (const r of records) {
		if ((r.sampling || 'full').toLowerCase() !== 'full') continue;
		const ml = r.machine_learning_task ?? '';
		if (!ML_TO_TASK[ml]) continue;
		const variant = r.variant === 'fine-tuned' ? 'fine-tuned' : 'zero-shot';
		const id = `${ml}|${variant}|${r.optimized}`;
		const g = groups.get(id) ?? { ml, variant, optimized: r.optimized, models: new Set<string>(), datasets: new Set<string>() };
		g.models.add(r.model);
		g.datasets.add(r.dataset);
		groups.set(id, g);
	}
	return [...groups.values()].map((g) => {
		const task = ML_TO_TASK[g.ml];
		const params = new URLSearchParams({ task: g.ml, variant: g.variant, optimized: g.optimized ? 'yes' : 'no' });
		const extras = [g.variant === 'fine-tuned' ? 'fine-tuned' : null, g.optimized ? 'optimized' : null].filter(Boolean).join(', ');
		return {
			// Matches the id fullLeaderboardFromQuery() gives the same board.
			id: `full-${g.ml}-${g.variant}-${g.optimized ? 'optimized' : 'unoptimized'}`,
			task,
			family: 'full',
			method: extras ? `Full dataset · ${extras}` : 'Full dataset',
			training: g.variant,
			optimized: g.optimized,
			title: benchTaskLabel(task),
			summary: `Every image of each AgML ${benchTaskLabel(task).toLowerCase()} dataset.`,
			to: `/leaderboard?${params}`,
			stats: `${g.models.size} models · ${g.datasets.size} datasets`,
		};
	});
}

/** In-house sampled and few-shot boards that have results. */
export function sampledBoards(records: GlobalPerformanceRecord[]): BoardLink[] {
	const out: BoardLink[] = [];
	for (const board of LEADERBOARD_DEFINITIONS) {
		if (board.group === 'full') continue;
		const ml = board.match.mlTasks?.[0] ?? '';
		const task = ML_TO_TASK[ml];
		if (!task) continue;
		const sum = summarizeLeaderboard(records, board);
		if (!sum.hasData) continue;
		const m = SAMPLED_METHOD[board.id] ?? { family: board.group === 'sampled_500' ? 'sampled_500' : 'sampled', method: board.scopeLabel };
		out.push({
			id: board.id,
			task,
			family: m.family,
			method: m.method,
			training: board.match.variants?.[0] ?? 'zero-shot',
			optimized: false,
			title: board.title,
			summary: board.description,
			to: `/leaderboard?type=${encodeURIComponent(board.id)}`,
			stats: `${sum.modelCount} models · ${sum.datasetCount} datasets`,
		});
	}
	return out;
}

function agmlBenchId(version: string, task: string) {
	return `agml-bench-${version}-${task}`;
}

/** agml-bench boards: one per published version and task. Results, when given, add stats and the leading model. */
export function agmlBenchBoards(versions: BenchmarkVersionInfo[], results?: Record<string, BenchmarkResults>): BoardLink[] {
	const out: BoardLink[] = [];
	for (const v of versions) {
		const data = results?.[v.file];
		for (const board of TASK_BOARDS) {
			let stats: string | undefined;
			let leader: string | null = null;
			if (data) {
				const nModels = data.entries.filter((e) => e.kind === 'model').length;
				stats = `${nModels} models · ${board.datasetCount(data.benchmark)} datasets · ${formatCount(itemsFor(data.benchmark, board))} ${board.key === 'vqa' ? 'questions' : 'images'}`;
				const column = board.columns[board.key === 'classification' ? 2 : 0];
				const top = rankEntries(data.entries, column).models[0];
				if (top?.cells[column]?.mean != null)
					leader = `Best${board.columns.length > 1 ? ` on ${COLUMN_LABELS[column]}` : ''}: ${top.label} · ${top.cells[column].mean!.toFixed(1)}%`;
			}
			out.push({
				id: agmlBenchId(v.name, board.key),
				task: board.key as BenchTask,
				family: 'agml-bench',
				method: `agml-bench · ${v.name}`,
				training: 'zero-shot',
				optimized: false,
				title: `${board.label} (${v.name})`,
				summary: board.description,
				to: `/benchmarks/subsampled?version=${encodeURIComponent(v.name)}&task=${board.key}`,
				stats,
				leader,
			});
		}
	}
	return out;
}

export function agmlBenchBoardId(version: string, task: string): string {
	return agmlBenchId(version, task);
}

export function sortBoards(boards: BoardLink[]): BoardLink[] {
	return [...boards].sort(
		(a, b) =>
			FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family) ||
			Number(a.training === 'fine-tuned') - Number(b.training === 'fine-tuned') ||
			Number(a.optimized) - Number(b.optimized) ||
			Number(a.method.includes('exemplar')) - Number(b.method.includes('exemplar')) ||
			a.method.localeCompare(b.method),
	);
}

/** All boards, for the method switcher on a leaderboard page (global.json is fetched once per page load). */
export function useBenchmarkBoards(): { boards: BoardLink[]; loading: boolean } {
	const { data: perf, loading: perfLoading } = useGlobalPerformance();
	const { data: index, loading: indexLoading } = useBenchmarkIndex();
	const boards = useMemo(() => {
		const versions = (index?.versions ?? []).filter((v) => v.kind === 'subsampled' && v.status !== 'planned');
		return sortBoards([...fullBoards(perf), ...agmlBenchBoards(versions), ...sampledBoards(perf)]);
	}, [perf, index]);
	return { boards, loading: perfLoading || indexLoading };
}
