import { COMPANY } from '../../legal/company.js';
import LegalLayout, { A, H2, P, UL } from './LegalLayout.jsx';

export default function Accessibility() {
  return (
    <LegalLayout title="Accessibility">
      <P>
        We want Faultline to work for everyone, and aim to meet the Web Content Accessibility
        Guidelines (WCAG) 2.1 at level AA.
      </P>
      <H2 id="done">What we do</H2>
      <UL>
        <li>
          Everything works with a keyboard, with a visible focus outline and a &quot;Skip to main
          content&quot; link.
        </li>
        <li>Text and controls meet AA color contrast in both the light and the dark theme.</li>
        <li>Images have text alternatives; decorative icons are hidden from screen readers.</li>
        <li>Forms have labels and clear error messages; status changes are announced.</li>
        <li>Animations are reduced if your system asks for less motion.</li>
      </UL>
      <H2 id="known">Known limits</H2>
      <P>Charts are visual. The numbers they show are also available as text on the same page.</P>
      <H2 id="contact">Feedback</H2>
      <P>
        If something is hard to use, tell us at{' '}
        <A href={`mailto:${COMPANY.email}`}>{COMPANY.email}</A>. We aim to reply within 5 working
        days.
      </P>
    </LegalLayout>
  );
}
