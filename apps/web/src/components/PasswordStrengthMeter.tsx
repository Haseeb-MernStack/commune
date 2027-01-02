import { evaluatePasswordStrength } from "../lib/passwordStrength";

/** The strength bar and tip under a new password. Nothing until something is typed. */
export default function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const strength = evaluatePasswordStrength(password);
  return (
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
  );
}
