import { Link } from 'react-router-dom';
import { COMPANY } from '../../legal/company.js';
import LegalLayout, { A, H2, P, UL } from './LegalLayout.jsx';

const mail = `mailto:${COMPANY.email}`;
const link = 'font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300';

export default function Terms() {
  return (
    <LegalLayout
      title="Terms of Service"
      summary={
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            Faultline is free. There are no paid plans, subscriptions, renewals or hidden fees.
          </li>
          <li>You keep all rights to your code.</li>
          <li>
            Findings and fixes, especially AI-generated ones, can be wrong. Review before you merge.
          </li>
          <li>The service is provided as is, with no uptime guarantee.</li>
          <li>You can delete your account at any time in Settings.</li>
        </ul>
      }
    >
      <H2 id="agreement">1. Agreement</H2>
      <P>
        These terms are an agreement between you and {COMPANY.name} (&quot;we&quot;) for the use of
        Faultline. You accept them when you create an account, or when you tick the box asking you
        to. If you use Faultline for an organization, you confirm you may accept these terms for it.
        Our{' '}
        <Link to="/legal/privacy" className={link}>
          Privacy Policy
        </Link>{' '}
        explains how we handle personal data.
      </P>

      <H2 id="service">2. The service</H2>
      <P>
        Faultline is a GitHub App. It reviews pull requests on the repositories you choose: it scans
        for leaked secrets, runs static analysis and, if turned on, an AI review. It computes a risk
        score and may propose fixes that it tests in an isolated sandbox. It posts results as
        comments, checks and pull requests in your repositories.
      </P>

      <H2 id="account">3. Your account</H2>
      <UL>
        <li>
          Give accurate information, and keep your password, authenticator and recovery codes safe.
        </li>
        <li>
          You are responsible for activity on your account. Tell us at once about unauthorized use.
        </li>
        <li>Install Faultline only on repositories you are allowed to share with it.</li>
      </UL>

      <H2 id="content">4. Your code</H2>
      <P>
        You keep all rights to your code and data. You give us a limited, non-exclusive license to
        copy and process it only as needed to provide Faultline to you. This license ends when the
        data is deleted. We do not use your code to train AI models.
      </P>

      <H2 id="use">5. Acceptable use</H2>
      <P>Do not:</P>
      <UL>
        <li>break the law, or infringe the rights of others;</li>
        <li>
          try to get around rate limits, security or the sandbox, or access other users&apos; data;
        </li>
        <li>use Faultline to attack, overload or scan systems you do not own;</li>
        <li>submit malware, except as test cases in your own repositories.</li>
      </UL>

      <H2 id="ai">6. AI output and fixes</H2>
      <P>
        Findings, risk scores and fixes are automated suggestions. AI-generated ones are labeled and
        can be wrong or incomplete. Tests passing in our sandbox does not prove a fix is correct or
        secure. You decide what to merge, and you are responsible for reviewing it first. See the{' '}
        <Link to="/legal/ai" className={link}>
          AI disclosure
        </Link>
        .
      </P>

      <H2 id="fees">7. Fees, refunds and cancellation</H2>
      <P>
        Faultline is currently free. We do not charge you, and there is no subscription,
        auto-renewal, trial that converts to a paid plan, or hidden fee. As nothing is charged,
        there is nothing to refund.
      </P>
      <P>
        If we ever introduce paid plans, we will announce them at least 30 days ahead and never
        charge you without your explicit agreement. We will show the full price, including taxes and
        renewal terms, before you buy. You will be able to cancel online as easily as you signed up,
        and we will publish a refund policy first.
      </P>

      <H2 id="availability">8. Availability and changes</H2>
      <P>
        We aim to keep Faultline running, but we do not guarantee any level of uptime or
        availability, and there is no service level agreement. The service may be interrupted for
        maintenance, by outages of GitHub or our providers, or for other reasons. We may change or
        stop features. If we stop the service entirely, we will give reasonable notice where
        possible so you can download your data.
      </P>

      <H2 id="ending">9. Ending the agreement</H2>
      <P>
        You can stop at any time: uninstall the GitHub App, or delete your account in Settings,
        which also deletes your data. We may suspend or close accounts that break these terms or put
        the service or other users at risk. Where possible, we will tell you why first.
      </P>

      <H2 id="ip">10. Our software and copyright complaints</H2>
      <P>
        Faultline&apos;s software, name and logo are ours or our licensors&apos;. Open-source
        components are used under their own licenses (see{' '}
        <Link to="/legal/licenses" className={link}>
          open-source licenses
        </Link>
        ). If you believe content handled by Faultline infringes your copyright, send a notice to{' '}
        <A href={mail}>{COMPANY.email}</A>. Include the work, where the infringing material is, your
        contact details, and a statement that you believe in good faith that the use is not
        authorized.
      </P>

      <H2 id="warranty">11. Disclaimer</H2>
      <P>
        To the extent the law allows, Faultline is provided &quot;as is&quot; and &quot;as
        available&quot;, without warranties of any kind. This includes warranties that it will find
        all bugs or secrets, or that its fixes are correct. Nothing in these terms limits rights you
        have as a consumer that cannot be limited by contract.
      </P>

      <H2 id="liability">12. Limitation of liability</H2>
      <P>
        To the extent the law allows, we are not liable for indirect or consequential losses, lost
        profits or lost data. Our total liability for any claim about Faultline is limited to
        100&nbsp;USD, since the service is free. This does not limit liability for death or personal
        injury caused by negligence, fraud, or anything else that cannot be limited by law.
      </P>

      <H2 id="law">13. Governing law</H2>
      <P>
        These terms are governed by the laws of {COMPANY.jurisdiction}, except where the law of your
        country of residence gives you mandatory protection.
      </P>

      <H2 id="changes">14. Changes to these terms</H2>
      <P>
        If we change these terms in a way that matters, we update the effective date and ask you to
        accept the new version before you continue using the dashboard. You can still download or
        delete your data without accepting.
      </P>

      <H2 id="contact">15. Contact</H2>
      <P>
        {COMPANY.name}, {COMPANY.address}. Email: <A href={mail}>{COMPANY.email}</A>.
      </P>
    </LegalLayout>
  );
}
