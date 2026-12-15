import { useCallback, useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { IMAGE_DIM, IMAGE_DTYPE, IMAGE_MODEL_ID } from './imageEmbeddingModel.mjs';
import {
  l2Normalize,
  rankDatasetsByVector,
  type ImageEmbeddingEntry,
  type ImageEmbeddingsMeta,
  type ImageSimilarityMatch,
} from './imageSearchIndex';

export { l2Normalize, rankDatasetsByVector };
export type { ImageEmbeddingEntry, ImageEmbeddingsMeta, ImageSimilarityMatch };

const IMAGE_EMBEDDINGS_META_URL = '/data/image-embeddings/meta.json';
const IMAGE_EMBEDDINGS_VECTORS_URL = '/data/image-embeddings/vectors.bin';

// Same runtime CDN pattern as src/lib/semanticSearch.ts so Rspack doesn't try to bundle
// onnxruntime-node / WASM assets during Docusaurus SSR.
const TRANSFORMERS_CDN_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0';

// Release the ONNX/WASM image encoder after 2 minutes of search inactivity, or 15 seconds
// after the user leaves the datasets page / closes image search, so the browser frees memory.
// Downloaded ONNX weights remain in CacheStorage on disk, so re-warming later is fast.
const IMAGE_MODEL_IDLE_TTL_MS = 2 * 60 * 1000;
const IMAGE_MODEL_UNMOUNT_GRACE_MS = 15 * 1000;

interface ImageSearchResources {
  meta: ImageEmbeddingsMeta;
  vectors: Float32Array;
  embedImage: (blob: Blob) => Promise<Float32Array>;
  dispose: () => Promise<void>;
}

let imageResourcesPromise: Promise<ImageSearchResources> | null = null;
let imageIdleTimer: ReturnType<typeof setTimeout> | null = null;
let imageActiveConsumers = 0;
const imageReleaseListeners = new Set<() => void>();

function clearImageIdleTimer() {
  if (imageIdleTimer !== null) {
    clearTimeout(imageIdleTimer);
    imageIdleTimer = null;
  }
}

export function releaseImageSearchResources(): void {
  clearImageIdleTimer();
  const pending = imageResourcesPromise;
  imageResourcesPromise = null;
  imageReleaseListeners.forEach((cb) => cb());
  if (pending) {
    pending
      .then((res) => res.dispose())
      .catch(() => {
        /* ignore disposal errors from failed loads */
      });
  }
}

function scheduleImageIdleRelease(delayMs: number = IMAGE_MODEL_IDLE_TTL_MS): void {
  clearImageIdleTimer();
  if (!imageResourcesPromise) return;
  imageIdleTimer = setTimeout(() => {
    releaseImageSearchResources();
  }, delayMs);
}

async function loadImageSearchResources(
  metaUrl: string,
  vectorsUrl: string
): Promise<ImageSearchResources> {
  const [{ pipeline, env, RawImage }, meta, vectorsBuffer] = await Promise.all([
    import(/* webpackIgnore: true */ TRANSFORMERS_CDN_URL) as Promise<
      typeof import('@huggingface/transformers')
    >,
    fetch(metaUrl).then((r) => {
      if (!r.ok) throw new Error('Image similarity index is not available yet.');
      return r.json() as Promise<ImageEmbeddingsMeta>;
    }),
    fetch(vectorsUrl).then((r) => {
      if (!r.ok) throw new Error('Image similarity vectors are not available yet.');
      return r.arrayBuffer();
    }),
  ]);

  if (meta.model !== IMAGE_MODEL_ID) {
    throw new Error(`Unexpected image embedding model: ${meta.model}`);
  }
  if (meta.dtype !== IMAGE_DTYPE) {
    throw new Error(`Unexpected image embedding dtype: ${meta.dtype}`);
  }
  if (meta.dim !== IMAGE_DIM) {
    throw new Error(`Unexpected image embedding dim: ${meta.dim}`);
  }
  const vectors = new Float32Array(vectorsBuffer);
  if (vectors.length !== meta.count * meta.dim || meta.entries.length !== meta.count) {
    throw new Error('Image embedding index metadata and vectors size mismatch.');
  }

  env.allowLocalModels = false;
  const extractor = await pipeline('image-feature-extraction', IMAGE_MODEL_ID, {
    dtype: IMAGE_DTYPE,
  });

  const embedImage = async (blob: Blob): Promise<Float32Array> => {
    scheduleImageIdleRelease();
    const rawImage = await RawImage.fromBlob(blob);
    // Xenova/dinov2-small emits last_hidden_state [1, seq_len, 384] with no pooler layer;
    // token 0 (first IMAGE_DIM floats) is the standard DINOv2 CLS embedding.
    const output = await extractor(rawImage);
    const data = output.data as Float32Array;
    return l2Normalize(new Float32Array(data.subarray(0, IMAGE_DIM)));
  };

  const dispose = async (): Promise<void> => {
    if (typeof (extractor as { dispose?: () => Promise<void> }).dispose === 'function') {
      await (extractor as { dispose: () => Promise<void> }).dispose();
    }
  };

  return { meta, vectors, embedImage, dispose };
}

export type ImageSearchStatus = 'idle' | 'loading-model' | 'embedding' | 'ready' | 'error';

export function useImageSimilaritySearch() {
  const metaUrl = useBaseUrl(IMAGE_EMBEDDINGS_META_URL);
  const vectorsUrl = useBaseUrl(IMAGE_EMBEDDINGS_VECTORS_URL);

  const [status, setStatus] = useState<ImageSearchStatus>('idle');
  const [modelReady, setModelReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [matches, setMatches] = useState<ImageSimilarityMatch[] | null>(null);
  const [indexedCount, setIndexedCount] = useState<number | null>(null);

  useEffect(() => {
    imageActiveConsumers += 1;
    const onRelease = () => {
      setModelReady(false);
    };
    imageReleaseListeners.add(onRelease);
    // If the user navigated back within the grace window, push the idle timer back out.
    if (imageResourcesPromise) {
      scheduleImageIdleRelease();
    }
    return () => {
      imageReleaseListeners.delete(onRelease);
      imageActiveConsumers = Math.max(0, imageActiveConsumers - 1);
      if (imageActiveConsumers === 0 && imageResourcesPromise) {
        scheduleImageIdleRelease(IMAGE_MODEL_UNMOUNT_GRACE_MS);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const ensureResources = useCallback(async () => {
    if (!imageResourcesPromise) {
      imageResourcesPromise = loadImageSearchResources(metaUrl, vectorsUrl).catch((err) => {
        imageResourcesPromise = null;
        throw err;
      });
    }
    scheduleImageIdleRelease();
    const resources = await imageResourcesPromise;
    setModelReady(true);
    setIndexedCount(resources.meta.count);
    scheduleImageIdleRelease();
    return resources;
  }, [metaUrl, vectorsUrl]);

  const preload = useCallback(() => {
    if (modelReady) return;
    setError(null);
    setStatus((cur) => (cur === 'idle' || cur === 'error' ? 'loading-model' : cur));
    ensureResources()
      .then(() => {
        setStatus((cur) => (cur === 'loading-model' ? 'idle' : cur));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load image search model.');
        setStatus('error');
      });
  }, [modelReady, ensureResources]);

  const searchByFile = useCallback(
    async (file: File) => {
      setError(null);
      setFileName(file.name || 'Uploaded image');
      const nextUrl = URL.createObjectURL(file);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });

      try {
        setStatus(modelReady ? 'embedding' : 'loading-model');
        const resources = await ensureResources();
        setStatus('embedding');
        const queryVec = await resources.embedImage(file);
        const ranked = rankDatasetsByVector(
          queryVec,
          resources.vectors,
          resources.meta.entries,
          resources.meta.dim,
          resources.meta.count
        );
        setMatches(ranked);
        setStatus('ready');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to run image similarity search.');
        setMatches(null);
        setStatus('error');
      }
    },
    [modelReady, ensureResources]
  );

  const clear = useCallback(() => {
    setStatus('idle');
    setError(null);
    setMatches(null);
    setFileName(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (imageResourcesPromise) {
      scheduleImageIdleRelease(IMAGE_MODEL_UNMOUNT_GRACE_MS);
    }
  }, []);

  return {
    status,
    modelReady,
    error,
    previewUrl,
    fileName,
    matches,
    indexedCount,
    preload,
    searchByFile,
    clear,
  };
}
