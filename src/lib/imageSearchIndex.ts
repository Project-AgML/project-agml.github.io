export interface ImageEmbeddingEntry {
  dataset: string;
  label?: string;
  split?: string;
  index?: number;
}

export interface ImageEmbeddingsMeta {
  model: string;
  dtype: string;
  dim: number;
  count: number;
  entries: ImageEmbeddingEntry[];
}

export interface ImageSimilarityMatch {
  dataset: string;
  score: number;
  matchedLabel?: string;
}

export function l2Normalize(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  const out = new Float32Array(vec.length);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  }
  return out;
}

/**
 * Pure cosine-similarity ranking over L2-normalized vectors.
 * Aggregates multiple entries per dataset (e.g. per-class centroids in Phase 2) by taking
 * the highest-scoring prototype per dataset so a specific disease/crop class isn't diluted.
 */
export function rankDatasetsByVector(
  query: Float32Array,
  vectors: Float32Array,
  entries: ImageEmbeddingEntry[],
  dim: number,
  limit = 50
): ImageSimilarityMatch[] {
  const q = l2Normalize(query);
  const bestByDataset = new Map<string, ImageSimilarityMatch>();

  for (let i = 0; i < entries.length; i++) {
    const offset = i * dim;
    let dot = 0;
    for (let j = 0; j < dim; j++) {
      dot += q[j] * vectors[offset + j];
    }
    const entry = entries[i];
    const prev = bestByDataset.get(entry.dataset);
    if (!prev || dot > prev.score) {
      bestByDataset.set(entry.dataset, {
        dataset: entry.dataset,
        score: dot,
        ...(entry.label ? { matchedLabel: entry.label } : {}),
      });
    }
  }

  return Array.from(bestByDataset.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
