import LegalLayout, { H2, P, Table } from './LegalLayout.jsx';

const REPO = 'https://github.com/SARTHAK-KAPOOR17/CodeOracle/blob/main/THIRD_PARTY_NOTICES.md';

export default function Licenses() {
  return (
    <LegalLayout
      title="Open-source licenses"
      summary={
        <p className="mt-2">
          Faultline is built on open-source software. The full list of packages, versions and
          licenses is in{' '}
          <a
            href={REPO}
            className="font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300"
          >
            THIRD_PARTY_NOTICES.md
          </a>
          , generated from the installed packages.
        </p>
      }
    >
      <H2 id="main">Main components</H2>
      <Table
        head={['Component', 'Used for', 'License']}
        rows={[
          ['React, React Router, TanStack Query', 'Web app', 'MIT'],
          ['Recharts', 'Charts', 'MIT'],
          ['Lucide', 'Icons', 'ISC'],
          ['Tailwind CSS', 'Styling', 'MIT'],
          ['Express, Mongoose, BullMQ, Octokit, pino', 'API and worker', 'MIT'],
          ['FastAPI, Pydantic, tree-sitter', 'Analyzer', 'MIT'],
          ['Google Gen AI SDK', 'Gemini API client', 'Apache-2.0'],
          ['Gitleaks', 'Secret detection', 'MIT'],
          ['ESLint', 'JavaScript static analysis', 'MIT'],
          ['Semgrep CLI', 'Static analysis engine, run as a separate program', 'LGPL-2.1'],
          ['Faultline Semgrep rules', 'Security rules used by default', 'Written for Faultline'],
        ]}
      />
      <H2 id="fonts">Fonts and images</H2>
      <P>
        Faultline uses the fonts already installed on your device and downloads none. The logo and
        illustrations are original to Faultline. We show no customer logos, testimonials or reviews.
      </P>
    </LegalLayout>
  );
}
