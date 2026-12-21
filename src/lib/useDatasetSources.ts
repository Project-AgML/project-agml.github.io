import { useEffect, useState } from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { buildSourceIndex, EMPTY_SOURCE_INDEX } from './datasetSources';
import type { DatasetSourceIndex } from './datasetSources';

/** Stays empty if the file fails to load, so dataset and model details still render without it. */
export function useDatasetSources(): DatasetSourceIndex {
  const url = useBaseUrl('/data/dataset_sources.json');
  const [index, setIndex] = useState<DatasetSourceIndex>(EMPTY_SOURCE_INDEX);

  useEffect(() => {
    let active = true;
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load dataset sources');
        return response.json();
      })
      .then((json) => {
        if (active) setIndex(buildSourceIndex(json));
      })
      .catch((err) => console.error(err));
    return () => {
      active = false;
    };
  }, [url]);

  return index;
}
