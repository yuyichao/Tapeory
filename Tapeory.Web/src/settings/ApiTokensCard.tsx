import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { createApiToken, deleteApiToken, listApiTokens, type ApiTokenResponse, type NewApiTokenResponse } from "../api/auth";
import { AGENT_GUIDE_URL } from "../api/client";
import { formatRelativeTime } from "../relativeTime";

/** The account's access tokens, for scripts and agents that print without the web pages. */
export function ApiTokensCard({ icon }: { icon: ReactNode }) {
  const { t, i18n } = useTranslation();
  const [tokens, setTokens] = useState<ApiTokenResponse[] | null>(null);
  // The one just made, the only time it can be shown.
  const [created, setCreated] = useState<NewApiTokenResponse | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listApiTokens()
      .then(setTokens)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : t("settings.usersActionError")));
  }, [t]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);

    try {
      await action();
      setTokens(await listApiTokens());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.usersActionError"));
    } finally {
      setBusy(false);
    }
  }

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      setCreated(await createApiToken(name.trim()));
      setName("");
    });
  }

  function handleDelete(token: ApiTokenResponse) {
    if (!confirm(t("settings.tokensDeleteConfirm", { name: token.name }))) return;
    void run(async () => {
      await deleteApiToken(token.id);
      if (created?.details.id === token.id) setCreated(null);
    });
  }

  return (
    <div className="card settings-section settings-section--wide">
      <div className="settings-section__head">
        {icon}
        <h3>{t("settings.tokens")}</h3>
      </div>
      <p className="settings-backup__intro">
        {t("settings.tokensIntro")}{" "}
        <a href={AGENT_GUIDE_URL} target="_blank" rel="noreferrer">
          {t("settings.tokensGuide")}
        </a>
      </p>

      {created && (
        <div className="settings-users__temporary" role="status">
          <p>{t("settings.tokensCreated", { name: created.details.name })}</p>
          <code className="settings-tokens__secret">{created.token}</code>
          <p className="settings-users__hint">{t("settings.tokensCreatedHint")}</p>
          <div className="settings-confirm__actions">
            {/* Browsers have no clipboard for pages without HTTPS; the token can be selected there. */}
            {navigator.clipboard && (
              <button type="button" className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(created.token)}>
                {t("settings.usersCopy")}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setCreated(null)}>
              {t("common.close")}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="settings-users__error" role="alert">
          {error}
        </p>
      )}

      {tokens && tokens.length > 0 && (
        <ul className="settings-users__list">
          {tokens.map((token) => (
            <li key={token.id} className="settings-users__item">
              <div className="settings-users__who">
                <span className="settings-users__name">{token.name}</span>
                <span className="settings-users__meta">
                  {token.lastUsedAt
                    ? t("settings.tokensLastUsed", { when: formatRelativeTime(token.lastUsedAt, i18n.language) })
                    : t("settings.tokensNeverUsed")}
                </span>
              </div>
              <div className="settings-users__actions">
                <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => handleDelete(token)}>
                  {t("common.delete")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form className="settings-users__add" onSubmit={handleCreate} aria-label={t("settings.tokensCreate")}>
        <label className="properties-field">
          {t("settings.tokensName")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("settings.tokensNamePlaceholder")}
            maxLength={100}
            autoComplete="off"
            required
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
          {t("settings.tokensCreate")}
        </button>
      </form>
    </div>
  );
}
