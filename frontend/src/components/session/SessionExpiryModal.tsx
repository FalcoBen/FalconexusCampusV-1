import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';

interface SessionExpiryModalProps {
  isOpen: boolean;
  secondsLeft: number;
  onStaySignedIn: () => Promise<boolean>;
}

export function SessionExpiryModal({
  isOpen,
  secondsLeft,
  onStaySignedIn,
}: SessionExpiryModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleStay = async () => {
    setLoading(true);
    try {
      await onStaySignedIn();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="session-expiry-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-outline bg-bg-surface p-6 text-on-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-outline pb-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
            <Clock size={22} />
          </span>
          <h3 id="session-expiry-title" className="text-lg font-bold text-text-main">
            {t('auth.sessionExpiry.title', 'Your session is about to expire')}
          </h3>
        </div>

        <p className="mt-4 text-sm text-text-muted">
          {t(
            'auth.sessionExpiry.body',
            'For your security you will be signed out automatically. Stay signed in to keep working.',
          )}
        </p>

        <div className="mt-4 flex items-center justify-center rounded-xl border border-outline bg-surface-container py-3">
          <span className="text-3xl font-bold tabular-nums text-amber-400">
            {secondsLeft}
            <span className="ml-1 text-base font-medium text-text-muted">
              {t('auth.sessionExpiry.seconds', 's')}
            </span>
          </span>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={handleStay}
            disabled={loading}
            className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading
              ? t('auth.sessionExpiry.refreshing', 'Refreshing…')
              : t('auth.sessionExpiry.staySignedIn', 'Stay signed in')}
          </button>
        </div>
      </div>
    </div>
  );
}
