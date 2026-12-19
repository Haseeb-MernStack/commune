import { useEffect, useState } from "react";
import { api } from "../lib/api";

/** Seconds before another link can be asked for. The server limits it too. */
export const RESEND_WAIT = 60;

/**
 * Shown when an email address has to be confirmed before the account can be used: right after
 * signing up, and when someone signs in with an address they never confirmed.
 */
export default function CheckEmail({
  email,
  reason,
  onBack,
}: {
  email: string;
  /** "signup": the link was just sent. "signin": the person tried to sign in without confirming. */
  reason: "signup" | "signin";
  onBack: () => void;
}) {
  const [wait, setWait] = useState(reason === "signup" ? RESEND_WAIT : 0);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  const resend = async () => {
    setState("sending");
    try {
      await api("/auth/request-verification", { method: "POST", body: { email } });
      setState("sent");
      setWait(RESEND_WAIT);
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="card auth" role="region" aria-labelledby="check-email-title">
      <h1 id="check-email-title">Check your email</h1>
      {reason === "signup" ? (
        <p>
          We sent a link to <strong>{email}</strong>. Open it to finish creating your account. It
          works for 24 hours.
        </p>
      ) : (
        <p>
          <strong>{email}</strong> has not been confirmed yet. Open the link we emailed you, or ask
          for a new one.
        </p>
      )}
      <p className="muted small">
        Nothing arrived? Look in your spam folder, and check the address is spelled right.
      </p>
      <button
        type="button"
        className="btn block"
        disabled={wait > 0 || state === "sending"}
        onClick={() => void resend()}
      >
        {state === "sending"
          ? "Sending…"
          : wait > 0
            ? `Send a new link in ${wait}s`
            : "Send a new link"}
      </button>
      <p className="muted small" role="status" aria-live="polite">
        {state === "sent" &&
          "If this address is waiting to be confirmed, a new link is on its way."}
        {state === "failed" && "Could not send a link right now. Try again in a few minutes."}
      </p>
      <button type="button" className="btn btn-ghost block" onClick={onBack}>
        {reason === "signup" ? "Use a different email" : "Back to sign in"}
      </button>
    </div>
  );
}
