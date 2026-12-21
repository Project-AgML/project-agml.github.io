// Pure helpers for static/data/dataset_sources.json: which datasets each composite dataset was
// built from, and where those sources live in the AgML catalog. Kept free of Docusaurus imports so
// tests can use it. Links are validated at build time by scripts/validate-dataset-sources.mjs.

export type SourceStatus =
  | 'in_agml' // the source paper/record identifies the same dataset as the AgML entry
  | 'related_in_agml' // likely the same dataset, but the source does not say so outright
  | 'not_in_agml' // a dataset AgML does not list
  | 'not_public' // private or in-house data
  | 'not_applicable' // not a dataset (e.g. images scraped from the web)
  | 'unidentified'; // named too vaguely by the source to tell which dataset it is

export interface DatasetSource {
  name: string;
  link: string | null;
  // More than one name when the catalog holds several copies/variants of the same source dataset.
  agml: { status: SourceStatus; names: string[]; note: string | null };
}

export interface DatasetComposition {
  // Where the composition is documented.
  reference: string | null;
  note: string | null;
  sources: DatasetSource[];
}

export interface CompositeLink {
  name: string;
  /** False when the match between the source and the AgML entry is likely but not confirmed. */
  confirmed: boolean;
}

export interface DatasetSourceIndex {
  compositions: Map<string, DatasetComposition>;
  /** AgML dataset name -> composite AgML datasets that contain samples from it. */
  includedIn: Map<string, CompositeLink[]>;
}

export const EMPTY_SOURCE_INDEX: DatasetSourceIndex = { compositions: new Map(), includedIn: new Map() };

export function isLinked(source: DatasetSource): boolean {
  return source.agml.names.length > 0;
}

export function datasetHref(name: string): string {
  return `/datasets?dataset=${encodeURIComponent(name)}`;
}

/** Sources that open an AgML entry first, otherwise in the order the paper lists them. */
export function linkedFirst(sources: DatasetSource[]): DatasetSource[] {
  return [...sources.filter(isLinked), ...sources.filter((source) => !isLinked(source))];
}

export function buildSourceIndex(json: { datasets: Record<string, DatasetComposition> }): DatasetSourceIndex {
  const compositions = new Map(Object.entries(json.datasets));
  const includedIn = new Map<string, CompositeLink[]>();
  for (const [composite, { sources }] of compositions) {
    for (const source of sources) {
      const confirmed = source.agml.status === 'in_agml';
      for (const name of source.agml.names) {
        const links = includedIn.get(name) ?? [];
        const existing = links.find((link) => link.name === composite);
        if (existing) existing.confirmed ||= confirmed;
        else links.push({ name: composite, confirmed });
        includedIn.set(name, links);
      }
    }
  }
  return { compositions, includedIn };
}
