import { useParams } from 'react-router-dom';
import AnalysisView from '../components/AnalysisView.jsx';
import DemoShell from '../components/layout/DemoShell.jsx';
import { useDemoAnalysis } from '../hooks/useDemo.js';

/** One sample analysis, read-only (no Re-run). */
export default function DemoAnalysis() {
  const { id } = useParams();
  const query = useDemoAnalysis(id);
  return (
    <DemoShell>
      <AnalysisView query={query} repoHref={() => '/demo'} />
    </DemoShell>
  );
}
