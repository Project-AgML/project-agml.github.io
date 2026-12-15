import { Redirect } from '@docusaurus/router';

// /benchmark (singular) -> /benchmarks
export default function BenchmarkRedirect() {
	return <Redirect to="/benchmarks" />;
}
