// Single source of truth for the image similarity embedding model, shared between the
// offline index builder (scripts/generate-image-embeddings.mjs) and the browser query
// embedder (src/lib/imageSearch.ts). Corpus and query vectors must come from the exact
// same model and dtype to live in the same embedding space.
export const IMAGE_MODEL_ID = 'Xenova/dinov2-small';
export const IMAGE_DIM = 384;
export const IMAGE_DTYPE = 'q8';
