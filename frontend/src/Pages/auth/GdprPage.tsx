import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/auth/AuthContext';
import {
  downloadMyData,
  requestAccountDeletion,
  type ExportFormat,
} from '../../api/auth/gdprApi';

const FORMATS: { value: ExportFormat; label: string; hint: string }[] = [
  { value: 'pdf', label: 'PDF', hint: 'auth.gdpr.pdfHint' },
  { value: 'csv', label: 'CSV', hint: 'auth.gdpr.csvHint' },
  { value: 'json', label: 'JSON', hint: 'auth.gdpr.jsonHint' },
];


export function GdprPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const hasPassword = user?.hasPassword !== false;
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDone, setExportDone] = useState(false);

  const [deleteStep, setDeleteStep] = useState<'idle' | 'warned' | 'password' | 'sent'>('idle');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteRequesting, setDeleteRequesting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    setExportDone(false);
    try {
      await downloadMyData(format);
      setExportDone(true);
    } catch {
      setExportError(t('auth.gdpr.errBuildExport', 'Could not build your export. Please try again in a moment.'));
    } finally {
      setExporting(false);
    }
  };

  const resetDelete = () => {
    setDeleteStep('idle');
    setDeletePassword('');
    setDeleteError(null);
  };

  const handleDeleteRequest = async (password: string) => {
    setDeleteRequesting(true);
    setDeleteError(null);
    try {
      await requestAccountDeletion(password);
      setDeleteStep('sent');
      setDeletePassword('');
    } catch (err: unknown) {
      const data = (
        err as { response?: { data?: { code?: string; message?: string } } }
      )?.response?.data;
      if (data?.code === 'PASSWORD_REQUIRED') {
        setDeleteStep('password');
      } else {
        setDeleteError(
          typeof data?.message === 'string'
            ? data.message
            : t('auth.gdpr.errStartDeletion', 'Could not start the deletion. Please try again.'),
        );
      }
    } finally {
      setDeleteRequesting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-space-lg">
      <header className="space-y-1">
        <h1 className="font-headline-md text-headline-md font-semibold text-text-main">
          {t('auth.gdpr.pageTitle', 'Privacy & data')}
        </h1>
        <p className="font-body-sm text-body-sm text-text-muted">
          {t('auth.gdpr.pageSubtitle', 'Download a copy of your account data, or delete your account.')}
        </p>
      </header>

      {/* Export */}
      <section className="rounded-xl border border-outline bg-surface-container/80 p-space-lg backdrop-blur-md space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="material-symbols-outlined text-primary text-2xl">download</span>
          <div>
            <h2 className="font-headline-sm text-headline-sm font-semibold text-text-main">
              {t('auth.gdpr.exportTitle', 'Export my data')}
            </h2>
            <p className="font-body-sm text-body-sm text-text-muted">
              {t('auth.gdpr.exportSubtitle', 'Your profile, linked sign-in methods, sessions, study notes and folders, roadmaps, schedules, recent chat messages and settings — in the format you pick.')}
            </p>
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-text-muted">{t('auth.gdpr.formatLabel', 'Format')}</span>
          <div className="flex flex-wrap gap-2">
            {FORMATS.map((option) => {
              const active = format === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setFormat(option.value)}
                  aria-pressed={active}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-all ${
                    active
                      ? 'border-primary/60 bg-primary/15 text-primary'
                      : 'border-outline bg-surface-container-high/40 text-text-muted hover:border-primary/30'
                  }`}
                >
                  <span className="block font-semibold">{option.label}</span>
                  <span className="block text-[10px] opacity-80">{t(option.hint)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {exportDone && (
          <div className="flex items-start gap-2 rounded-lg border border-secondary/20 bg-secondary/10 p-3 text-xs text-secondary">
            <span className="material-symbols-outlined shrink-0 text-base">check_circle</span>
            <span>
              {t('auth.gdpr.exportStarted', 'Your download has started. We also emailed you a confirmation that the export was requested.')}
            </span>
          </div>
        )}
        {exportError && (
          <div className="flex items-start gap-2 rounded-lg border border-error/20 bg-error/10 p-3 text-xs text-error">
            <span className="material-symbols-outlined shrink-0 text-base">error</span>
            <span>{exportError}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-on-primary border border-outline transition-all hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm cursor-pointer"
        >
          <span className="material-symbols-outlined text-base">
            {exporting ? 'progress_activity' : 'download'}
          </span>
          {exporting ? t('auth.gdpr.preparing', 'Preparing…') : `${t('auth.gdpr.downloadBtn', 'Download my data')} (${format.toUpperCase()})`}
        </button>
      </section>

      {/* Deletion */}
      <section className="space-y-4 rounded-xl border border-error/20 bg-surface-container/80 p-space-lg backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span className="material-symbols-outlined text-error text-2xl">delete_forever</span>
          <div>
            <h2 className="font-headline-sm text-headline-sm font-semibold text-text-main">
              {t('auth.gdpr.deleteTitle', 'Delete my account')}
            </h2>
            <p className="font-body-sm text-body-sm text-text-muted">
              {t('auth.gdpr.deleteSubtitle', 'Removes your account and personal data. This cannot be undone.')}
            </p>
          </div>
        </div>

        {deleteError && (
          <div className="flex items-start gap-2 rounded-lg border border-error/20 bg-error/10 p-3 text-xs text-error">
            <span className="material-symbols-outlined shrink-0 text-base">error</span>
            <span>{deleteError}</span>
          </div>
        )}

        {deleteStep === 'idle' && (
          <button
            type="button"
            onClick={() => setDeleteStep('warned')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-error/40 bg-error/10 px-4 py-2 text-xs font-semibold text-error transition-all hover:bg-error/20 sm:text-sm cursor-pointer"
          >
            <span className="material-symbols-outlined text-base">delete_forever</span>
            {t('auth.gdpr.deleteBtn', 'Delete my account')}
          </button>
        )}

        {deleteStep === 'warned' && (
          <div className="space-y-3 rounded-lg border border-error/30 bg-error/5 p-4">
            <div className="flex items-start gap-2 text-xs text-error">
              <span className="material-symbols-outlined shrink-0 text-base">warning</span>
              <p>
                <strong>{t('auth.gdpr.warnPermanent', 'This is permanent.')}</strong>{' '}
                {t('auth.gdpr.warnPermanentDesc', 'Deleting your account erases your profile, linked sign-in methods, two-factor settings and sessions, and removes your study notes and folders, roadmaps, schedules, chat messages and attachments from every service. You will be signed out and will not be able to recover the account. We will email you a confirmation link — nothing is deleted until you open it.')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDeleteStep('password')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-error px-4 py-2 text-xs font-semibold text-on-error border border-outline transition-all hover:bg-error/90 sm:text-sm cursor-pointer"
              >
                <span className="material-symbols-outlined text-base rtl:rotate-180">arrow_forward</span>
                {t('auth.gdpr.understandContinue', 'I understand, continue')}
              </button>
              <button
                type="button"
                onClick={resetDelete}
                className="inline-flex items-center gap-1.5 rounded-lg border border-outline px-4 py-2 text-xs font-semibold text-text-muted transition-all hover:bg-white/5 sm:text-sm cursor-pointer"
              >
                {t('auth.deleteAccount.keepBtn', 'Keep my account')}
              </button>
            </div>
          </div>
        )}

        {deleteStep === 'password' && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleDeleteRequest(deletePassword);
            }}
            className="space-y-3 rounded-lg border border-error/30 bg-error/5 p-4"
          >
            <label
              htmlFor="delete-password"
              className="block text-xs font-medium text-text-main"
            >
              {t('auth.gdpr.confirmWithPwd', 'Confirm with your password')}
            </label>
            <p className="text-xs text-text-muted">
              {hasPassword
                ? t('auth.gdpr.enterPwdToContinue', 'Enter your account password to continue.')
                : t('auth.gdpr.noPwdNote', 'For accounts without a password, leave this empty.')}
            </p>
            <input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
              className="w-full rounded-lg border border-outline bg-surface-container-high/60 px-3 py-2 text-sm text-text-main outline-none focus:border-error/60"
              placeholder={t('auth.gdpr.pwdPlaceholder', 'Your password')}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={deleteRequesting || (hasPassword && deletePassword.trim().length === 0)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-error px-4 py-2 text-xs font-semibold text-on-error border border-outline transition-all hover:bg-error/90 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm cursor-pointer"
              >
                <span className="material-symbols-outlined text-base">
                  {deleteRequesting ? 'progress_activity' : 'delete_forever'}
                </span>
                {deleteRequesting ? t('auth.gdpr.sendingConfirm', 'Sending confirmation…') : t('auth.gdpr.emailLinkBtn', 'Email me the confirmation link')}
              </button>
              <button
                type="button"
                onClick={resetDelete}
                className="inline-flex items-center gap-1.5 rounded-lg border border-outline px-4 py-2 text-xs font-semibold text-text-muted transition-all hover:bg-white/5 sm:text-sm cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          </form>
        )}

        {deleteStep === 'sent' && (
          <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/10 p-3 text-xs text-primary">
            <span className="material-symbols-outlined shrink-0 text-base">outgoing_mail</span>
            <span>
              {t('auth.gdpr.confirmSentTo', 'Confirmation sent to')} <strong>{user?.email}</strong>.{' '}
              {t('auth.gdpr.openLinkToFinish', 'Open the link in that email to finish deleting your account. Nothing is removed until you do.')}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
