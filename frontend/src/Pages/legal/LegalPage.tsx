import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/auth/AuthContext';

function LegalLayout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-app text-on-surface">
      <header className="border-b border-outline bg-bg-surface/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Link className="flex items-center gap-3" to="/">
            <img alt="NexusCampus" className="h-8 w-auto" src="/logoNexus.png" />
            <span className="font-headline-sm text-headline-sm font-semibold">NexusCampus</span>
          </Link>
          <Link className="text-primary hover:text-primary-fixed text-label-md" to={user ? '/' : '/auth'}>
            {user
              ? t('legal.backToDashboard', 'Back to dashboard')
              : t('legal.backToSignIn', 'Back to sign in')}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="font-headline-lg text-headline-lg font-bold">{title}</h1>
        <p className="mt-2 text-body-sm text-text-muted">{t('legal.lastUpdated', 'Last updated: 9 November 2026')}</p>
        <div className="mt-8 space-y-7 text-body-md leading-7 text-on-surface-variant">
          {children}
        </div>
        <p className="mt-10 border-t border-outline pt-6 text-body-sm text-text-muted">
          {t(
            'legal.projectNote',
            'NexusCampus is a student project built for the 42 transcendence curriculum. Questions about this document can be raised with the project maintainers through the repository.',
          )}
        </p>
      </main>
    </div>
  );
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="font-headline-sm text-headline-sm font-semibold text-on-surface">{heading}</h2>
      {children}
    </section>
  );
}

export function MyPrivacyPolicy() {
  const { t } = useTranslation();
  return (
    <LegalLayout title={t('legal.privacyTitle', 'Privacy Policy')}>
      <p>
        {t(
          'legal.privacy.intro',
          'This policy explains what NexusCampus collects, why it is collected, and how it is protected. NexusCampus is a study workspace: accounts, notes, schedules, settings and chat messages are stored so that the service can work across devices.',
        )}
      </p>

      <Section heading={t('legal.privacy.sections.dataCollect.heading', 'Data we collect')}>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            {t(
              'legal.privacy.sections.dataCollect.account',
              'Account data: username, email address, hashed password, role, avatar and user tag.',
            )}
          </li>
          <li>
            {t(
              'legal.privacy.sections.dataCollect.signIn',
              'Sign-in data: OAuth provider identifiers when you choose GitHub, Google or 42, plus session metadata such as IP address and browser user agent.',
            )}
          </li>
          <li>
            {t(
              'legal.privacy.sections.dataCollect.twoFactor',
              'Two-factor authentication data: an encrypted TOTP secret, backup-code hashes and failed verification counters.',
            )}
          </li>
          <li>
            {t(
              'legal.privacy.sections.dataCollect.workspace',
              'Workspace content: notes, schedule events, settings, chat messages, reactions, files you upload and friendship records.',
            )}
          </li>
          <li>
            {t(
              'legal.privacy.sections.dataCollect.technical',
              'Technical data: server logs containing request paths, timestamps and error details.',
            )}
          </li>
        </ul>
      </Section>

      <Section heading={t('legal.privacy.sections.whyUse.heading', 'Why we use it')}>
        <p>
          {t(
            'legal.privacy.sections.whyUse.body',
            'We use this data to authenticate you, keep your workspace available, deliver chat and real-time presence, protect accounts from abuse, diagnose failures and meet the requirements of the school project. We do not sell personal data or use it for advertising.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.cookies.heading', 'Cookies and local storage')}>
        <p>
          {t(
            'legal.privacy.sections.cookies.body',
            'NexusCampus sets an HttpOnly session cookie after sign-in and, during two-factor verification, a short-lived challenge cookie. The browser may also keep interface preferences and the active chat identity in local storage. These values are required for the service to function; there is no advertising or cross-site tracking cookie.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.sharing.heading', 'Sharing')}>
        <p>
          {t(
            'legal.privacy.sections.sharing.body',
            'Data stays inside the NexusCampus deployment except when an OAuth provider is used to sign you in, or when an administrator of the deployment operates infrastructure that processes it. We do not share personal data with third parties for their own marketing.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.retention.heading', 'Retention')}>
        <p>
          {t(
            'legal.privacy.sections.retention.body',
            'Account and workspace data is kept while the account exists. Sessions expire after the configured lifetime and are deleted on sign-out. Uploaded chat files remain available to room members until the message or file is deleted. Server logs are kept only as long as needed for debugging and security review.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.security.heading', 'Security')}>
        <p>
          {t(
            'legal.privacy.sections.security.body',
            'Passwords are hashed with scrypt, session tokens are stored only as hashes, session cookies are HttpOnly and Secure in production, and TOTP secrets are encrypted at rest. Access to service APIs is enforced at the gateway. No system is perfectly secure, so please use a unique password and enable two-factor authentication.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.choices.heading', 'Your choices')}>
        <p>
          {t(
            'legal.privacy.sections.choices.beforeLink',
            'You can review and update your profile and preferences in Settings, remove friends and delete messages or files you own. You can also download a copy of your account data or delete your account yourself from the',
          )}{' '}
          <Link className="text-primary hover:underline" to="/privacy-and-data">
            {t('legal.privacy.sections.choices.linkLabel', 'Privacy & data')}
          </Link>{' '}
          {t(
            'legal.privacy.sections.choices.afterLink',
            'page. Account deletion is confirmed by an emailed link and removes your account and personal data; some records may be retained where required for security or to resolve abuse reports.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.privacy.sections.changes.heading', 'Changes')}>
        <p>
          {t(
            'legal.privacy.sections.changes.body',
            'If this policy changes materially, the updated version will be published on this page with a new date. Continued use of NexusCampus after an update means you accept the revised policy.',
          )}
        </p>
      </Section>
    </LegalLayout>
  );
}

export function MyTermsOfService() {
  const { t } = useTranslation();
  return (
    <LegalLayout title={t('legal.termsTitle', 'Terms of Service')}>
      <p>
        {t(
          'legal.terms.intro',
          'These terms govern your use of NexusCampus. By creating an account or signing in, you agree to them. If you do not agree, do not use the service.',
        )}
      </p>

      <Section heading={t('legal.terms.sections.service.heading', 'The service')}>
        <p>
          {t(
            'legal.terms.sections.service.body',
            'NexusCampus is an educational study workspace that combines notes, schedules, study rooms, chat and account settings. It is operated as a student project, is provided free of charge, and may change or be unavailable while it is being developed.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.accounts.heading', 'Accounts')}>
        <p>
          {t(
            'legal.terms.sections.accounts.body',
            'You must provide accurate account information, keep your credentials confidential and use only your own account. You are responsible for activity performed through your session. Notify the maintainers promptly if you believe your account has been compromised. Accounts may be suspended when they are used to attack the service, harass other people or break these terms.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.acceptableUse.heading', 'Acceptable use')}>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            {t(
              'legal.terms.sections.acceptableUse.malware',
              'Do not upload malware, attempt to gain unauthorized access, or probe the service without permission.',
            )}
          </li>
          <li>
            {t(
              'legal.terms.sections.acceptableUse.impersonate',
              'Do not impersonate another person or misrepresent your identity.',
            )}
          </li>
          <li>
            {t(
              'legal.terms.sections.acceptableUse.harass',
              'Do not use chat or file uploads to harass, threaten or publish unlawful content.',
            )}
          </li>
          <li>
            {t(
              'legal.terms.sections.acceptableUse.scrape',
              'Do not scrape, overload or automate the service in a way that degrades it for others.',
            )}
          </li>
        </ul>
      </Section>

      <Section heading={t('legal.terms.sections.content.heading', 'Your content')}>
        <p>
          {t(
            'legal.terms.sections.content.body',
            'You keep ownership of the notes, messages, files and other content you create. You grant the deployment the limited permission needed to store, process and display that content to the people you share it with. You are responsible for having the right to upload everything you submit.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.ai.heading', 'AI features')}>
        <p>
          {t(
            'legal.terms.sections.ai.body',
            "AI-assisted features can be wrong, incomplete or out of date. Output is a study aid, not professional advice, and should be checked before you rely on it. Do not submit secrets, another person's private data or material you are not allowed to share.",
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.availability.heading', 'Availability and termination')}>
        <p>
          {t(
            'legal.terms.sections.availability.body',
            'The service is provided on an "as is" and "as available" basis without a guarantee of uptime or data durability. You may stop using it at any time and ask for your account to be removed. We may restrict or end access when these terms are violated or when the project is retired.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.liability.heading', 'Liability')}>
        <p>
          {t(
            'legal.terms.sections.liability.body',
            'To the extent permitted by law, the maintainers are not liable for indirect or consequential loss, lost data or loss arising from use of the service. Nothing in these terms excludes liability that cannot lawfully be excluded.',
          )}
        </p>
      </Section>

      <Section heading={t('legal.terms.sections.changes.heading', 'Changes')}>
        <p>
          {t(
            'legal.terms.sections.changes.body',
            'These terms may be updated as the project evolves. The current version is always published on this page. Material changes will be reflected by the date above.',
          )}
        </p>
      </Section>
    </LegalLayout>
  );
}
