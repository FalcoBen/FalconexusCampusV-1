
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import type { SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { ErrorBanner } from './AuthCard';

export function FieldError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }
  return <span className="text-xs text-red-400 mt-1 pl-1">{message}</span>;
}

const schemaSignUp = z.object({
  username: z
    .string()
    .regex(/^[A-Za-z0-9_-]{3,32}$/, 'auth.validation.username'),
  email: z.string().email('auth.validation.email'),
  password: z
    .string()
    .min(8, 'auth.validation.password')
    .regex(/\S/, 'auth.validation.passwordWhitespace'),
});
type SignUpFormValues = z.infer<typeof schemaSignUp>;

type SignUpProps = {
  onSubmit: (username: string, email: string, password: string) => void;
  loading: boolean;
  error: string | null;
};

export default function CreateAccountForm({ onSubmit, loading, error }: SignUpProps) {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignUpFormValues>({
    resolver: zodResolver(schemaSignUp),
  });

  const onSubmitForm: SubmitHandler<SignUpFormValues> = (data) => {
    onSubmit(data.username, data.email, data.password);
  };

  return (
    <form className="flex flex-col space-y-space-md" onSubmit={handleSubmit(onSubmitForm)}>
      <ErrorBanner message={error} />
      <div className="flex flex-col space-y-1.5">
        <label
          className="flex items-center justify-between font-label-md text-label-md text-text-main"
          htmlFor="username"
        >
          <span>{t('auth.signUpForm.usernameLabel', 'Username')}</span>
        </label>
        <div className="relative flex items-center">
          <span className="material-symbols-outlined absolute left-3 text-primary text-headline-sm pointer-events-none">
            person
          </span>
          <input {...register('username')} autoComplete="username" className="auth-input" id="username" placeholder={t('auth.signUpForm.usernamePlaceholder')} type="text" />
        </div>
        <FieldError message={errors.username?.message && t(errors.username.message)} />
      </div>

      <div className="flex flex-col space-y-1.5">
        <label
          className="flex items-center justify-between font-label-md text-label-md text-text-main"
          htmlFor="campus-id"
        >
          <span>{t('auth.signUpForm.campusEmailLabel', 'Campus Email')}</span>
        </label>
        <div className="relative flex items-center">
          <span className="material-symbols-outlined absolute left-3 text-primary text-headline-sm pointer-events-none">
            terminal
          </span>
          <input
            {...register('email')}
            autoComplete="email"
            className="auth-input"
            id="campus-id"
            placeholder={t('auth.signUpForm.campusEmailPlaceholder')}
            type="text"
          />
        </div>
        <FieldError message={errors.email?.message && t(errors.email.message)} />
      </div>
      <div className="flex flex-col space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="font-label-md text-label-md text-text-main" htmlFor="master-pwd">
            {t('auth.signUpForm.masterPasswordLabel', 'Master Password')}
          </label>
        </div>
        <div className="relative flex items-center">
          <span className="material-symbols-outlined absolute left-3 text-primary text-headline-sm pointer-events-none">
            key
          </span>
          <input
            className="auth-input auth-input--password"
            {...register('password')}
            autoComplete="new-password"
            id="master-pwd"
            placeholder="••••••••••••••••"
            type={showPassword ? 'text' : 'password'}
          />

          <button
            className="auth-password-toggle"
            onClick={() => setShowPassword(!showPassword)}
            type="button"
          >
            <span className="material-symbols-outlined text-headline-sm">
              {showPassword ? 'visibility_off' : 'visibility'}
            </span>
          </button>
        </div>
        <FieldError message={errors.password?.message && t(errors.password.message)} />
      </div>

      <button className="auth-submit-button" id="submit-btn" type="submit" disabled={loading}>
        <span className="material-symbols-outlined text-headline-sm" id="btn-icon">
          {loading ? 'progress_activity' : 'person_add'}
        </span>
        <span id="btn-text">{loading ? t('auth.signUpForm.loadingBtn', 'Creating Account...') : t('auth.signUpForm.submitBtn', 'Create Workspace Account')}</span>
      </button>
    </form>
  );
}
