import { useMemo } from 'react';
import { ancestorsOf, TREE_KINDS } from '../lib/taxonomy';
import type { TaxonomyTree, TreeKind, TreeNode } from '../lib/taxonomy';
import styles from './TaxonomyGroupSelect.module.css';

const KIND_SHORT_LABELS: Record<TreeKind, string> = {
  role: 'Role',
  group: 'Crop Group',
  botanical: 'Botanical',
};

// "Plant group" filter: pick a taxonomy (role / crop group / botanical), then a node in its top two
// levels. Counts are distinct datasets with results under the other active filters. A node picked
// deeper (e.g. by drilling into the heatmap) is added to the list and shown as a breadcrumb.
export function TaxonomyGroupSelect({
  tree,
  kind,
  onKindChange,
  nodeId,
  onNodeChange,
  available,
  label = 'Plant group',
}: {
  tree: TaxonomyTree | null;
  kind: TreeKind;
  onKindChange: (kind: TreeKind) => void;
  nodeId: string;
  onNodeChange: (id: string) => void;
  available: Set<string>;
  label?: string;
}) {
  const selected: TreeNode | null = (nodeId && tree?.byId.get(nodeId)) || null;

  const options = useMemo(() => {
    if (!tree) return [];
    const count = (node: TreeNode) => {
      let n = 0;
      for (const name of node.datasets) if (available.has(name)) n += 1;
      return n;
    };
    const items: { id: string; label: string; count: number; depth: number }[] = [];
    for (const child of tree.root.children) {
      const childCount = count(child);
      if (childCount > 0 || child.id === nodeId) items.push({ id: child.id, label: child.label, count: childCount, depth: 0 });
      for (const grand of child.children) {
        const grandCount = count(grand);
        if (grandCount > 0 || grand.id === nodeId) items.push({ id: grand.id, label: grand.label, count: grandCount, depth: 1 });
      }
    }
    if (selected && !items.some((item) => item.id === selected.id)) {
      const path = [...ancestorsOf(selected).filter((node) => node.id), selected].map((node) => node.label).join(' › ');
      items.push({ id: selected.id, label: path, count: count(selected), depth: 0 });
    }
    return items;
  }, [tree, available, nodeId, selected]);

  if (!tree) return null;

  const crumbs = selected ? [...ancestorsOf(selected).filter((node) => node.id), selected] : [];
  const kindMeta = TREE_KINDS.find((t) => t.kind === kind);

  return (
    <div className={styles.box}>
      <p className={styles.label}>{label}</p>
      <div className={styles.kindRow} role="tablist" aria-label="Taxonomy grouping">
        {TREE_KINDS.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            aria-selected={kind === t.kind}
            title={t.description}
            className={`${styles.kindButton} ${kind === t.kind ? styles.kindButtonActive : ''}`}
            onClick={() => onKindChange(t.kind)}
          >
            {KIND_SHORT_LABELS[t.kind]}
          </button>
        ))}
      </div>
      <select
        className={styles.select}
        aria-label={`${label}: ${kindMeta?.label ?? ''}`}
        value={nodeId}
        onChange={(event) => onNodeChange(event.target.value)}
      >
        <option value="">All ({available.size})</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.depth === 1 ? `  └ ${option.label}` : option.label} ({option.count})
          </option>
        ))}
      </select>
      {crumbs.length > 0 && (
        <div className={styles.crumbs}>
          {crumbs.map((node, index) => (
            <span key={node.id} className={styles.crumbItem}>
              {index > 0 && <span aria-hidden="true">›</span>}
              {index < crumbs.length - 1 ? (
                <button type="button" className={styles.crumbLink} onClick={() => onNodeChange(node.id)}>
                  {node.label}
                </button>
              ) : (
                <strong>{node.label}</strong>
              )}
            </span>
          ))}
          <button type="button" className={styles.crumbClear} onClick={() => onNodeChange('')} aria-label="Clear plant group">
            ✕
          </button>
        </div>
      )}
      {kind === 'group' && <p className={styles.hint}>Crop groups cover crops only. Use Role for weeds and trees.</p>}
    </div>
  );
}
