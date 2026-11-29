import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { loginSchema, registerSchema } from "@commune/shared";
import { evaluatePasswordStrength } from "../lib/passwordStrength";
import { useAuth } from "../store/auth";
import GoogleButton, { GOOGLE_CLIENT_ID } from "./GoogleButton";

export default function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { user, login, register, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [fields, setFields] = useState({ username: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"username" | "email" | "password" | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const strength =
    mode === "register" && fields.password.length > 0
      ? evaluatePasswordStrength(fields.password)
      : null;

  const passwordHint = mode === "register" ? "password-hint" : undefined;
  const fieldRefs = {
    username: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };
  // The ids a field is announced with: its hint, and the error when it is the failed field.
  const describedBy = (field: "username" | "email" | "password", hint?: string) =>
    [hint, errorField === field ? "auth-error" : undefined].filter(Boolean).join(" ") || undefined;
  const set = (key: keyof typeof fields) => (e: ChangeEvent<HTMLInputElement>) =>
    setFields((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    const parsed =
      mode === "login" ? loginSchema.safeParse(fields) : registerSchema.safeParse(fields);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path[0];
      const field =
        path === "username" || path === "email" || path === "password" ? path : null;
      setError(issue?.message ?? "Invalid input");
      setErrorField(field);
      if (field) fieldRefs[field].current?.focus();
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") await login(loginSchema.parse(fields));
      else await register(registerSchema.parse(fields));
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setErrorField(null);
    } finally {
      setBusy(false);
    }
  };

  const google = async (credential: string) => {
    setError(null);
    setErrorField(null);
    setBusy(true);
    try {
      await loginWithGoogle(credential);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
      setErrorField(null);
    } finally {
      setBusy(false);
    }
  };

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
            ref={fieldRefs.username}
            value={fields.username}
            onChange={(e) => setFields((f) => ({ ...f, username: e.target.value.toLowerCase() }))}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={24}
            aria-invalid={errorField === "username" || undefined}
            aria-describedby={describedBy("username", "username-hint")}
          />
          <small id="username-hint" className="muted field-hint">
            3 to 24 lowercase letters, numbers or underscores.
          </small>
        </label>
      )}
      <label>
        Email
        <input
          ref={fieldRefs.email}
          type="email"
          value={fields.email}
          onChange={set("email")}
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={errorField === "email" || undefined}
          aria-describedby={describedBy("email")}
        />
      </label>
      <label>
        Password
        <span className="password-field">
          <input
            ref={fieldRefs.password}
            type={showPassword ? "text" : "password"}
            value={fields.password}
            onChange={set("password")}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            aria-invalid={errorField === "password" || undefined}
            aria-describedby={describedBy("password", passwordHint)}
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
      {notice && mode === "login" && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" id="auth-error" role={errorField ? undefined : "alert"}>
          {error}
        </p>
      )}
      {mode === "login" && (
        <p className="muted right">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
      )}
      <button type="submit" className="btn block" disabled={busy} aria-busy={busy}>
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
