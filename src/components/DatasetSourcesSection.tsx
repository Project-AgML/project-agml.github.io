import { useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import Link from '@docusaurus/Link';
import { datasetHref, isLinked, linkedFirst } from '../lib/datasetSources';
import type { DatasetSource } from '../lib/datasetSources';
import { useDatasetSources } from '../lib/useDatasetSources';
import { toNameTitleCase } from '../lib/labelOverrides';
import modalStyles from './DatasetMetadataModal.module.css';
import styles from './DatasetSourcesSection.module.css';

const INITIAL_SHOW = 10;

type OnSelect = ((datasetName: string) => void) | undefined;

function AgmlLink({ name, title, className, onSelect, children }: {
  name: string;
  title?: string;
  className?: string;
  onSelect: OnSelect;
  children: ReactNode;
}) {
  const onClick = (event: MouseEvent) => {
    // Swap the open modal in place, but leave open-in-new-tab clicks to the browser.
    if (!onSelect || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onSelect(name);
  };
  return (
    <Link to={datasetHref(name)} title={title ?? `Open ${name}`} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}

function SourceChip({ source, onSelect }: { source: DatasetSource; onSelect: OnSelect }) {
  const { status, names, note } = source.agml;
  const label = toNameTitleCase(source.name);
  if (isLinked(source)) {
    const likely = status === 'related_in_agml';
    return (
      <span className={`${modalStyles.tag} ${styles.linked} ${likely ? styles.likely : ''}`}>
        <AgmlLink name={names[0]} title={note ?? undefined} onSelect={onSelect}>{label}</AgmlLink>
        {likely && ' (likely match)'}
        {names.slice(1).map((name, index) => (
          <span key={name}>
            {' · '}
            <AgmlLink name={name} onSelect={onSelect}>entry {index + 2}</AgmlLink>
          </span>
        ))}
      </span>
    );
  }
  if (source.link) {
    return (
      <a className={modalStyles.tag} href={source.link} target="_blank" rel="noreferrer" title="Not in AgML: opens the original source">
        {label} ↗
      </a>
    );
  }
  return <span className={modalStyles.tag} title={note ?? undefined}>{label}</span>;
}

function ExpandableChips<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = items.length - INITIAL_SHOW;
  return (
    <div className={modalStyles.badgeWrap}>
      {(expanded ? items : items.slice(0, INITIAL_SHOW)).map(render)}
      {!expanded && hidden > 0 && (
        <button type="button" className={modalStyles.expandButton} onClick={() => setExpanded(true)}>
          +{hidden} more
        </button>
      )}
    </div>
  );
}

// "Source datasets" (what this dataset was built from) and "Also included in" (composite datasets
// that reuse this one), both linking to the matching AgML entries.
export function DatasetSourcesSection({
  datasetName,
  fallbackSources,
  onSelectDataset,
}: {
  datasetName: string;
  /** Plain source names from the dataset record, shown when dataset_sources.json has no entry. */
  fallbackSources: string[] | null;
  onSelectDataset?: (datasetName: string) => void;
}) {
  const { compositions, includedIn } = useDatasetSources();
  const composition = compositions.get(datasetName);
  const sources = linkedFirst(composition?.sources ?? []);
  const linkedCount = sources.filter(isLinked).length;
  const composites = includedIn.get(datasetName) ?? [];

  return (
    <>
      {composition ? (
        <section className={modalStyles.section}>
          <h3 className={modalStyles.sectionTitle}>Source datasets ({sources.length})</h3>
          <p className={styles.caption}>
            This dataset contains samples from the sources below
            {linkedCount > 0 && `; ${linkedCount} of ${sources.length} can be opened in AgML`}.
            {composition.note && ` ${composition.note}`}
            {composition.reference && (
              <>
                {' '}
                <a href={composition.reference} target="_blank" rel="noreferrer">Reference</a>
              </>
            )}
          </p>
          <ExpandableChips
            items={sources}
            render={(source) => <SourceChip key={source.name} source={source} onSelect={onSelectDataset} />}
          />
        </section>
      ) : fallbackSources && fallbackSources.length > 0 ? (
        <section className={modalStyles.section}>
          <h3 className={modalStyles.sectionTitle}>Source datasets ({fallbackSources.length})</h3>
          <ExpandableChips
            items={fallbackSources}
            render={(name) => <span key={name} className={modalStyles.tag}>{toNameTitleCase(name)}</span>}
          />
        </section>
      ) : null}

      {composites.length > 0 && (
        <section className={modalStyles.section}>
          <h3 className={modalStyles.sectionTitle}>Also included in ({composites.length})</h3>
          <p className={styles.caption}>
            These datasets reuse samples from this one. Check for overlap before training on one and testing on another.
          </p>
          <ExpandableChips
            items={composites}
            render={({ name, confirmed }) => (
              <span key={name} className={`${modalStyles.tag} ${styles.linked} ${confirmed ? '' : styles.likely}`}>
                <AgmlLink name={name} onSelect={onSelectDataset}>{name}</AgmlLink>
                {!confirmed && ' (likely)'}
              </span>
            )}
          />
        </section>
      )}
    </>
  );
}
