import { useMemo, useState } from 'react';
import Link from '@docusaurus/Link';
import { useHistory } from '@docusaurus/router';
import { DatasetMap } from './DatasetMap';
import { TaxonomyTreeDiagram } from './TaxonomyTreeDiagram';
import { isChildDataset, useDatasets } from '../lib/datasets';
import { ISO3_NAME } from '../lib/geo';
import { useCountryShapes, useTaxonomyData } from '../lib/collectionCode';
import { buildTree, resolveDatasets, TREE_KINDS, type TaxonomyDatasetInput, type TreeKind } from '../lib/taxonomy';
import styles from './HomepageExplorePreview.module.css';

type PreviewView = 'map' | 'tree';

export function HomepageExplorePreview() {
  const history = useHistory();
  const { data } = useDatasets();
  const { shapes, error: geoError } = useCountryShapes();
  const { taxonomy, inatag } = useTaxonomyData();
  const [view, setView] = useState<PreviewView>('map');
  const [kind, setKind] = useState<TreeKind>('role');

  const topLevelDatasets = useMemo(
    () => (Array.isArray(data) ? data.filter((d) => !isChildDataset(d)) : []),
    [data]
  );

  const tree = useMemo(() => {
    if (!taxonomy || topLevelDatasets.length === 0) return null;
    const inputs: TaxonomyDatasetInput[] = topLevelDatasets.map((d) => ({
      name: d.name,
      crop_types: d.crop_types,
    }));
    const resolved = resolveDatasets(inputs, taxonomy, inatag);
    return buildTree(kind, resolved.resolved, taxonomy, { includeINatAg: false });
  }, [taxonomy, inatag, topLevelDatasets, kind]);

  return (
    <div className={styles.previewWrap}>
      <div className={styles.previewBar}>
        <div className={styles.viewSwitch} role="tablist" aria-label="Explore visualization">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'map'}
            className={`${styles.viewTab} ${view === 'map' ? styles.viewTabActive : ''}`}
            onClick={() => setView('map')}
          >
            Global Map
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'tree'}
            className={`${styles.viewTab} ${view === 'tree' ? styles.viewTabActive : ''}`}
            onClick={() => setView('tree')}
          >
            Taxonomy Tree
          </button>
        </div>

        {view === 'tree' && (
          <div className={styles.kindTabs} role="tablist" aria-label="Taxonomy grouping">
            {TREE_KINDS.map((t) => (
              <button
                key={t.kind}
                type="button"
                role="tab"
                aria-selected={kind === t.kind}
                className={`${styles.kindTab} ${kind === t.kind ? styles.kindTabActive : ''}`}
                onClick={() => setKind(t.kind)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <Link className={styles.fullLink} to={`/datasets/explore?view=${view}${view === 'tree' ? `&tree=${kind}` : ''}`}>
          Open full explorer →
        </Link>
      </div>

      <div className={styles.canvas}>
        {view === 'map' ? (
          geoError ? (
            <p className={styles.placeholder}>Map unavailable: {geoError.message}</p>
          ) : !shapes || topLevelDatasets.length === 0 ? (
            <p className={styles.placeholder}>Loading global dataset map…</p>
          ) : (
            <DatasetMap
              datasets={topLevelDatasets}
              shapes={shapes}
              selectedCountry={null}
              onSelectCountry={(iso) => {
                if (iso && ISO3_NAME[iso]) {
                  history.push(`/datasets?location=${encodeURIComponent(ISO3_NAME[iso])}`);
                }
              }}
              onOpenDataset={(name) => history.push(`/datasets?dataset=${encodeURIComponent(name)}`)}
            />
          )
        ) : !tree ? (
          <p className={styles.placeholder}>Loading taxonomy tree…</p>
        ) : (
          <TaxonomyTreeDiagram
            root={tree.root}
            onSelect={(id) => {
              const params = new URLSearchParams();
              params.set('tree', kind);
              if (id) params.set('node', id);
              history.push(`/datasets?${params.toString()}`);
            }}
          />
        )}
      </div>
    </div>
  );
}
