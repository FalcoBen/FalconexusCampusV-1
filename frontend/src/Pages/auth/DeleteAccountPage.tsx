import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { confirmAccountDeletion } from "../../api/auth/gdprApi";

type Status = "confirm" | "pending" | "success" | "error";

export default function DeleteAccountPage() {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const [status, setStatus] = useState<Status>("confirm");
  const [message, setMessage] = useState("");

  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  const hasToken = Boolean(token);

  const handleConfirm = async () => {
    if (!token) return;
    setStatus("pending");
    try {
      const res = await confirmAccountDeletion(token);
      setStatus("success");
      setMessage(res.message);
    } catch (err: unknown) {
      setStatus("error");
      const serverMessage = (
        err as { response?: { data?: { message?: string } } }
      )?.response?.data?.message;
      setMessage(
        serverMessage ||
          t("auth.deleteAccount.errExpired", "This link is invalid or has expired. Request a new one."),
      );
    }
  };

  const heading = {
    confirm: t("auth.deleteAccount.confirmTitle", "Delete your account?"),
    pending: t("auth.deleteAccount.pendingTitle", "Deleting your account…"),
    success: t("auth.deleteAccount.successTitle", "Account deleted"),
    error: t("auth.deleteAccount.errorTitle", "Could not delete the account"),
  }[status];
  const icon = {
    confirm: "warning",
    pending: "hourglass_top",
    success: "delete_forever",
    error: "error",
  }[status];
  const tone = {
    confirm: "text-error",
    pending: "text-text-muted",
    success: "text-secondary",
    error: "text-error",
  }[status];

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-main px-6">
      <div className="w-full max-w-md space-y-5 rounded-2xl bg-surface-container/90 p-space-lg text-center border border-outline backdrop-blur-xl sm:p-space-xl">
        <span className={`material-symbols-outlined text-5xl ${tone}`}>
          {icon}
        </span>
        <h1 className="font-headline-md text-headline-md font-semibold text-text-main">
          {heading}
        </h1>

        {status === "confirm" && !hasToken && (
          <p className="font-body-md text-body-md text-error">
            {t("auth.deleteAccount.missingToken", "This link is missing its token. Open the link from your email again.")}
          </p>
        )}

        {status === "confirm" && hasToken && (
          <p className="font-body-md text-body-md text-text-muted">
            {t("auth.deleteAccount.confirmWarning", "This is your final confirmation. Deleting your account is permanent: it removes your profile, linked sign-in methods, two-factor settings and sessions, plus your study notes and folders, roadmaps, schedules, chat messages and attachments from every service. It cannot be undone. If you are not sure, close this page and keep your account.")}
          </p>
        )}

        {status === "pending" && (
          <p className="font-body-md text-body-md text-text-muted">
            {t("auth.deleteAccount.pendingDesc", "One moment while we confirm your request.")}
          </p>
        )}

        {(status === "success" || status === "error") && (
          <p
            className={`font-body-md text-body-md ${
              status === "error" ? "text-error" : "text-text-muted"
            }`}
          >
            {message}
          </p>
        )}

        {status === "confirm" && hasToken && (
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={handleConfirm}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-error px-4 py-2.5 font-semibold text-on-error border border-outline transition-all hover:bg-error/90 cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">
                delete_forever
              </span>
              {t("auth.deleteAccount.yesDeleteBtn", "Yes, delete my account")}
            </button>
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-outline px-4 py-2.5 font-semibold text-text-muted transition-all hover:bg-white/5"
            >
              {t("auth.deleteAccount.keepBtn", "Keep my account")}
            </Link>
          </div>
        )}

        {(status === "success" || status === "error") && (
          <Link
            to="/auth"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 font-semibold text-on-primary border border-outline transition-all hover:bg-primary/90"
          >
            <span className="material-symbols-outlined text-base">login</span>
            {t("auth.deleteAccount.goToSignIn", "Go to sign in")}
          </Link>
        )}
      </div>
    </div>
  );
}
