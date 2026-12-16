import Layout from '@theme/Layout';
import { DatasetBenchmarksView } from '../../components/DatasetBenchmarksView';
import { DatasetsViewNav } from '../../components/DatasetsViewNav';
import { useAllBenchmarks } from '../../lib/benchmarks';
import styles from '../leaderboard/index.module.css';

/* Dataset quality: how hard and how clean each dataset is. It scores datasets, not models, so it sits under Datasets. */
export default function DatasetQualityPage() {
	const { data, loading } = useAllBenchmarks();
	return (
		<Layout
			title="Dataset Quality"
			description="Structural quality, content difficulty, diversity and annotation reliability across AgML image classification datasets."
		>
			<div className={styles.page}>
				<DatasetsViewNav active="quality" />
				<DatasetBenchmarksView results={data} loading={loading} />
			</div>
		</Layout>
	);
}
