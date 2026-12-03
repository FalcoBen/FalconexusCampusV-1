import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, ShieldCheck, Key, AlertCircle, Copy, Check, Download } from 'lucide-react';
import { axiosInstance } from '../../../api/auth/axiosInstance';

interface TwoFactorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  hasPassword?: boolean;
}

export const TwoFactorModal = ({ isOpen, onClose, onSuccess, hasPassword = true }: TwoFactorModalProps) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<'idle' | 'qr' | 'verify' | 'success'>('idle');
  const [loading, setLoading] = useState(false);
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [password, setPassword] = useState('');

  if (!isOpen) return null;

  const handleResetState = () => {
    setStep('idle');
    setLoading(false);
    setQrCodeUrl('');
    setSecret('');
    setBackupCodes([]);
    setCode('');
    setError('');
    setCopiedSecret(false);
    setCopiedCodes(false);
    setPassword('');
  };

  const handleClose = () => {
    handleResetState();
    onClose();
  };

  const handleStartSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await axiosInstance.post('/api/auth/2fa/generate', { password });
      setQrCodeUrl(response.data.qrCodeDataUrl);
      setSecret(response.data.secret);
      setBackupCodes(response.data.backupCodes || []);
      setStep('qr');
    } catch (err: any) {
      setError(err.response?.data?.message || t('auth.twoFactorModal.errInit', 'Failed to initialize 2FA setup.'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) {
      setError(t('auth.twoFactorModal.digitError', 'Code must be exactly 6 digits.'));
      return;
    }

    setLoading(true);
    setError('');
    try {
      await axiosInstance.post('/api/auth/2fa/turn-on', { code });
      setStep('success');
      setTimeout(() => {
        onSuccess();
        handleClose();
      }, 2000);
    } catch (err: any) {
      setError(err.response?.data?.message || t('auth.twoFactorModal.errInvalidCode', 'Invalid code. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopySecret = () => {
    void navigator.clipboard?.writeText(secret)
      ?.then(() => {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      })
      ?.catch(() => {});
  };

  const handleCopyBackupCodes = () => {
    void navigator.clipboard?.writeText(backupCodes.join('\n'))
      ?.then(() => {
        setCopiedCodes(true);
        setTimeout(() => setCopiedCodes(false), 2000);
      })
      ?.catch(() => {});
  };

  const handleDownloadBackupCodes = () => {
    const text = `NexusCampus 2FA Emergency Backup Codes:\n\n${backupCodes.join('\n')}\n\nKeep these codes safe. Each code can be used once if you lose access to your phone.`;
    const element = document.createElement('a');
    const file = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(file);
    element.href = url;
    element.download = 'nexuscampus-backup-codes.txt';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-outline bg-bg-surface p-6 text-on-surface">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-outline pb-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-primary" size={22} />
            <h3 className="text-lg font-bold text-text-main">{t('auth.twoFactorModal.title', 'Two-Factor Authentication')}</h3>
          </div>
          <button
            onClick={handleClose}
            className="rounded-lg p-1 text-text-muted hover:bg-surface-container-high hover:text-text-main"
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-red-500/10 p-3 text-xs text-red-400 border border-red-500/20">
            <AlertCircle className="shrink-0" size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* STEP 0: Initial Screen */}
        {step === 'idle' && (
          <form onSubmit={handleStartSetup} className="mt-6 flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-container/20 text-primary mb-4">
              <Key size={32} />
            </div>
            <h4 className="text-base font-semibold text-text-main">{t('auth.twoFactorModal.protectAccount', 'Protect Your Account')}</h4>
            <p className="mt-2 text-xs text-text-muted leading-relaxed mb-4">
              {t('auth.twoFactorModal.protectDesc', 'An extra layer of security to your NexusCampus account using Google Authenticator, Authy, or 1Password.')}
            </p>

            {/* Password confirmation input for H4 re-authentication */}
            <div className="w-full mb-4">
              <label className="block text-left text-xs text-text-muted mb-1 font-medium">
                {t('auth.twoFactorModal.confirmPwdLabel', 'Confirm your password (if your account uses one):')}
              </label>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.twoFactorModal.pwdPlaceholder', 'Enter current password, or leave empty for OAuth-only')}
                className="w-full h-11 px-3 rounded-xl bg-bg-input text-text-main text-sm outline-none ring-1 ring-outline focus:ring-2 focus:ring-primary-container font-mono"
              />
              <p className="mt-1 text-[10px] text-text-muted text-left">
                {t('auth.twoFactorModal.oauthNote', 'OAuth-only accounts have no password; the server skips this check for them.')}
              </p>
            </div>

            <button
              type="submit"
              disabled={loading || (hasPassword && password.length === 0)}
              className="w-full rounded-xl bg-primary-container py-3 text-sm font-semibold text-on-primary-container transition hover:bg-primary disabled:opacity-50 cursor-pointer"
            >
              {loading ? t('auth.twoFactorModal.generatingQr', 'Generating QR Code...') : t('auth.twoFactorModal.enableBtn', 'Enable Two-Factor Authentication')}
            </button>
          </form>
        )}

        {/* STEP 1: Scan QR Code & Backup Codes */}
        {step === 'qr' && (
          <div className="mt-4 flex flex-col items-center">
            <p className="text-xs text-text-muted text-center mb-3">
              {t('auth.twoFactorModal.step1', '1. Scan this QR code with your authenticator app:')}
            </p>

            <div className="rounded-xl border border-outline bg-white p-2.5">
              <img src={qrCodeUrl} alt="2FA QR Code" className="h-36 w-36" />
            </div>

            {/* Manual Secret Key */}
            <div className="mt-3 w-full rounded-lg bg-bg-input p-2 flex items-center justify-between border border-outline">
              <div className="flex flex-col truncate">
                <span className="text-[10px] text-text-muted uppercase tracking-wider">
                  {t('auth.twoFactorModal.secretKey', 'Secret Key')}
                </span>
                <span className="font-mono text-xs text-primary truncate">{secret}</span>
              </div>
              <button
                onClick={handleCopySecret}
                className="ml-2 rounded-md p-1.5 text-text-muted hover:bg-surface-container-high hover:text-text-main"
                title={t('auth.twoFactorModal.copySecret', 'Copy Secret')}
                type="button"
              >
                {copiedSecret ? <Check className="text-green-400" size={16} /> : <Copy size={16} />}
              </button>
            </div>

            {/* Emergency Backup Codes Section */}
            {backupCodes.length > 0 && (
              <div className="mt-3 w-full rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-text-main">
                    {t('auth.twoFactorModal.emergencyBackup', 'Emergency Backup Codes')}
                  </span>
                  <div className="flex gap-1">
                    <button
                      onClick={handleCopyBackupCodes}
                      className="rounded p-1 text-text-muted hover:text-text-main"
                      title={t('auth.twoFactorModal.copyAllCodes', 'Copy All Codes')}
                      type="button"
                    >
                      {copiedCodes ? (
                        <Check className="text-green-400" size={14} />
                      ) : (
                        <Copy size={14} />
                      )}
                    </button>
                    <button
                      onClick={handleDownloadBackupCodes}
                      className="rounded p-1 text-text-muted hover:text-text-main"
                      title={t('auth.twoFactorModal.downloadCodes', 'Download Codes')}
                      type="button"
                    >
                      <Download size={14} />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-text-main bg-surface-container-low p-2 rounded border border-outline">
                  {backupCodes.map((code, idx) => (
                    <div key={idx} className="text-center">
                      {code}
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-[10px] text-text-muted text-center">
                  {t('auth.twoFactorModal.backupWarning', 'Save these! Each code can be used once if you lose your phone.')}
                </p>
              </div>
            )}

            <button
              onClick={() => setStep('verify')}
              className="mt-4 w-full rounded-xl bg-primary-container py-2.5 text-sm font-semibold text-on-primary-container transition hover:bg-primary cursor-pointer"
              type="button"
            >
              {t('auth.twoFactorModal.nextVerify', 'Next: Verify Code')}
            </button>
          </div>
        )}

        {/* STEP 2: Verify Code */}
        {step === 'verify' && (
          <form onSubmit={handleVerifyCode} className="mt-6 flex flex-col items-center">
            <p className="text-xs text-text-muted text-center mb-4">
              {t('auth.twoFactorModal.step2', '2. Enter the 6-digit verification code from your authenticator app to finalize setup:')}
            </p>

            <input
              type="text"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="000000"
              className="h-12 w-48 rounded-xl bg-bg-input text-center text-2xl font-mono tracking-widest text-text-main outline-none ring-1 ring-outline focus:ring-2 focus:ring-primary-container"
            />

            <div className="mt-6 flex gap-3 w-full">
              <button
                type="button"
                onClick={() => setStep('qr')}
                className="w-1/2 rounded-xl bg-surface-container-high py-3 text-xs font-semibold text-on-surface hover:bg-surface-bright cursor-pointer"
              >
                {t('common.back', 'Back')}
              </button>
              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="w-1/2 rounded-xl bg-primary-container py-3 text-xs font-semibold text-on-primary-container hover:bg-primary disabled:opacity-50 cursor-pointer"
              >
                {loading ? t('auth.twoFactorModal.verifying', 'Verifying...') : t('auth.twoFactorModal.confirmEnable', 'Confirm & Enable')}
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: Success */}
        {step === 'success' && (
          <div className="mt-6 flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-green-500/20 text-green-400 mb-4">
              <ShieldCheck size={36} />
            </div>
            <h4 className="text-base font-semibold text-text-main">{t('auth.twoFactorModal.activated', '2FA Activated!')}</h4>
            <p className="mt-2 text-xs text-text-muted">
              {t('auth.twoFactorModal.activatedDesc', 'Your account is now secured with Two-Factor Authentication.')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
