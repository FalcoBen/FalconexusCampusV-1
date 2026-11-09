import React, { useState } from 'react';
import { Shield, ArrowLeft, AlertCircle, CheckCircle, KeyRound } from 'lucide-react';
import { axiosInstance } from '../../../api/auth/axiosInstance';
import axios from 'axios';

interface TwoFactorVerifyFormProps {
  onSuccess: () => void;
  onBack: () => void;
  /* The challenge cookie expired or was dropped (proxy/session change): stop
     looping on 401 and send the user back to the sign-in form. */
  onExpired?: (message: string) => void;
}

export default function TwoFactorVerifyForm({
  onSuccess,
  onBack,
  onExpired,
}: TwoFactorVerifyFormProps) {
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
      setError('Please enter all 6 digits.');
      return;
    }

    if (useBackupCode && !code) {
      setError('Please enter a valid backup code.');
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
        if (err.response?.status === 401) {
          onExpired?.(
            'Your 2FA session expired. Please sign in again to continue.',
          );
          return;
        }
        setError(err.response?.data?.message || 'Invalid code or backup code.');
      } else {
        setError('An unexpected network error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full bg-bg-surface/90 border border-white/8 rounded-2xl p-8 shadow-2xl backdrop-blur-xl text-center">
      <div className="mx-auto w-12 h-12 rounded-xl bg-primary-container/20 border border-primary-container/30 text-primary flex items-center justify-center mb-5">
        <Shield size={24} />
      </div>

      <h2 className="text-2xl font-bold text-white tracking-tight mb-2">
        {useBackupCode ? 'Use an Emergency Backup Code' : 'Enter your 6-digit code'}
      </h2>

      <p className="text-sm text-text-muted leading-relaxed mb-7">
        {useBackupCode
          ? 'Enter one of your 10-character backup codes (e.g. 4f666-875db).'
          : 'Open your authenticator app and enter the code.'}
      </p>

      <form onSubmit={handleVerify} className="space-y-6">
        {!useBackupCode ? (
          /* 6 Separate OTP Digit Inputs */
          <div className="flex justify-between gap-2">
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
                className={`w-11 sm:w-12 h-13 py-3 text-center text-xl font-mono font-semibold text-white bg-[#070c18] border ${
                  digit ? 'border-primary' : 'border-white/10'
                } rounded-xl focus:outline-none focus:ring-2 focus:ring-primary shadow-inner transition-all`}
              />
            ))}
          </div>
        ) : (
          /* Single Text Input for Backup Codes */
          <div>
            <input
              type="text"
              value={backupCodeInput}
              onChange={(e) => setBackupCodeInput(e.target.value)}
              placeholder="e.g. 4f666-875db"
              className="w-full h-12 px-4 text-center font-mono text-lg text-white bg-[#070c18] border border-amber-500/30 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-inner"
            />
          </div>
        )}

        {error && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-rose-400 font-medium">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        {verified && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-400 font-medium">
            <CheckCircle size={14} />
            <span>Verified successfully!</span>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 px-4 bg-primary hover:bg-primary/90 active:scale-[0.99] text-on-primary-container font-semibold text-sm rounded-xl shadow-lg shadow-primary/30 transition-all cursor-pointer disabled:opacity-50"
        >
          {loading ? 'Verifying...' : 'Verify'}
        </button>

        {/* Toggle between OTP and Backup Code */}
        <div className="pt-2 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              setUseBackupCode(!useBackupCode);
              setError(null);
            }}
            className="inline-flex items-center justify-center gap-1.5 text-xs text-amber-400 hover:text-amber-300 transition-colors font-medium cursor-pointer"
          >
            <KeyRound size={14} />
            <span>
              {useBackupCode
                ? 'Use 6-digit authenticator code instead'
                : 'Lost your phone? Use an emergency backup code'}
            </span>
          </button>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center justify-center gap-1.5 text-xs text-text-muted hover:text-white transition-colors font-medium cursor-pointer mt-1"
          >
            <ArrowLeft size={14} />
            <span>Back to sign in</span>
          </button>
        </div>
      </form>
    </div>
  );
}
