import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import type { SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { FieldError } from './CreateAccountForm';
import { ErrorBanner } from './AuthCard';

const schemaSignIn = z.object({
  email: z.string().email('auth.validation.email'),
  password: z
    .string()
    .min(8, 'auth.validation.password')
    .regex(/\S/, 'auth.validation.passwordWhitespace'),
});

type SignInFormProps = {
  onSubmit: (email: string, password: string) => void;
  loading: boolean;
  error: string | null;
  initialValues?: SignInFormValues | null;
};

type SignInFormValues = z.infer<typeof schemaSignIn>;

export default function SignInForm({ onSubmit, loading, error, initialValues }: SignInFormProps) {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(schemaSignIn),
  });

  useEffect(() => {
    if (initialValues) {
      reset(initialValues);
    }
  }, [initialValues, reset]);

  const onSubmitForm: SubmitHandler<SignInFormValues> = (data: any) => {
    onSubmit(data.email, data.password);
  };

  return (
    <form className="flex flex-col space-y-space-md" onSubmit={handleSubmit(onSubmitForm)}>
      <ErrorBanner message={error} />
      <div className="flex flex-col space-y-1.5">
        <label
          className="flex items-center justify-between font-label-md text-label-md text-text-main"
          htmlFor="campus-id"
        >
          <span>{t('auth.signInForm.campusEmailLabel', 'Campus Email')}</span>
        </label>
        <div className="relative flex items-center">
          <span className="material-symbols-outlined absolute left-3 text-primary text-headline-sm pointer-events-none">
            terminal
          </span>
          <input
            {...register('email')}
            autoComplete="username"
            className="auth-input"
            id="campus-id"
            placeholder={t('auth.signInForm.campusEmailPlaceholder', 'name@nexus.com')}
            type="text"
          />
        </div>
        <FieldError message={errors.email?.message && t(errors.email.message)} />
      </div>
      <div className="flex flex-col space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="font-label-md text-label-md text-text-main" htmlFor="master-pwd">
            {t('auth.signInForm.masterPasswordLabel', 'Master Password')}
          </label>
        </div>
        <div className="relative flex items-center">
          <span className="material-symbols-outlined absolute left-3 text-primary text-headline-sm pointer-events-none">
            key
          </span>
          <input
            {...register('password')}
            autoComplete="current-password"
            className="auth-input auth-input--password"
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
          {loading ? 'progress_activity' : 'login'} {/* You can animate rotation if you want! */}
        </span>
        <span id="btn-text">{loading ? t('auth.signInForm.loadingBtn', 'Signing In...') : t('auth.signInForm.submitBtn', 'Sign In to Workspace')}</span>
      </button>
    </form>
  );
}
