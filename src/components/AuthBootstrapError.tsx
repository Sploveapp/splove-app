import { useAuth } from "../contexts/AuthContext";
import { useTranslation } from "../i18n/useTranslation";

type Props = {
  title?: string;
  message: string;
  onRetry: () => void;
  onSignOut?: () => void;
  retryLabel?: string;
  signOutLabel?: string;
};

/** Écran de secours quand auth/profil dépasse le timeout bootstrap (iOS / réseau instable). */
export function AuthBootstrapError({
  title = "Connexion impossible",
  message,
  onRetry,
  onSignOut,
  retryLabel = "Réessayer",
  signOutLabel = "Se déconnecter",
}: Props) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-6 py-16 text-app-text">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-3 max-w-sm text-center text-sm leading-relaxed text-app-muted">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-6 rounded-xl bg-app-brand px-5 py-2.5 text-sm font-semibold text-white"
      >
        {retryLabel}
      </button>
      {onSignOut ? (
        <button
          type="button"
          onClick={onSignOut}
          className="mt-3 rounded-xl border border-app-border bg-app-card px-5 py-2.5 text-sm font-medium text-app-text"
        >
          {signOutLabel}
        </button>
      ) : null}
    </main>
  );
}

/** Lecture profil en échec : reprise explicite, session conservée, pas d’onboarding. */
export function ProfileReadRetry() {
  const { t } = useTranslation();
  const { retryProfileLoad, signOut } = useAuth();
  return (
    <AuthBootstrapError
      title={t("profile_read_failed_title")}
      message={t("profile_read_failed_message")}
      onRetry={retryProfileLoad}
      onSignOut={() => void signOut()}
      retryLabel={t("auth_bootstrap_retry")}
      signOutLabel={t("auth_bootstrap_sign_out")}
    />
  );
}
