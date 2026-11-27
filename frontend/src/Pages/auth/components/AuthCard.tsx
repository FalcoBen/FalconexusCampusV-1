import AuthSwitchTab from './AuthSwitchTab';
import SignInForm from './SignInForm';
import OAuthButtons from './OAuthButtons';
import CreateAccountForm from './CreateAccountForm';
import AuthFooter from './AuthFooter';
import CheckInboxPanel from './CheckInboxPanel';
import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { axiosInstance } from '../../../api/auth/axiosInstance';
import type { OAuthProvider } from './OAuthButtons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../context/auth/AuthContext';
import TwoFactorVerifyForm from './TwoFactorVerifyForm';

type AuthCardProps = {
  activeTab: 'signin' | 'signup';
  onTabChange: (tab: 'signin' | 'signup') => void;
};

export function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="flex items-center space-x-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
      <span className="material-symbols-outlined text-base">error</span>
      <span>{message}</span>
    </div>
  );
}
const errorMapping: Record<string, string> = {
  github_cancelled: 'GitHub sign-in was cancelled or failed.',
  google_cancelled: 'Google sign-in was cancelled or failed.',
  intra_cancelled: 'Intra42 sign-in was cancelled or failed.',
  oauth_failed: 'Sign-in failed on our side. Please try again.',
  oauth_conflict:
    'This email is already linked to another sign-in method. Use that method instead.',
  account_blocked:
    'This account was deleted and cannot be created again. Contact an administrator if you believe this is a mistake.',
  default: 'Authentication failed. Please try again.',
};

export default function AuthCard({ activeTab, onTabChange }: AuthCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // [fahd] refresh the session to publishes the new userTagId to chat,study.
  const { refresh } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(searchParams.get('error'));
  const [registeredCredentials, setRegisteredCredentials] = useState<{
    email: string;
    password: string;
  } | null>(null);

  // State to track if 2FA code input is required during sign-in
  const [isTwoFactorRequired, setIsTwoFactorRequired] = useState(false);

  // When set, the card is replaced by the "check your inbox" screen. `reason`
  // only changes the wording (signup vs blocked sign-in).
  const [pendingVerification, setPendingVerification] = useState<{
    email: string;
    reason: 'signup' | 'signin';
  } | null>(null);

  useEffect(() => {
    const errCode = searchParams.get('error');
    if (errCode) {
      const translatedMap: Record<string, string> = {
        github_cancelled: t('auth.errors.githubCancelled', errorMapping.github_cancelled),
        google_cancelled: t('auth.errors.googleCancelled', errorMapping.google_cancelled),
        intra_cancelled: t('auth.errors.intraCancelled', errorMapping.intra_cancelled),
        oauth_failed: t('auth.errors.oauth_failed', errorMapping.oauth_failed),
        oauth_conflict: t('auth.errors.oauth_conflict', errorMapping.oauth_conflict),
        account_blocked: t('auth.errors.account_blocked', errorMapping.account_blocked),
        default: t('auth.errors.default', errorMapping.default),
      };
      setError(translatedMap[errCode] || translatedMap.default);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, t]);

  useEffect(() => {
    if (searchParams.get('2fa') === 'required') {
      setIsTwoFactorRequired(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const completeSignIn = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      setError(null);
      try {
        const response = await axiosInstance.post('/api/auth/signin', {
          email,
          password,
        });

        // --- 2FA INTERCEPTION CHECK ---
        if (response.data.isTwoFactorRequired) {
          setIsTwoFactorRequired(true);
          return;
        }

        await refresh();
        navigate('/');
      } catch (err: unknown) {
        if (axios.isAxiosError(err)) {
          const data = err.response?.data as
            | { code?: string; message?: string }
            | undefined;
          // The account exists but the email is not confirmed yet: send the user
          // to the resend screen instead of showing a bare error.
          if (data?.code === 'EMAIL_NOT_VERIFIED') {
            setPendingVerification({ email, reason: 'signin' });
            return;
          }
          setError(
            data?.message ||
              t('auth.errors.signInFailed', 'SignIn Failed, Please try again'),
          );
        } else {
          setError(
            t('auth.errors.networkError', 'An unexpected Network error occurred'),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [navigate, refresh, t],
  );

  const handleSignIn = (email: string, password: string) =>
    void completeSignIn(email, password);

  const register = useCallback(
    async (username: string, email: string, password: string) => {
      setLoading(true);
      setError(null);

      try {
        await axiosInstance.post('/api/auth/signup', {
          username,
          email,
          password,
        });

        // Signup no longer creates a session (the account is inert until the
        // emailed link is clicked), so there is nothing to refresh here. Show
        // the "check your inbox" screen instead of pre-filling the sign-in
        // form.
        setRegisteredCredentials(null);
        setPendingVerification({ email, reason: 'signup' });
      } catch (err: unknown) {
        if (axios.isAxiosError(err)) {
          const data = err.response?.data as
            | { message?: string | string[] }
            | undefined;
          const status = err.response?.status ?? 0;
          // A 4xx message is written for the user ("An account with these
          // details already exists."). A 5xx body says "Internal server
          // error", which explains nothing.
          const serverMessage = Array.isArray(data?.message)
            ? data.message.join('. ')
            : data?.message;
          if (status >= 500 || !serverMessage) {
            setError(
              t('auth.errors.regFailed', 'Registration failed. Please try again.'),
            );
          } else {
            setError(serverMessage);
          }
        } else {
          setError(
            t('auth.errors.networkError', 'An unexpected network error occurred.'),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  const handleRegister = (username: string, email: string, password: string) =>
    void register(username, email, password);

  const handleOAuth = (provider: OAuthProvider) => {
    const base = import.meta.env.VITE_API_URL || '';
    window.location.href = `${base}/api/auth/${provider}`;
  };

  return (
    <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-space-md sm:p-space-lg lg:p-space-xl bg-bg-surface/70 backdrop-blur-xl">
      <div className="w-full max-w-md flex flex-col space-y-space-md rounded-2xl bg-surface-container/90 p-space-lg sm:p-space-xl border border-outline relative">
        {pendingVerification ? (
          <CheckInboxPanel
            email={pendingVerification.email}
            reason={pendingVerification.reason}
            onBackToSignIn={() => {
              setPendingVerification(null);
              setError(null);
              onTabChange('signin');
            }}
          />
        ) : (
          <>
            <AuthSwitchTab activeTab={activeTab} onTabChange={onTabChange} />

            <OAuthButtons onProviderClick={handleOAuth} />

            <div className="relative flex items-center justify-center my-space-xs">
              <div className="w-full h-px bg-surface-container-highest"></div>
              <span className="absolute px-space-sm bg-surface-container text-text-muted font-label-sm text-label-sm uppercase tracking-wider">
                {t('auth.orDeveloperCredentials', 'Or developer credentials')}
              </span>
            </div>

            {/* Conditionally render 2FA code verification view or normal forms */}
            {isTwoFactorRequired ? (
              <TwoFactorVerifyForm
                onSuccess={async () => {
                  await refresh();
                  navigate('/', { replace: true });
                }}
                onBack={() => setIsTwoFactorRequired(false)}
              />
            ) : (
              <>
                {activeTab === 'signin' && (
                  <SignInForm
                    onSubmit={handleSignIn}
                    loading={loading}
                    error={error}
                    initialValues={registeredCredentials}
                  />
                )}

                {activeTab === 'signup' && (
                  <CreateAccountForm onSubmit={handleRegister} loading={loading} error={error} />
                )}
              </>
            )}

            <AuthFooter />
          </>
        )}
      </div>
    </div>
  );
}