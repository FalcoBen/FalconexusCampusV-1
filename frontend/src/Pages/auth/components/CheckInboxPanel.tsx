import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resendVerification } from '../../../api/auth/emailApi';
import { ErrorBanner } from './AuthCard';

const MAIL_CATCHER_URL = import.meta.env.VITE_MAILPIT_URL ?? '/mailpit/';

type CheckInboxPanelProps = {
  email: string;
  reason?: 'signup' | 'signin';
  onBackToSignIn: () => void;
};

 
export default function CheckInboxPanel({ email, reason = 'signup', onBackToSignIn }: CheckInboxPanelProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const handleResend = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const { message } = await resendVerification(email);
      setNotice(message);
      setCountdown(60);
    } catch {
      setError(t('auth.checkInbox.errResend', 'Could not resend right now. Please try again in a moment.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col space-y-space-md text-center">
      <div className="flex flex-col items-center gap-3 pt-2">
        <span className="material-symbols-outlined text-5xl text-primary">outgoing_mail</span>
        <h2 className="font-headline-md text-headline-md text-text-main font-semibold">
          {t('auth.checkInbox.title', 'Check your inbox')}
        </h2>
        <p className="font-body-md text-body-md text-text-muted">
          {reason === 'signin' ? (
            <>
              {t('auth.checkInbox.notVerifiedDesc', 'Your email is not verified yet. Use the resend button below if you need a new confirmation link for')}{' '}
              <span className="font-semibold text-text-main">{email}</span>.
            </>
          ) : (
            <>
              {t('auth.checkInbox.sentDesc', 'We sent a confirmation link to')}{' '}
              <span className="font-semibold text-text-main">{email}</span>.{' '}
              {t('auth.checkInbox.clickToActivate', 'Click it to activate your account, then sign in.')}
            </>
          )}
        </p>
      </div>

      <ErrorBanner message={error} />

      {notice && !error && (
        <div className="flex items-center justify-center gap-2 p-3 rounded-xl bg-secondary/10 border border-secondary/20 text-secondary text-sm">
          <span className="material-symbols-outlined text-base">check_circle</span>
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-col gap-2 pt-1">
        {MAIL_CATCHER_URL && (
          <div className="flex flex-col gap-1">
            <a
              href={MAIL_CATCHER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-primary/40 text-primary font-semibold hover:bg-primary/10 transition-colors"
            >
              <span className="material-symbols-outlined text-headline-sm">
                inbox
              </span>
              <span>
                {t('auth.checkInbox.openMailCatcher', 'Open the mail catcher')}
              </span>
            </a>
            <p className="text-text-muted text-xs">
              {t(
                'auth.checkInbox.mailCatcherHint',
                'This stack captures mail locally: your verification link is in the catcher, not in a real inbox.',
              )}
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={handleResend}
          disabled={loading || countdown > 0}
          className="auth-submit-button"
        >
          <span className="material-symbols-outlined text-headline-sm">
            {loading ? 'progress_activity' : 'refresh'}
          </span>
          <span>
            {countdown > 0
              ? `${t('auth.checkInbox.resendIn', 'Resend in')} ${countdown}s`
              : loading
                ? t('auth.checkInbox.resending', 'Resending…')
                : t('auth.checkInbox.resendBtn', 'Resend verification email')}
          </span>
        </button>

        <button
          type="button"
          onClick={onBackToSignIn}
          className="text-text-muted hover:text-text-main text-sm font-medium transition-colors cursor-pointer"
        >
          {t('auth.checkInbox.backToSignIn', 'Back to sign in')}
        </button>
      </div>
    </div>
  );
}
