import { useEffect, useMemo, useState } from "react";
import useBaseUrl from "@docusaurus/useBaseUrl";
import { toDisplayLabel } from "./labelOverrides";
import { parseLatLon } from "./coordinates";

export interface Dataset {
    name: string;
    source: "agml" | "huggingface" | string | null;
    // Derived from `source`: "agml" when AgML (or the Project-AgML Hugging Face org) hosts the
    // data and it loads through the AgML API; "external" when AgML only indexes it and links to
    // the original repository (source "doi").
    hosting: "agml" | "external";
    machine_learning_task: string | null;
    // A single string on vision datasets; a list of tasks on VLM (image-text-to-text) datasets.
    agricultural_task: string | string[] | null;
    // Derived: orthogonal agricultural focus topics stripped of redundant CV task suffixes
    // (e.g. disease_classification / disease_detection -> "disease_and_stress").
    display_ag_focus?: string[] | null;
    location: string | string[] | null;
    country: string | string[] | null;
    // Derived: `country`, falling back to `location` when country wasn't extracted. Used for the
    // search page's location filter/display so it groups by country instead of full addresses.
    display_location: string | string[] | null;
    lat_lon: string | string[] | null;
    imaging_equipment: string | string[] | null;
    collection_period: string | string[] | null;
    environment: string | null;
    augmented_counterpart: string | null;
    crop_types: string[] | null;
    sensor_modality: string | null;
    // Derived: `sensor_modality` split into individual lowercase values (it's stored as a single
    // comma-joined string, e.g. "rgb, thermal") so the search page can filter by modality even
    // when a dataset has more than one.
    display_modality: string[] | null;
    real_or_synthetic: string | null;
    platform: string[] | null;
    input_data_format: string | null;
    annotation_format: string | null;
    num_images: number | null;
    augmented_num_images: number | null;
    augmented_zip_size_bytes: number | null;
    documentation: string | null;
    description?: string | null;
    classes: string | null;
    stats_mean: number[] | null;
    stats_std: number[] | null;
    examples_image_url: string | null;
    point_cloud_sample_url: string | null;
    license: string | null;
    citation: string | null;
    // BibTeX entry for the article the dataset was sourced from, scraped from the dataset's
    // Hugging Face README (or resolved from a DOI found there) — distinct from `citation`,
    // which is free-form and not always valid BibTeX.
    bibtex: string | null;
    parent_dataset?: string | null;
    // Derived (not present in the source manifests): for a dataset whose child variants are
    // hidden from search results (see isChildDataset/includeChildren), the crop/species names
    // rolled up from those children's names — so that info stays visible on the parent's card
    // even though the children themselves no longer appear as separate results.
    child_crop_types?: string[] | null;
    zip_size_bytes?: number | null;
    hf_link?: string | null;
    // Externally hosted datasets (source "doi"/external): where the data actually lives, and
    // whether AgML mirrors it unmodified. AgML does not rehost these.
    data_link?: string | null;
    num_files?: number | null;
    hosted_in_original_form?: boolean | null;
    // VLM (vision-language) dataset fields — absent/null on plain vision datasets.
    dataset_type: "vision" | "vlm";
    qa_type: string[] | null;
    conversation_type: string[] | null;
    num_qa_pairs: number | null;
    hf_configs: string[] | null;
    source_datasets: string[] | null;
}

type DatasetRecord = Record<string, unknown>;

export type DatasetFieldFilter = {
    field: keyof Dataset;
    values?: string[];
    mode?: "exact" | "containsAny";
};

const DATASET_MANIFESTS = [
    "/data/datasets.json",
    "/data/hf_datasets.json",
] as const;

function hostingFor(source: string | null): Dataset["hosting"] {
    const src = (source ?? "agml").toLowerCase();
    return src === "agml" || src === "huggingface" ? "agml" : "external";
}

/** True for datasets AgML indexes but does not host: no AgML loader, download from the source. */
export function isExternalDataset(dataset: Pick<Dataset, "hosting">): boolean {
    return dataset.hosting === "external";
}

function isRecord(value: unknown): value is DatasetRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (trimmed) return trimmed;
        }
    }
    return null;
}

function toNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
        const parsed = Number(value.replace(/,/g, ""));
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function toNumberArray(value: unknown): number[] | null {
    if (!Array.isArray(value)) return null;
    const numbers = value.map((entry) => toNumber(entry));
    return numbers.every((entry) => entry != null)
        ? (numbers as number[])
        : null;
}

function toText(value: unknown): string | null {
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed ? trimmed : null;
    }
    if (typeof value === "number" || typeof value === "boolean")
        return String(value);
    if (Array.isArray(value)) {
        const parts = value
            .map((entry) => toText(entry))
            .filter((entry): entry is string => entry != null);
        return parts.length ? parts.join(", ") : null;
    }
    if (isRecord(value)) {
        const parts = Object.entries(value)
            .map(([key, entry]) => {
                const text = toText(entry);
                return text ? `${key}: ${text}` : null;
            })
            .filter((entry): entry is string => entry != null);
        return parts.length ? parts.join("; ") : null;
    }
    return null;
}

function toStringArray(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const parts = value
        .map((entry) => firstString(entry))
        .filter((entry): entry is string => entry != null);
    return parts.length ? parts : null;
}

export function isNonRgbDataset(dataset: Dataset): boolean {
    const mod = String(dataset.sensor_modality ?? "").trim().toLowerCase();
    return Boolean(mod) && mod !== "rgb" && mod !== "none";
}

export function isGroundTruthDataset(dataset: Dataset): boolean {
    const task = String(dataset.machine_learning_task ?? "").trim().toLowerCase();
    const ann = String(dataset.annotation_format ?? "").trim().toLowerCase();
    return task === "ground_truth" || ann === "numericmeasurements";
}

export const AG_FOCUS_LABELS: Record<string, string> = {
    disease_and_stress: "Disease & Stress",
    crop_and_plant_id: "Crop & Plant ID",
    weeds: "Weeds",
    phenotyping_and_traits: "Phenotyping & Traits",
    variety_and_cultivar: "Variety & Cultivar",
    land_use_and_mapping: "Land Use & Mapping",
    maturity_and_ripeness: "Maturity & Ripeness",
    quality_and_grading: "Quality & Grading",
    pest_and_damage: "Pest & Damage",
    trees_and_forestry: "Trees & Forestry",
    fruit_and_yield: "Fruit & Yield",
};

export function normalizeAgFocus(
    agriculturalTask: string | string[] | null,
): string[] | null {
    const rawList = Array.isArray(agriculturalTask)
        ? agriculturalTask
        : agriculturalTask
          ? [agriculturalTask]
          : [];
    const foci = new Set<string>();
    for (const raw of rawList) {
        const t = raw.trim().toLowerCase().replace(/\s+/g, "_");
        if (!t) continue;
        if (t.includes("weed")) foci.add("weeds");
        if (t.includes("disease") || t.includes("stress"))
            foci.add("disease_and_stress");
        if (t.includes("pest") || t.includes("damage"))
            foci.add("pest_and_damage");
        if (t.includes("variety")) foci.add("variety_and_cultivar");
        if (t.includes("maturity") || t.includes("growth_stage"))
            foci.add("maturity_and_ripeness");
        if (t.includes("quality")) foci.add("quality_and_grading");
        if (
            t.includes("phenotyp") ||
            t.includes("organ") ||
            t.includes("root") ||
            t.includes("leaf_") ||
            t.includes("trait") ||
            t.includes("germination")
        ) {
            foci.add("phenotyping_and_traits");
        }
        if (
            t.includes("fruit") ||
            t.includes("yield") ||
            t.includes("counting")
        ) {
            foci.add("fruit_and_yield");
        }
        if (t.includes("tree") || t.includes("forest"))
            foci.add("trees_and_forestry");
        if (t.includes("land_use")) foci.add("land_use_and_mapping");
        if (
            t === "crop_detection" ||
            t === "crop_classification" ||
            t === "crop_segmentation" ||
            t === "crop_monitoring" ||
            t === "crop_and_weed_segmentation" ||
            t === "plant_classification" ||
            t === "plant_segmentation"
        ) {
            foci.add("crop_and_plant_id");
        }
    }
    return foci.size > 0 ? Array.from(foci).sort() : null;
}

function normalizeLocation(value: unknown): string | string[] | null {
    if (Array.isArray(value)) return toStringArray(value);
    return firstString(value);
}

export function isVlmTask(task: string | null | undefined): boolean {
    return task === "image_text_to_text";
}

function normalizeDataset(raw: unknown): Dataset | null {
    if (!isRecord(raw)) return null;

    const stats = isRecord(raw.stats) ? raw.stats : null;
    const name = firstString(raw.name, raw.dataset, raw.slug, raw.id, raw.key);
    if (!name) return null;

    const augmentedNumImages = toNumber(
        raw.augmented_num_images ??
            raw.augmented_n_images ??
            raw.augmented_image_count,
    );
    const augmentedCounterpart =
        firstString(raw.augmented_counterpart) ??
        (augmentedNumImages != null ? "yes" : "no");

    const location = normalizeLocation(raw.location);
    const country = normalizeLocation(raw.country);

    const mlTask = firstString(
        raw.machine_learning_task,
        raw.ml_task,
        raw.task,
    );
    const sensorModality =
        firstString(raw.sensor_modality, raw.sensor, raw.modality) ??
        toStringArray(raw.sensor_modality)?.join(", ") ??
        null;
    const qaType = toStringArray(raw.qa_type);
    const isVlm = isVlmTask(mlTask) || Boolean(qaType?.length);

    const agriculturalTask =
        toStringArray(raw.agricultural_task) ??
        firstString(raw.agricultural_task, raw.ag_task);

    return {
        name,
        machine_learning_task: mlTask,
        source: firstString(raw.source),
        hosting: hostingFor(firstString(raw.source)),
        agricultural_task: agriculturalTask,
        display_ag_focus: normalizeAgFocus(agriculturalTask),
        location,
        country,
        display_location: country ?? location,
        lat_lon: normalizeLocation(raw.lat_lon),
        imaging_equipment: normalizeLocation(raw.imaging_equipment),
        collection_period: normalizeLocation(raw.collection_period),
        environment:
            firstString(
                raw.environment,
                raw.env,
                raw.image_environment,
            )?.toLowerCase() ?? null,
        augmented_counterpart: augmentedCounterpart,
        crop_types:
            toStringArray(raw.crop_types ?? raw.cropType ?? raw.crop_type)
                ?.map((c) => c.trim().toLowerCase())
                .filter((c) => c && !/^\+.*\b(more|others?)\b/i.test(c)) ??
            null,
        sensor_modality: sensorModality,
        display_modality: sensorModality
            ? Array.from(
                  new Set(
                      sensorModality
                          .split(",")
                          .map((entry) => entry.trim().toLowerCase())
                          .filter(Boolean),
                  ),
              )
            : null,
        real_or_synthetic: firstString(
            raw.real_or_synthetic,
            raw.real_synthetic,
        ),
        platform: parsePlatform(raw.platform),
        input_data_format: firstString(raw.input_data_format, raw.input_format),
        annotation_format: firstString(raw.annotation_format),
        num_images: toNumber(raw.num_images ?? raw.n_images ?? raw.image_count),
        augmented_num_images: augmentedNumImages,
        augmented_zip_size_bytes: toNumber(
            raw.augmented_zip_size_bytes ?? raw.augmentedZipSizeBytes,
        ),
        documentation: firstString(
            raw.documentation,
            raw.docs_url,
            raw.doc_url,
            raw.url,
        ),
        description: firstString(raw.description),
        classes: toText(raw.classes),
        stats_mean: toNumberArray(raw.stats_mean ?? stats?.mean),
        stats_std: toNumberArray(raw.stats_std ?? stats?.std),
        examples_image_url: firstString(
            raw.examples_image_url,
            raw.example_image_url,
            raw.examples_url,
            raw.image_url,
        ),
        point_cloud_sample_url: firstString(
            raw.point_cloud_sample_url,
            raw.point_cloud_url,
        ),
        license: firstString(raw.license),
        citation: firstString(raw.citation),
        bibtex: firstString(raw.bibtex),
        parent_dataset: firstString(raw.parent_dataset, raw.parentDataset),
        child_crop_types: null,
        zip_size_bytes: toNumber(raw.zip_size_bytes ?? raw.zipSizeBytes ?? raw.data_size_bytes),
        data_link: firstString(raw.data_link),
        num_files: toNumber(raw.num_files),
        hosted_in_original_form:
            typeof raw.hosted_in_original_form === "boolean" ? raw.hosted_in_original_form : null,
        hf_link: firstString(raw.hf_link, raw.huggingface_link, raw.hf_url),
        dataset_type: isVlm ? "vlm" : "vision",
        qa_type: qaType,
        conversation_type: toStringArray(raw.conversation_type),
        num_qa_pairs: toNumber(raw.num_qa_pairs),
        hf_configs: toStringArray(raw.hf_configs),
        source_datasets: toStringArray(
            (raw.composition as Record<string, unknown> | undefined)
                ?.source_datasets,
        ),
    };
}

function mergeDataset(current: Dataset, incoming: Dataset): Dataset {
    return {
        name: current.name,
        machine_learning_task:
            current.machine_learning_task ?? incoming.machine_learning_task,
        source: current.source ?? incoming.source,
        hosting: hostingFor(current.source ?? incoming.source),
        agricultural_task:
            current.agricultural_task ?? incoming.agricultural_task,
        display_ag_focus:
            current.display_ag_focus ?? incoming.display_ag_focus,
        location: current.location ?? incoming.location,
        country: current.country ?? incoming.country,
        display_location: current.display_location ?? incoming.display_location,
        lat_lon: current.lat_lon ?? incoming.lat_lon,
        imaging_equipment: current.imaging_equipment ?? incoming.imaging_equipment,
        collection_period: current.collection_period ?? incoming.collection_period,
        environment: current.environment ?? incoming.environment,
        augmented_counterpart:
            current.augmented_counterpart ?? incoming.augmented_counterpart,
        crop_types: current.crop_types ?? incoming.crop_types,
        sensor_modality: current.sensor_modality ?? incoming.sensor_modality,
        display_modality: current.display_modality ?? incoming.display_modality,
        real_or_synthetic:
            current.real_or_synthetic ?? incoming.real_or_synthetic,
        platform:
            current.platform || incoming.platform
                ? Array.from(
                      new Set([
                          ...(current.platform ?? []),
                          ...(incoming.platform ?? []),
                      ]),
                  )
                : null,
        input_data_format:
            current.input_data_format ?? incoming.input_data_format,
        annotation_format:
            current.annotation_format ?? incoming.annotation_format,
        num_images: current.num_images ?? incoming.num_images,
        augmented_num_images:
            current.augmented_num_images ?? incoming.augmented_num_images,
        augmented_zip_size_bytes:
            current.augmented_zip_size_bytes ??
            incoming.augmented_zip_size_bytes,
        documentation: current.documentation ?? incoming.documentation,
        description: current.description ?? incoming.description,
        classes: current.classes ?? incoming.classes,
        stats_mean: current.stats_mean ?? incoming.stats_mean,
        stats_std: current.stats_std ?? incoming.stats_std,
        examples_image_url:
            current.examples_image_url ?? incoming.examples_image_url,
        point_cloud_sample_url:
            current.point_cloud_sample_url ?? incoming.point_cloud_sample_url,
        license: current.license ?? incoming.license,
        citation: current.citation ?? incoming.citation,
        bibtex: current.bibtex ?? incoming.bibtex,
        parent_dataset: current.parent_dataset ?? incoming.parent_dataset,
        child_crop_types: current.child_crop_types ?? incoming.child_crop_types,
        zip_size_bytes: current.zip_size_bytes ?? incoming.zip_size_bytes,
        hf_link: current.hf_link ?? incoming.hf_link,
        data_link: current.data_link ?? incoming.data_link,
        num_files: current.num_files ?? incoming.num_files,
        hosted_in_original_form: current.hosted_in_original_form ?? incoming.hosted_in_original_form,
        dataset_type:
            current.dataset_type === "vlm" || incoming.dataset_type === "vlm"
                ? "vlm"
                : "vision",
        qa_type: current.qa_type ?? incoming.qa_type,
        conversation_type:
            current.conversation_type ?? incoming.conversation_type,
        num_qa_pairs: current.num_qa_pairs ?? incoming.num_qa_pairs,
        hf_configs: current.hf_configs ?? incoming.hf_configs,
        source_datasets: current.source_datasets ?? incoming.source_datasets,
    };
}

function normalizeManifest(json: unknown): Dataset[] {
    const records = Array.isArray(json)
        ? json
        : isRecord(json)
          ? Object.values(json)
          : [];
    return records
        .map(normalizeDataset)
        .filter((entry): entry is Dataset => entry != null);
}

async function fetchManifest(manifestUrl: string): Promise<Dataset[]> {
    const response = await fetch(manifestUrl);
    if (!response.ok) {
        throw new Error(`Failed to load ${manifestUrl}`);
    }
    return normalizeManifest(await response.json());
}

export async function loadDatasets(manifestUrls: string[]): Promise<Dataset[]> {
    const results = await Promise.allSettled(
        manifestUrls.map((manifestUrl) => fetchManifest(manifestUrl)),
    );
    const merged = new Map<string, Dataset>();
    let loadedAny = false;

    for (const result of results) {
        if (result.status !== "fulfilled") continue;
        loadedAny = true;
        for (const entry of result.value) {
            const existing = merged.get(entry.name);
            merged.set(
                entry.name,
                existing ? mergeDataset(existing, entry) : entry,
            );
        }
    }

    if (loadedAny) {
        return attachChildCropTypes(Array.from(merged.values())).sort((a, b) =>
            a.name.localeCompare(b.name),
        );
    }

    const firstError = results.find(
        (result): result is PromiseRejectedResult =>
            result.status === "rejected",
    );
    throw firstError?.reason instanceof Error
        ? firstError.reason
        : new Error("Failed to load datasets");
}

export function useDatasets(): {
    data: Dataset[];
    loading: boolean;
    error: Error | null;
} {
    const [data, setData] = useState<Dataset[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const resolvedManifestUrls = DATASET_MANIFESTS.map((manifest) =>
        useBaseUrl(manifest),
    );
    // Memoized off the individual (stable) resolved URLs rather than reusing the array
    // from .map() above, which is a new reference every render and would otherwise
    // retrigger the effect below on every single render — an infinite fetch loop.
    const manifestUrls = useMemo(
        () => resolvedManifestUrls,
        resolvedManifestUrls,
    );

    useEffect(() => {
        let active = true;
        loadDatasets(manifestUrls)
            .then((next) => {
                if (!active) return;
                setData(next);
            })
            .catch((err) => {
                if (!active) return;
                setError(
                    err instanceof Error
                        ? err
                        : new Error("Failed to load datasets"),
                );
            })
            .finally(() => {
                if (!active) return;
                setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [manifestUrls]);

    return { data, loading, error };
}

function matchesFieldValue(
    value: string | string[] | null | undefined,
    values: string[],
    mode: "exact" | "containsAny",
) {
    if (value == null || values.length === 0) return false;
    // Array-valued fields (e.g. a VLM dataset's list of agricultural tasks) match when any entry
    // is one of the selected values.
    if (Array.isArray(value)) {
        return value.some((entry) => values.includes(entry));
    }
    if (mode === "containsAny") {
        return values.some((entry) =>
            value.toLowerCase().includes(entry.toLowerCase()),
        );
    }
    return values.includes(value);
}

export function filterDatasets(
    datasets: Dataset[],
    opts: {
        q?: string;
        fieldFilters?: DatasetFieldFilter[];
        mlTasks?: string[];
        agTasks?: string[];
        platforms?: string[];
        realOrSynthetic?: string[];
        includeChildren?: boolean;
    },
): Dataset[] {
    let out = datasets;

    if (opts.includeChildren === false) {
        out = out.filter((d) => !isChildDataset(d));
    }

    if (opts.q?.trim()) {
        const q = opts.q.trim().toLowerCase();
        out = out.filter((d) => {
            const locationMatches = Array.isArray(d.location)
                ? d.location.some((entry) => entry.toLowerCase().includes(q))
                : (d.location?.toLowerCase().includes(q) ?? false);
            const countryMatches = Array.isArray(d.country)
                ? d.country.some((entry) => entry.toLowerCase().includes(q))
                : (d.country?.toLowerCase().includes(q) ?? false);
            const cropMatches =
                d.crop_types?.some((entry) =>
                    entry.toLowerCase().includes(q),
                ) ?? false;
            const agTaskMatches = Array.isArray(d.agricultural_task)
                ? d.agricultural_task.some((entry) => entry.toLowerCase().includes(q))
                : (d.agricultural_task?.toLowerCase().includes(q) ?? false);
            return (
                d.name.toLowerCase().includes(q) ||
                agTaskMatches ||
                d.machine_learning_task?.toLowerCase().includes(q) ||
                d.environment?.toLowerCase().includes(q) ||
                d.augmented_counterpart?.toLowerCase().includes(q) ||
                d.platform?.some((p) => p.toLowerCase().includes(q)) ||
                countryMatches ||
                locationMatches ||
                cropMatches
            );
        });
    }

    for (const filter of opts.fieldFilters ?? []) {
        if (!filter.values?.length) continue;
        out = out.filter((dataset) =>
            matchesFieldValue(
                dataset[filter.field] as string | string[] | null | undefined,
                filter.values!,
                filter.mode ?? "exact",
            ),
        );
    }

    if (opts.mlTasks?.length) {
        out = out.filter(
            (d) =>
                d.machine_learning_task != null &&
                opts.mlTasks!.includes(d.machine_learning_task),
        );
    }
    if (opts.agTasks?.length) {
        out = out.filter(
            (d) =>
                d.agricultural_task != null &&
                (Array.isArray(d.agricultural_task)
                    ? d.agricultural_task.some((t) => opts.agTasks!.includes(t))
                    : opts.agTasks!.includes(d.agricultural_task)),
        );
    }
    if (opts.platforms?.length) {
        out = out.filter(
            (d) =>
                d.platform != null &&
                d.platform.some((p) => opts.platforms!.includes(p)),
        );
    }
    if (opts.realOrSynthetic?.length) {
        out = out.filter(
            (d) =>
                d.real_or_synthetic != null &&
                opts.realOrSynthetic!.includes(d.real_or_synthetic),
        );
    }

    return out;
}

export function useDatasetOptions(data: Dataset[]) {
    return useMemo(() => {
        const unique = (
            values: Array<string | string[] | null | undefined>,
            sort = true,
        ) => {
            const flattened = values.flatMap((value) =>
                Array.isArray(value) ? value : value != null ? [value] : [],
            );
            const set = new Set(
                flattened.filter((value) =>
                    Boolean(value && String(value).trim()),
                ),
            );
            const list = Array.from(set);
            if (sort) list.sort((a, b) => a.localeCompare(b));
            return list;
        };

        return {
            mlTasks: unique(data.map((d) => d.machine_learning_task)),
            agTasks: unique(data.map((d) => d.agricultural_task)),
            environments: unique(data.map((d) => d.environment)),
            augmentedCounterparts: unique(
                data.map((d) => d.augmented_counterpart),
            ),
            cropTypes: unique(data.flatMap((d) => d.crop_types ?? [])),
            locations: unique(data.map((d) => d.display_location)),
            platforms: unique(data.flatMap((d) => d.platform ?? [])),
            realOptions: unique(data.map((d) => d.real_or_synthetic)),
            datasetTypes: unique(data.map((d) => d.dataset_type)),
            qaTypes: unique(data.flatMap((d) => d.qa_type ?? [])),
        };
    }, [data]);
}

export function toTitleCase(value: string): string {
    return toDisplayLabel(value);
}

function parsePlatform(raw: unknown): string[] | null {
    const tokens: string[] = [];
    const pushSplit = (s: string) =>
        s.split(",").forEach((part) => {
            const t = part.trim();
            if (t) tokens.push(t);
        });
    if (Array.isArray(raw)) {
        raw.forEach((entry) => {
            if (typeof entry === "string") pushSplit(entry);
        });
    } else if (typeof raw === "string") {
        pushSplit(raw);
    }
    if (!tokens.length) return null;
    const seen = new Map<string, string>();
    for (const t of tokens) {
        const key = t.toLowerCase();
        if (!seen.has(key)) seen.set(key, toTitleCase(t));
    }
    return Array.from(seen.values());
}

export function formatDisplayLocation(
    value: string | string[] | null | undefined,
): string {
    if (value == null) return "—";
    return Array.isArray(value)
        ? value.map(toTitleCase).join(", ")
        : toTitleCase(value);
}

// Primary location label used on cards/badges: prefer the structured `country` field,
// falling back to the free-text `location` field when country wasn't extracted. Datasets spanning
// several countries or sites show a count ("7 Countries"), since the full list overflows a card.
export function formatPrimaryLocation(dataset: Pick<Dataset, 'country' | 'display_location'>): string | null {
  if (dataset.display_location == null) return null;
  if (Array.isArray(dataset.display_location)) {
    const distinct = new Set(dataset.display_location.map((entry) => entry.trim().toLowerCase()).filter(Boolean));
    if (distinct.size > 1) return `${distinct.size} ${dataset.country != null ? 'Countries' : 'Locations'}`;
  }
  const formatted = formatDisplayLocation(dataset.display_location);
  return formatted === '—' ? null : formatted;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Collapses `country` down to a single name when every entry agrees (handles both the plain
// string case and an array like ["Bangladesh", "Bangladesh"]); returns null when the dataset
// spans more than one country, since there's then no single name to drop from the location text.
function getSingleCountry(country: string | string[] | null): string | null {
  if (country == null) return null;
  const list = Array.isArray(country) ? country : [country];
  const unique = Array.from(new Set(list.map((entry) => entry.trim()).filter(Boolean)));
  return unique.length === 1 ? unique[0] : null;
}

function stripTrailingCountry(location: string, country: string): string {
  const suffix = new RegExp(`\\s*,?\\s*${escapeRegExp(country)}\\s*$`, 'i');
  const stripped = location.replace(suffix, '').trim();
  return stripped || location;
}

// One entry per `location` string, each with the trailing ", <country>" removed when the whole
// dataset is confined to a single country (redundant once that country is already shown elsewhere).
export function formatLocationList(dataset: Pick<Dataset, 'location' | 'country'>): string[] | null {
  const locations = Array.isArray(dataset.location) ? dataset.location : dataset.location ? [dataset.location] : [];
  if (locations.length === 0) return null;

  const singleCountry = getSingleCountry(dataset.country);
  if (!singleCountry) return locations;

  return locations.map((entry) => stripTrailingCountry(entry, singleCountry));
}

function toDMS(value: number, positiveLetter: string, negativeLetter: string): string {
  const dir = value < 0 ? negativeLetter : positiveLetter;
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60;
  return `${deg}°${min}'${sec.toFixed(1)}"${dir}`;
}

// Renders each `lat_lon` entry as a readable "12°50'26.2"N, 80°09'12.2"E" string. Entries that
// don't parse fall back to the raw source text rather than being dropped.
export function formatCoordinateList(value: string | string[] | null): string[] | null {
  const entries = Array.isArray(value) ? value : value ? [value] : [];
  if (entries.length === 0) return null;

  return entries.map((entry) => {
    const parsed = parseLatLon(entry);
    if (!parsed) return entry;
    return `${toDMS(parsed.lat, 'N', 'S')}, ${toDMS(parsed.lon, 'E', 'W')}`;
  });
}

export interface DatasetStats {
    datasetCount: number;
    imageCount: number;
    taskTypeCount: number;
    cropCount: number;
}

// `parent_dataset` means two different things depending on the record. On vision datasets it
// marks a child/augmented variant of another AgML dataset, which shouldn't be counted or listed
// separately. On VLM records it's a pointer to the upstream source the dataset was built from
// (a Hugging Face repo slug), and those are standalone top-level datasets — so reading the field
// as "this is a child" there wrongly hid all six of them from the counts and listings.
export function isChildDataset(dataset: Dataset): boolean {
    return Boolean(dataset.parent_dataset) && dataset.dataset_type !== "vlm";
}

// Child dataset names are "<parent>/<species_slug>", e.g. "iNatAg-mini/abelmoschus_esculentus".
// Turns the slug into a readable crop/species name for display.
function speciesNameFromChild(dataset: Dataset): string | null {
    const slug = dataset.name.split("/").pop();
    if (!slug) return null;
    return toTitleCase(slug.replace(/_/g, " "));
}

// Rolls each parent's children's species names up onto that parent's `child_crop_types`, so the
// crop/species info stays visible on the parent's card even though the children are filtered out
// of search results by `isChildDataset`/`includeChildren`. Mutates nothing — returns a new array.
export function attachChildCropTypes(datasets: Dataset[]): Dataset[] {
    const byParent = new Map<string, Set<string>>();
    for (const dataset of datasets) {
        if (!isChildDataset(dataset)) continue;
        const species = speciesNameFromChild(dataset);
        if (!species) continue;
        const parentName = dataset.parent_dataset!;
        if (!byParent.has(parentName)) byParent.set(parentName, new Set());
        byParent.get(parentName)!.add(species);
    }
    if (byParent.size === 0) return datasets;

    return datasets.map((dataset) => {
        const species = byParent.get(dataset.name);
        if (!species) return dataset;
        return {
            ...dataset,
            child_crop_types: Array.from(species).sort((a, b) => a.localeCompare(b)),
        };
    });
}

// Key for counting *distinct* datasets: child variants collapse onto their parent so an
// augmented counterpart isn't counted twice, while VLM records key on their own name rather
// than the upstream repo slug (which names a Hugging Face repo, not an AgML dataset).
export function datasetGroupKey(dataset: Dataset): string {
    return isChildDataset(dataset) ? dataset.parent_dataset! : dataset.name;
}

// Shared by the homepage stats row and the dataset search page's hero stats, so both
// report the same real numbers instead of two slightly different ad-hoc counts.
export function computeDatasetStats(datasets: Dataset[]): DatasetStats {
    const topLevel = datasets.filter((dataset) => !isChildDataset(dataset));
    const imageCount = topLevel
        .filter((dataset) => !dataset.name.startsWith("iNatAg-mini"))
        .reduce((sum, dataset) => sum + (dataset.num_images ?? 0), 0);
    const taskTypeCount = new Set(
        datasets
            .map((dataset) => dataset.machine_learning_task)
            .filter((task): task is string => Boolean(task)),
    ).size;
    // Distinct crops named by top-level datasets. Species rolled up from child datasets
    // (`child_crop_types`) are left out: iNatAg alone contributes ~2,900 wild plant species,
    // which would swamp the count and aren't crops.
    const cropCount = new Set(
        topLevel
            .flatMap((dataset) => dataset.crop_types ?? [])
            .map((crop) => crop.trim().toLowerCase())
            .filter(Boolean),
    ).size;

    return {
        datasetCount: topLevel.length,
        imageCount,
        taskTypeCount,
        cropCount,
    };
}

export interface DistributionEntry {
    key: string;
    label: string;
    count: number;
}

// Top `limit` agricultural task types by number of (top-level) datasets tagged with them.
export function computeAgriculturalTaskDistribution(
    datasets: Dataset[],
    limit = 10,
): DistributionEntry[] {
    const topLevel = datasets.filter((dataset) => !isChildDataset(dataset));
    const counts = new Map<string, number>();
    for (const dataset of topLevel) {
        if (!dataset.agricultural_task) continue;
        for (const task of [dataset.agricultural_task].flat()) {
            counts.set(task, (counts.get(task) ?? 0) + 1);
        }
    }
    return Array.from(counts.entries())
        .map(([key, count]) => ({ key, label: toTitleCase(key), count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
        .slice(0, limit);
}

// Top `limit` crop types by number of (top-level) datasets that include them — a dataset
// covering several crops counts once toward each. Child datasets fold their species names up
// onto `child_crop_types` (see attachChildCropTypes), so those count toward the parent instead.
export function computeCropDistribution(
    datasets: Dataset[],
    limit = 12,
): DistributionEntry[] {
    const topLevel = datasets.filter((dataset) => !isChildDataset(dataset));
    const counts = new Map<string, number>();
    for (const dataset of topLevel) {
        const crops = new Set([
            ...(dataset.crop_types ?? []),
            ...(dataset.child_crop_types ?? []),
        ]);
        for (const crop of crops) {
            counts.set(crop, (counts.get(crop) ?? 0) + 1);
        }
    }
    return Array.from(counts.entries())
        .map(([key, count]) => ({ key, label: toTitleCase(key), count }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
        .slice(0, limit);
}