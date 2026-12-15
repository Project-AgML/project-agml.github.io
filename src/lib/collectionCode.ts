import { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import type { Dataset } from './datasets';
import { decodeCountries, ISO3_NAME, type CountryShapes } from './geo';
import type { CropTaxonomy, INatAgTaxa, TreeNode } from './taxonomy';

export function isExternalDataset(dataset: Dataset): boolean {
  const src = String(dataset.source ?? 'agml').toLowerCase();
  return src !== 'agml' && src !== 'huggingface';
}

export function useTaxonomyData() {
  const taxonomyUrl = useBaseUrl('/data/taxonomy/crop_taxonomy.json');
  const inatUrl = useBaseUrl('/data/taxonomy/inatag_taxa.json');
  const [state, setState] = useState<{ taxonomy: CropTaxonomy | null; inatag: INatAgTaxa | null; error: Error | null }>({
    taxonomy: null,
    inatag: null,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const load = (url: string) =>
      fetch(url).then((response) => {
        if (!response.ok) throw new Error(`Failed to load ${url}`);
        return response.json();
      });
    Promise.all([load(taxonomyUrl), load(inatUrl)])
      .then(([taxonomy, inatag]) => active && setState({ taxonomy, inatag, error: null }))
      .catch((error) => active && setState({ taxonomy: null, inatag: null, error }));
    return () => {
      active = false;
    };
  }, [taxonomyUrl, inatUrl]);

  return state;
}

export function useCountryShapes(): { shapes: CountryShapes | null; error: Error | null } {
  const url = useBaseUrl('/data/geo/world_110m.json');
  const [state, setState] = useState<{ shapes: CountryShapes | null; error: Error | null }>({ shapes: null, error: null });
  useEffect(() => {
    let active = true;
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`Failed to load ${url}`);
        return response.json();
      })
      .then((topology) => {
        const assets = ((window as unknown as { PlotlyGeoAssets?: { topojson: Record<string, unknown> } }).PlotlyGeoAssets ??= {
          topojson: {},
        });
        assets.topojson.world_110m ??= topology;
        if (active) setState({ shapes: decodeCountries(topology), error: null });
      })
      .catch((error) => active && setState({ shapes: null, error }));
    return () => {
      active = false;
    };
  }, [url]);
  return state;
}

export function getTaxonomyFilterArg(node: TreeNode | null, labels: string[] = []): { key: string; value: string } | null {
  if (!node || !node.id) return null;
  const lastSeg = node.id.split('/').pop() ?? '';
  if (node.level === 'Family') return { key: 'family', value: node.label };
  if (node.level === 'Genus') return { key: 'genus', value: node.scientific ?? node.label };
  if (node.level === 'Species') return { key: 'species', value: node.scientific ?? node.label };
  if (node.level === 'Role' && lastSeg.startsWith('r:')) return { key: 'role', value: lastSeg.slice(2) };
  if (node.level === 'Crop group' && lastSeg.startsWith('g:')) return { key: 'group', value: lastSeg.slice(2) };
  if (labels.length > 0) return { key: 'crop', value: labels[0] };
  return null;
}

function formatPyArg(values: string | string[] | null | undefined): string | null {
  if (!values) return null;
  if (Array.isArray(values)) {
    const clean = values.filter(Boolean);
    if (clean.length === 0) return null;
    if (clean.length === 1) return JSON.stringify(clean[0]);
    return JSON.stringify(clean);
  }
  return values.trim() ? JSON.stringify(values.trim()) : null;
}

export function buildCollectionApiSnippet({
  node = null,
  labels = [],
  crops,
  mlTask,
  agFocus,
  modality,
  platform,
  country,
  countryIso3,
  environment,
  source,
  includeUnlabeled = false,
  includeExternal = false,
}: {
  node?: TreeNode | null;
  labels?: string[];
  crops?: string[];
  mlTask?: string | string[];
  agFocus?: string | string[];
  modality?: string | string[];
  platform?: string | string[];
  country?: string | string[];
  countryIso3?: string | null;
  environment?: string | string[];
  source?: string | string[];
  includeUnlabeled?: boolean;
  includeExternal?: boolean;
}): string {
  const args: string[] = [];
  const taxArg = getTaxonomyFilterArg(node, labels);
  if (taxArg) {
    args.push(`    ${taxArg.key}=${JSON.stringify(taxArg.value)},`);
  } else {
    const cropVal = formatPyArg(crops);
    if (cropVal) args.push(`    crop=${cropVal},`);
  }

  const mlVal = formatPyArg(mlTask);
  if (mlVal) args.push(`    ml_task=${mlVal},`);
  const focusVal = formatPyArg(agFocus);
  if (focusVal) args.push(`    ag_focus=${focusVal},`);
  const modVal = formatPyArg(modality);
  if (modVal) args.push(`    sensor_modality=${modVal},`);
  const platVal = formatPyArg(platform);
  if (platVal) args.push(`    platform=${platVal},`);
  const resolvedCountry = country ?? (countryIso3 ? ISO3_NAME[countryIso3] : undefined);
  const countryVal = formatPyArg(resolvedCountry);
  if (countryVal) args.push(`    country=${countryVal},`);
  const envVal = formatPyArg(environment);
  if (envVal) args.push(`    environment=${envVal},`);
  const srcVal = formatPyArg(source);
  if (srcVal) args.push(`    source=${srcVal},`);
  if (includeExternal) args.push(`    include_external=True,`);

  const mlArr = Array.isArray(mlTask) ? mlTask : mlTask ? [mlTask] : [];
  if (!includeUnlabeled && !mlArr.includes('unlabeled')) {
    args.push(`    exclude_unlabeled=True,`);
  }

  if (args.length === 0) {
    return `from agml.data import load_dataset_collection\n\ncollection = load_dataset_collection(exclude_unlabeled=True)\nprint(collection.summary())`;
  }
  return [
    `from agml.data import load_dataset_collection`,
    ``,
    `collection = load_dataset_collection(`,
    ...args,
    `)`,
    `print(collection.summary())`,
  ].join('\n');
}

export function buildExplicitListSnippet(datasets: Dataset[]): string {
  const hfIds = datasets
    .filter((d) => d.source === 'huggingface')
    .map((d) => `Project-AgML/${d.name}`);
  const agmlIds = datasets
    .filter((d) => d.source !== 'huggingface' && !isExternalDataset(d))
    .map((d) => d.name);
  const externalIds = datasets
    .filter((d) => isExternalDataset(d))
    .map((d) => d.name);

  const lines: string[] = [];
  if (hfIds.length > 0) {
    lines.push(`from agml.data.hf_loader import HuggingFaceDataLoader`);
  }
  if (agmlIds.length > 0) {
    lines.push(`import agml`);
  }
  if (externalIds.length > 0) {
    lines.push(`from agml.data import load_external_dataset`);
  }
  if (lines.length === 0) {
    return `# No datasets match the current selection.`;
  }
  lines.push(``);
  lines.push(`loaders = {}`);
  if (hfIds.length > 0) {
    lines.push(`hf_datasets = [`);
    for (const id of hfIds) lines.push(`    ${JSON.stringify(id)},`);
    lines.push(`]`);
    lines.push(`loaders.update({name: HuggingFaceDataLoader(name) for name in hf_datasets})`);
  }
  if (agmlIds.length > 0) {
    if (hfIds.length > 0) lines.push(``);
    lines.push(`agml_datasets = [`);
    for (const id of agmlIds) lines.push(`    ${JSON.stringify(id)},`);
    lines.push(`]`);
    lines.push(`loaders.update({name: agml.data.AgMLDataLoader(name) for name in agml_datasets})`);
  }
  if (externalIds.length > 0) {
    if (hfIds.length > 0 || agmlIds.length > 0) lines.push(``);
    lines.push(`# Downloaded directly from original author repositories (Zenodo, Figshare, Mendeley, etc.):`);
    lines.push(`external_datasets = [`);
    for (const id of externalIds) lines.push(`    ${JSON.stringify(id)},`);
    lines.push(`]`);
    lines.push(`loaders.update({name: load_external_dataset(name) for name in external_datasets})`);
  }
  return lines.join('\n');
}
