import AuthSwitchTab from './AuthSwitchTab';
import SignInForm from './SignInForm';
import OAuthButtons from './OAuthButtons';
import CreateAccountForm from './CreateAccountForm';
import AuthFooter from './AuthFooter';
import { useEffect, useState } from 'react';
import axios from 'axios';
import { axiosInstance } from '../../../api/auth/axiosInstance';
import type { OAuthProvider } from './OAuthButtons';
import { useNavigate, useSearchParams } from 'react-router-dom';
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
  github_cancelled: 'GitHub sign-in was cancelled.',
  google_cancelled: 'Google sign-in was cancelled.',
  intra_cancelled: 'Intra42 sign-in was cancelled.',
  // The backend now distinguishes a real failure from a user cancellation.
  oauth_failed: 'Sign-in failed on our side. Please try again.',
  oauth_conflict:
    'This email is already linked to another sign-in method. Use that method instead.',
  default: 'Authentication failed. Please try again.',
};

export default function AuthCard({ activeTab, onTabChange }: AuthCardProps) {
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

  useEffect(() => {
    const errCode = searchParams.get('error');
    if (errCode) {
      setError(errorMapping[errCode] || errorMapping.default);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (searchParams.get('2fa') === 'required') {
      setIsTwoFactorRequired(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleSignIn = async (email: string, password: string) => {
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
        setLoading(false);
        return;
      }

      await refresh();
      navigate('/');
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const serverMessage = err.response?.data?.message;
        setError(serverMessage || 'SignIn Failed, Please try again');
      } else {
        setError('An unexpected Network error occurred');
      }
      setLoading(false);
    }
  };

  const handleRegister = async (username: string, email: string, password: string) => {
    setLoading(true);
    setError(null);

    try {
      await axiosInstance.post('/api/auth/signup', {
        username,
        email,
        password,
      });

      await refresh();
      setRegisteredCredentials({ email, password });
      onTabChange('signin');
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const serverMessage = err.response?.data?.message;
        setError(serverMessage || 'Registration Failed. Please try again.');
      } else {
        setError('An unexpected Network error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = (provider: OAuthProvider) => {
    const base = import.meta.env.VITE_API_URL || '';
    window.location.href = `${base}/api/auth/${provider}`;
  };

  return (
    <div className="lg:col-span-6 xl:col-span-5 flex items-center justify-center p-space-md sm:p-space-lg lg:p-space-xl bg-bg-surface/70 backdrop-blur-xl">
      <div className="w-full max-w-md flex flex-col space-y-space-md rounded-2xl bg-surface-container/90 p-space-lg sm:p-space-xl shadow-2xl relative">
        <AuthSwitchTab activeTab={activeTab} onTabChange={onTabChange} />

        <OAuthButtons onProviderClick={handleOAuth} />

        <div className="relative flex items-center justify-center my-space-xs">
          <div className="w-full h-px bg-surface-container-highest"></div>
          <span className="absolute px-space-sm bg-surface-container text-text-muted font-label-sm text-label-sm uppercase tracking-wider">
            Or developer credentials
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
            onExpired={(message) => {
              setIsTwoFactorRequired(false);
              setError(message);
            }}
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
      </div>
    </div>
  );
}