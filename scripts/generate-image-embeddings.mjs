import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pipeline, RawImage } from '@huggingface/transformers';
import { IMAGE_DIM, IMAGE_DTYPE, IMAGE_MODEL_ID } from '../src/lib/imageEmbeddingModel.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const defaultManifest = '/group/jmearlesgrp/lars/agml_models/.cache/image_search_samples/manifest.json';
const outDir = path.join(projectRoot, 'static', 'data', 'image-embeddings');
const metaPath = path.join(outDir, 'meta.json');
const vectorsPath = path.join(outDir, 'vectors.bin');

function l2Normalize(vec) {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  }
  return vec;
}

async function main() {
  const manifestPath = process.argv[2] || defaultManifest;
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found: ${manifestPath}. Run scripts/fetch-sample-images.py first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  console.log(`Loading ${IMAGE_MODEL_ID} (${IMAGE_DTYPE}) to embed ${manifest.length} sample images...`);

  const extractor = await pipeline('image-feature-extraction', IMAGE_MODEL_ID, { dtype: IMAGE_DTYPE });

  const entries = [];
  const chunks = [];
  let failed = 0;

  for (let i = 0; i < manifest.length; i++) {
    const item = manifest[i];
    if (!item.path || !fs.existsSync(item.path)) {
      failed++;
      continue;
    }
    try {
      const img = await RawImage.read(item.path);
      // Xenova/dinov2-small emits last_hidden_state [1, seq_len, 384] with no pooler layer;
      // token 0 (first IMAGE_DIM floats) is the standard DINOv2 CLS embedding.
      const output = await extractor(img);
      const raw = output.data;
      if (raw.length < IMAGE_DIM) {
        throw new Error(`Expected at least ${IMAGE_DIM} dims, got ${raw.length}`);
      }
      const vec = l2Normalize(new Float32Array(raw.subarray(0, IMAGE_DIM)));
      chunks.push(vec);
      entries.push({
        dataset: item.dataset,
        ...(item.label ? { label: item.label } : {}),
        ...(item.split ? { split: item.split } : {}),
        ...(item.index != null ? { index: item.index } : {}),
      });
    } catch (err) {
      failed++;
      console.warn(`  [warn] ${item.dataset}: ${err.message}`);
    }
    if ((i + 1) % 50 === 0 || i + 1 === manifest.length) {
      console.log(`  [${i + 1}/${manifest.length}] embedded=${entries.length} failed=${failed}`);
    }
  }

  const allVectors = new Float32Array(entries.length * IMAGE_DIM);
  for (let i = 0; i < chunks.length; i++) {
    allVectors.set(chunks[i], i * IMAGE_DIM);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const meta = {
    model: IMAGE_MODEL_ID,
    dtype: IMAGE_DTYPE,
    dim: IMAGE_DIM,
    count: entries.length,
    entries,
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  fs.writeFileSync(vectorsPath, Buffer.from(allVectors.buffer));

  console.log(`Wrote ${metaPath} (${entries.length} entries)`);
  console.log(`Wrote ${vectorsPath} (${(allVectors.byteLength / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
