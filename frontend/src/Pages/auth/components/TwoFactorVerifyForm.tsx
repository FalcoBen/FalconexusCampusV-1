import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Shield, ArrowLeft, AlertCircle, CheckCircle, KeyRound } from 'lucide-react';
import { axiosInstance } from '../../../api/auth/axiosInstance';
import axios from 'axios';

interface TwoFactorVerifyFormProps {
  onSuccess: () => void;
  onBack: () => void;
}

export default function TwoFactorVerifyForm({ onSuccess, onBack }: TwoFactorVerifyFormProps) {
  const { t } = useTranslation();
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [backupCodeInput, setBackupCodeInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  const handleChange = (index: number, value: string) => {
    const cleanValue = value.replace(/\D/g, '').slice(-1);
    const newDigits = [...digits];
    newDigits[index] = cleanValue;
    setDigits(newDigits);

    if (cleanValue && index < 5) {
      const nextInput = document.getElementById(`otp-${index + 1}`);
      nextInput?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      const prevInput = document.getElementById(`otp-${index - 1}`);
      prevInput?.focus();
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = useBackupCode ? backupCodeInput.trim() : digits.join('');

    if (!useBackupCode && code.length !== 6) {
      setError(t('auth.twoFactor.errAllDigits', 'Please enter all 6 digits.'));
      return;
    }

    if (useBackupCode && !code) {
      setError(t('auth.twoFactor.errValidBackup', 'Please enter a valid backup code.'));
      return;
    }

    setLoading(true);
    setError(null);


    try {
      await axiosInstance.post('/api/auth/2fa/authenticate', { code });
      setVerified(true);
      setTimeout(() => {
        onSuccess();
      }, 1000);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        setError(err.response?.data?.message || t('auth.twoFactor.errInvalidCode'));
      } else {
        setError(t('auth.errors.networkError'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full bg-bg-surface/90 border border-outline rounded-2xl p-8 backdrop-blur-xl text-center">
      <div className="mx-auto w-12 h-12 rounded-xl bg-primary-container/20 border border-primary-container/30 text-primary flex items-center justify-center mb-5">
        <Shield size={24} />
      </div>

      <h2 className="text-2xl font-bold text-text-main tracking-tight mb-2">
        {useBackupCode ? t('auth.twoFactor.useBackupTitle', 'Use an Emergency Backup Code') : t('auth.twoFactor.enterCodeTitle', 'Enter your 6-digit code')}
      </h2>

      <p className="text-sm text-text-muted leading-relaxed mb-7">
        {useBackupCode
          ? t('auth.twoFactor.backupDesc', 'Enter one of your 23-character backup codes (e.g. 4f666-875db-1a2b3-4c5d6).')
          : t('auth.twoFactor.appDesc', 'Open your authenticator app and enter the code.')}
      </p>

      <form onSubmit={handleVerify} className="space-y-6">
        {!useBackupCode ? (
          <div className="flex justify-between gap-1.5 sm:gap-2">
            {digits.map((digit, idx) => (
              <input
                key={idx}
                id={`otp-${idx}`}
                type="text"
                maxLength={1}
                value={digit}
                onChange={(e) => handleChange(idx, e.target.value)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
                placeholder="·"
                className={`w-10 sm:w-12 h-13 py-3 text-center text-xl font-mono font-semibold text-text-main placeholder:text-text-muted bg-bg-input border ${
                  digit ? 'border-primary' : 'border-outline'
                } rounded-xl focus:outline-none focus:ring-2 focus:ring-primary border border-outline transition-all`}
              />
            ))}
          </div>
        ) : (
          <div>
            <input
              type="text"
              value={backupCodeInput}
              onChange={(e) => setBackupCodeInput(e.target.value)}
              placeholder="4f666-875db-1a2b3-4c5d6"
              maxLength={23}
              className="w-full h-12 px-4 text-center font-mono text-lg text-text-main placeholder:text-text-muted bg-bg-input border border-outline rounded-xl focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        )}

        {error && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-error font-medium">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        {verified && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-text-main font-medium">
            <CheckCircle size={14} />
            <span>{t('auth.twoFactor.verifiedSuccess', 'Verified successfully!')}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 px-4 bg-primary hover:bg-primary/90 active:scale-[0.99] text-on-primary font-semibold text-sm rounded-xl border border-primary transition-all cursor-pointer disabled:opacity-50"
        >
          {loading ? t('auth.twoFactor.verifying', 'Verifying...') : t('auth.twoFactor.verifyBtn', 'Verify')}
        </button>

        <div className="pt-2 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              setUseBackupCode(!useBackupCode);
              setError(null);
            }}
            className="inline-flex items-center justify-center gap-1.5 text-xs text-text-main hover:text-primary transition-colors font-medium cursor-pointer"
          >
            <KeyRound size={14} />
            <span>
              {useBackupCode
                ? t('auth.twoFactor.useOtpInstead', 'Use 6-digit authenticator code instead')
                : t('auth.twoFactor.lostPhone', 'Lost your phone? Use an emergency backup code')}
            </span>
          </button>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center justify-center gap-1.5 text-xs text-text-muted hover:text-text-main transition-colors font-medium cursor-pointer mt-1"
          >
            <ArrowLeft size={14} />
            <span>{t('auth.twoFactor.backToSignIn', 'Back to sign in')}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
