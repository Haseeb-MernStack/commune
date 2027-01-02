import { useState, type FormEvent } from "react";
import {
  MAX_ACTIVE_TOKENS,
  TOKEN_EXPIRY_DAYS,
  TOKEN_SCOPES,
  type CreatedApiTokenDTO,
  type TokenScope,
} from "@commune/shared";
import { useApiTokens, useCreateApiToken, useRevokeApiToken } from "../hooks/useApiTokens";
import { formatEventTime } from "../lib/securityEvents";
import { formatDate } from "../lib/format";

const SCOPE_LABELS: Record<TokenScope, string> = {
  "read:profile": "Read your profile",
  "read:posts": "Read posts",
};

const day = (iso: string) => formatDate(iso, "medium");

/**
 * Settings: personal access tokens for scripts and tools. Read-only, always with an expiry. The
 * secret is shown once, right after creating, and kept only in this component's state: closing
 * the box or leaving the page forgets it for good.
 */
export default function ApiTokens() {
  const list = useApiTokens();
  const create = useCreateApiToken();
  const revoke = useRevokeApiToken();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<TokenScope[]>(["read:profile"]);
  const [days, setDays] = useState<number>(30);
  const [created, setCreated] = useState<CreatedApiTokenDTO | null>(null);
  const [copied, setCopied] = useState(false);

  const tokens = list.data ?? [];
  const full = tokens.length >= MAX_ACTIVE_TOKENS;

  const toggle = (scope: TokenScope) =>
    setScopes((cur) => (cur.includes(scope) ? cur.filter((s) => s !== scope) : [...cur, scope]));

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      {
        name: name.trim(),
        scopes,
        expiresInDays: days as (typeof TOKEN_EXPIRY_DAYS)[number],
      },
      {
        onSuccess: (token) => {
          setCreated(token);
          setCopied(false);
          setName("");
        },
      },
    );
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
    } catch {
      // The secret is selectable in the box, so it can still be copied by hand.
    }
  }

  return (
    <section className="card privacy-settings" aria-labelledby="api-tokens-title">
      <h2 id="api-tokens-title" className="push-title">
        Access tokens
      </h2>
      <p className="muted small">
        A token lets a script or tool read your data without your password. Tokens are read-only,
        stop working on their end date, and can be revoked at any time. You can have up to{" "}
        {MAX_ACTIVE_TOKENS}. Anyone who has a token can read what it allows, so keep it private.
      </p>

      {created && (
        <div className="token-secret" role="status">
          <p>
            <strong>Copy your new token now.</strong> It will not be shown again.
          </p>
          <input
            readOnly
            value={created.token}
            aria-label="Your new access token"
            onFocus={(e) => e.currentTarget.select()}
            spellCheck={false}
            autoComplete="off"
          />
          <div className="row">
            <button type="button" className="btn" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy token"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setCreated(null)}>
              I have saved it
            </button>
          </div>
        </div>
      )}

      {list.isLoading && <p className="muted small">Loading…</p>}
      {list.isError && (
        <p className="error" role="alert">
          Could not load your tokens.
        </p>
      )}
      {list.isSuccess && tokens.length === 0 && (
        <p className="muted small">You have no active tokens.</p>
      )}
      {tokens.length > 0 && (
        <ul className="person-list" aria-label="Your access tokens">
          {tokens.map((t) => (
            <li key={t.id} className="person-row">
              <span className="person-text">
                <span className="person-username">{t.name}</span>
                <span className="muted small">
                  {t.prefix}… · {t.scopes.map((s) => SCOPE_LABELS[s]).join(", ")}
                </span>
                <span className="muted small">
                  {t.lastUsedAt ? (
                    <>
                      Last used <time dateTime={t.lastUsedAt}>{formatEventTime(t.lastUsedAt)}</time>
                    </>
                  ) : (
                    "Never used"
                  )}{" "}
                  · Expires <time dateTime={t.expiresAt}>{day(t.expiresAt)}</time>
                </span>
              </span>
              <button
                type="button"
                className="btn btn-outline"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(t.id)}
                aria-label={`Revoke token ${t.name}`}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="token-form" onSubmit={submit}>
        <label>
          Name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder="For example: backup script"
            autoComplete="off"
            required
          />
        </label>
        <fieldset className="token-scopes">
          <legend className="muted small">Can</legend>
          {TOKEN_SCOPES.map((scope) => (
            <label key={scope} className="check-row">
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={() => toggle(scope)}
              />
              {SCOPE_LABELS[scope]}
            </label>
          ))}
        </fieldset>
        <label>
          Expires after
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {TOKEN_EXPIRY_DAYS.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="btn"
          disabled={create.isPending || full || scopes.length === 0 || name.trim() === ""}
        >
          {create.isPending ? "Creating…" : "Create token"}
        </button>
        {full && (
          <p className="muted small">
            Revoke a token to create another (limit {MAX_ACTIVE_TOKENS}).
          </p>
        )}
      </form>
    </section>
  );
}
