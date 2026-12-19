import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { loginSchema, registerSchema } from "@commune/shared";
import { useCapsLock } from "../hooks/useCapsLock";
import { evaluatePasswordStrength } from "../lib/passwordStrength";
import { ApiError } from "../lib/api";
import { useAuth } from "../store/auth";
import CheckEmail from "./CheckEmail";
import GoogleButton, { GOOGLE_CLIENT_ID } from "./GoogleButton";

/**
 * Where to send someone after signing in: the page they were asked to sign in for (`from`), when it
 * is a local path. Anything else (such as a full URL or a protocol-relative `//host` path) goes home.
 */
function afterSignInPath(from: { pathname?: unknown; search?: unknown } | undefined): string {
  if (typeof from?.pathname !== "string") return "/";
  const path = `${from.pathname}${typeof from.search === "string" ? from.search : ""}`;
  return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\") ? path : "/";
}

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { user, login, register, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const locationState = useLocation().state as {
    notice?: string;
    from?: { pathname?: unknown; search?: unknown };
  } | null;
  const notice = locationState?.notice;
  const returnTo = afterSignInPath(locationState?.from);
  const [fields, setFields] = useState({ username: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when the address must be confirmed before the account can be used.
  const [confirmEmail, setConfirmEmail] = useState<{
    email: string;
    reason: "signup" | "signin";
  } | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const password = useCapsLock();
  const confirm = useCapsLock();

  const [confirmPassword, setConfirmPassword] = useState("");
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [confirmTouched, setConfirmTouched] = useState(false);
  const passwordsMatch = confirmPassword.length > 0 && fields.password === confirmPassword;
  const confirmError =
    confirmTouched && !passwordsMatch
      ? confirmPassword.length === 0
        ? "Confirm your password"
        : "Passwords do not match"
      : null;

  if (user) return <Navigate to={returnTo} replace />;

  const strength =
    mode === "register" && fields.password.length > 0
      ? evaluatePasswordStrength(fields.password)
      : null;

  const set = (key: keyof typeof fields) => (e: ChangeEvent<HTMLInputElement>) =>
    setFields((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "register" && !passwordsMatch) {
      setConfirmTouched(true);
      return;
    }
    const parsed =
      mode === "login" ? loginSchema.safeParse(fields) : registerSchema.safeParse(fields);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid input");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        await login(loginSchema.parse(fields));
      } else {
        const result = await register(registerSchema.parse(fields));
        if (result.status === "confirm") {
          setConfirmEmail({ email: result.email, reason: "signup" });
          return;
        }
      }
      navigate(returnTo, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
        setConfirmEmail({ email: fields.email.trim().toLowerCase(), reason: "signin" });
        return;
      }
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const google = async (credential: string) => {
    setError(null);
    setBusy(true);
    try {
      await loginWithGoogle(credential);
      navigate(returnTo, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  if (confirmEmail) {
    return (
      <CheckEmail
        email={confirmEmail.email}
        reason={confirmEmail.reason}
        onBack={() => setConfirmEmail(null)}
      />
    );
  }

  return (
    <form className="card auth" onSubmit={(e) => void submit(e)}>
      <h1>{mode === "login" ? "Welcome back" : "Join Commune"}</h1>
      {GOOGLE_CLIENT_ID && (
        <>
          <GoogleButton
            onCredential={(c) => void google(c)}
            text={mode === "login" ? "signin_with" : "signup_with"}
          />
          <p className="divider">
            <span>or use your email</span>
          </p>
        </>
      )}
      {mode === "register" && (
        <label>
          Username
          <input
            value={fields.username}
            onChange={(e) => setFields((f) => ({ ...f, username: e.target.value.toLowerCase() }))}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            maxLength={24}
            aria-describedby="username-hint"
          />
          <small id="username-hint" className="muted field-hint">
            3 to 24 lowercase letters, numbers or underscores.
          </small>
        </label>
      )}
      <label>
        Email
        <input
          type="email"
          value={fields.email}
          onChange={set("email")}
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
        />
      </label>
      <label>
        Password
        <span className="password-field">
          <input
            type={showPassword ? "text" : "password"}
            value={fields.password}
            onChange={set("password")}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            // Logging in submits from here; signing up still has the confirmation to fill.
            enterKeyHint={mode === "login" ? "go" : "next"}
            {...password.capsLockHandlers}
            onBlur={password.clearCapsLock}
            aria-describedby={mode === "register" ? "password-hint" : undefined}
          />
          <button
            type="button"
            className="password-toggle"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </span>
        <CapsLockHint on={password.capsLock} />
        {mode === "register" && (
          <>
            <small id="password-hint" className="muted field-hint">
              At least 8 characters.
            </small>
            {strength && (
              <div className="password-strength" aria-live="polite">
                <div className="password-strength-track" aria-hidden="true">
                  <span
                    className={`password-strength-fill password-strength-${strength.level}`}
                    style={{ width: `${(strength.score / 3) * 100}%` }}
                  />
                </div>
                <small className="password-strength-text">
                  Password strength: <strong>{strength.label}</strong>
                  {strength.tip ? ` — ${strength.tip}` : ""}
                </small>
              </div>
            )}
          </>
        )}
      </label>
      {mode === "register" && (
        <label>
          Confirm password
          <span className="password-field">
            <input
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setConfirmTouched(true);
              }}
              onBlur={() => {
                setConfirmTouched(true);
                confirm.clearCapsLock();
              }}
              {...confirm.capsLockHandlers}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              aria-invalid={Boolean(confirmError)}
              aria-describedby={confirmError ? "confirm-password-error" : undefined}
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowConfirmPassword((v) => !v)}
              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
            >
              {showConfirmPassword ? "Hide" : "Show"}
            </button>
          </span>
          <CapsLockHint on={confirm.capsLock} />
          <span aria-live="polite">
            {confirmError && (
              <small id="confirm-password-error" className="error field-hint">
                {confirmError}
              </small>
            )}
          </span>
        </label>
      )}
      {notice && mode === "login" && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {mode === "login" && (
        <p className="muted right">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
      )}
      <button
        type="submit"
        className="btn block"
        disabled={busy || (mode === "register" && !passwordsMatch)}
        aria-busy={busy}
      >
        {busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
      </button>
      {mode === "register" && (
        <p className="muted small center">
          By creating an account you agree to the <Link to="/terms">Terms</Link> and the{" "}
          <Link to="/privacy">Privacy Policy</Link>.
        </p>
      )}
      <p className="muted center">
        {mode === "login" ? (
          <>
            New here? <Link to="/register">Create an account</Link>
          </>
        ) : (
          <>
            Already a member? <Link to="/login">Log in</Link>
          </>
        )}
      </p>
    </form>
  );
}

/** A polite "Caps Lock is on" line under a password field, only while it is true. */
function CapsLockHint({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <small role="status" className="muted field-hint">
      Caps Lock is on
    </small>
  );
}
