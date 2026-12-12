import { Bot } from 'lucide-react';
import LegalLayout, { H2, P, UL } from './LegalLayout.jsx';

export default function AiDisclosure() {
  return (
    <LegalLayout
      title="AI disclosure"
      summary={
        <p className="mt-2">
          Parts of Faultline&apos;s output are written by an AI model. They are always labeled, can
          be wrong, and your code is never used to train AI.
        </p>
      }
    >
      <H2 id="what">What is AI-generated</H2>
      <UL>
        <li>
          <strong>Findings with source &quot;llm&quot;:</strong> shown with an{' '}
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-500/15 dark:text-violet-200">
            <Bot className="h-3 w-3" aria-hidden="true" /> AI-generated
          </span>{' '}
          label in the dashboard, and marked &quot;AI-generated, may be wrong&quot; in GitHub
          comments.
        </li>
        <li>
          <strong>Fix pull requests and patches:</strong> the code is written by the AI model. Every
          fix pull request starts with an &quot;AI-generated change&quot; notice.
        </li>
      </UL>
      <H2 id="not">What is not AI-generated</H2>
      <P>
        Secret detection (Gitleaks), static analysis (ESLint, Semgrep) and the Bug Risk Score
        (computed from git history with a fixed formula) are deterministic tools, not AI.
      </P>
      <H2 id="limits">Limits</H2>
      <P>
        AI findings can be false alarms or miss real bugs. A fix is opened only if your
        repository&apos;s tests pass in our sandbox. That does not prove it is correct or secure. A
        person should review every change before it is merged.
      </P>
      <H2 id="data">Your data</H2>
      <P>
        The model is Google Gemini, used through its paid API, where Google does not use prompts or
        responses to improve its products. Faultline&apos;s AI features do not run on the unpaid
        tier. We do not train or fine-tune any model on your code.
      </P>
    </LegalLayout>
  );
}
