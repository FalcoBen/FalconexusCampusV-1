import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { confirmEmailChange, verifyEmail } from '../../api/auth/emailApi';

type Status = 'pending' | 'success' | 'error';


export default function VerifyEmailPage({ mode }: { mode: 'verify' | 'change' }) {
  const { hash } = useLocation();
  const { t } = useTranslation();
  const [status, setStatus] = useState<Status>('pending');
  const [message, setMessage] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
    if (!token) {
      setStatus('error');
      setMessage(t('auth.verifyEmail.missingToken'));
      return;
    }

    const run = mode === 'change' ? confirmEmailChange(token) : verifyEmail(token);
    run
      .then((res) => {
        setStatus('success');
        setMessage(res.message);
      })
      .catch((err: unknown) => {
        setStatus('error');
        const serverMessage =
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        setMessage(serverMessage || t('auth.verifyEmail.errExpired'));
      });
  }, [hash, mode]);

  const heading =
    mode === 'change'
      ? {
          pending: t('auth.verifyEmail.changePending'),
          success: t('auth.verifyEmail.changeSuccess'),
          error: t('auth.verifyEmail.changeError'),
        }
      : {
          pending: t('auth.verifyEmail.verifyPending'),
          success: t('auth.verifyEmail.verifySuccess'),
          error: t('auth.verifyEmail.verifyError'),
        };

  const icon = { pending: 'hourglass_top', success: 'mark_email_read', error: 'error' }[status];
  const tone = {
    pending: 'text-text-muted',
    success: 'text-secondary',
    error: 'text-error',
  }[status];

  return (
    <div className="min-h-screen flex items-center justify-center bg-bg-main px-6">
      <div className="w-full max-w-md rounded-2xl bg-surface-container/90 backdrop-blur-xl border border-outline p-space-lg sm:p-space-xl text-center space-y-5">
        <span className={`material-symbols-outlined text-5xl ${tone}`}>{icon}</span>
        <h1 className="font-headline-md text-headline-md text-text-main font-semibold">
          {heading[status]}
        </h1>

        {status === 'pending' ? (
          <p className="font-body-md text-body-md text-text-muted">
            {t('auth.verifyEmail.checkingLink')}
          </p>
        ) : (
          <p className={`font-body-md text-body-md ${status === 'error' ? 'text-error' : 'text-text-muted'}`}>
            {message}
          </p>
        )}

        {status !== 'pending' && (
          <Link
            to="/auth"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-on-primary font-semibold hover:bg-primary/90 transition-all border border-outline"
          >
            <span className="material-symbols-outlined text-base">login</span>
            {t('auth.verifyEmail.goToSignIn')}
            </Link>
        )}
      </div>
    </div>
  );
}
