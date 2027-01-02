import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { changePasswordSchema, type AuthResponse, type ChangePasswordInput } from "@commune/shared";
import { api, setAccessToken } from "../lib/api";
import { queryKeys } from "../lib/queryKeys";
import { useAuth } from "../store/auth";
import PasswordStrengthMeter from "./PasswordStrengthMeter";

const EMPTY = { current: "", next: "", confirm: "" };

/** Settings: choose a new password. This browser stays signed in, every other session ends. */
export default function ChangePassword() {
  const { setUser } = useAuth();
  const queryClient = useQueryClient();
  const [fields, setFields] = useState(EMPTY);
  const [invalid, setInvalid] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: (input: ChangePasswordInput) =>
      api<AuthResponse>("/me/password", { method: "POST", body: input }),
    onSuccess: (res) => {
      setAccessToken(res.accessToken);
      setUser(res.user);
      setFields(EMPTY);
      void queryClient.invalidateQueries({ queryKey: queryKeys.securityEvents() });
    },
  });

  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => {
    const { value } = e.target;
    setFields((f) => ({ ...f, [key]: value }));
    setInvalid(null);
    // Not while it is being saved: the pending state is what stops a second submit.
    if (!change.isPending) change.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (change.isPending) return;
    change.reset();
    const parsed = changePasswordSchema.safeParse({
      currentPassword: fields.current,
      newPassword: fields.next,
    });
    if (fields.next !== fields.confirm) setInvalid("The two new passwords don't match");
    else if (!parsed.success) setInvalid(parsed.error.issues[0]?.message ?? "Invalid input");
    else {
      setInvalid(null);
      change.mutate(parsed.data);
    }
  };

  const error = invalid ?? change.error?.message;

  return (
    <section className="card privacy-settings" aria-labelledby="change-password-title">
      <h2 id="change-password-title" className="push-title">
        Change password
      </h2>
      <p className="muted small">
        Your other devices are signed out within 15 minutes. If you signed up with Google or don't
        remember your password, use <Link to="/forgot-password">Forgot your password?</Link>{" "}
        instead.
      </p>
      <form className="token-form" onSubmit={submit}>
        <label className="field">
          <span>Current password</span>
          <input
            type="password"
            value={fields.current}
            onChange={set("current")}
            autoComplete="current-password"
            maxLength={128}
            required
          />
        </label>
        <label className="field">
          <span>New password</span>
          <input
            type="password"
            value={fields.next}
            onChange={set("next")}
            autoComplete="new-password"
            aria-describedby="change-password-hint"
            minLength={8}
            maxLength={128}
            required
          />
          <small id="change-password-hint" className="muted field-hint">
            At least 8 characters.
          </small>
          <PasswordStrengthMeter password={fields.next} />
        </label>
        <label className="field">
          <span>Repeat new password</span>
          <input
            type="password"
            value={fields.confirm}
            onChange={set("confirm")}
            autoComplete="new-password"
            maxLength={128}
            required
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p className="muted small" role="status" aria-live="polite">
          {change.isSuccess ? "Your password was changed." : ""}
        </p>
        <div className="row">
          <button className="btn" type="submit" disabled={change.isPending}>
            {change.isPending ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
    </section>
  );
}
