import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { contactSchema } from "@commune/shared";
import { api } from "../lib/api";
import { useAuth } from "../store/auth";

export default function ContactPage() {
  const { user } = useAuth();
  const [fields, setFields] = useState({
    name: user?.username ?? "",
    email: "",
    message: "",
    website: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"name" | "email" | "message" | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  const fieldRefs = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    message: useRef<HTMLTextAreaElement>(null),
  };
  const set = (k: keyof typeof fields) => (e: { target: { value: string } }) =>
    setFields((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    const parsed = contactSchema.safeParse(fields);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path[0];
      const field = path === "name" || path === "email" || path === "message" ? path : null;
      setError(issue?.message ?? "Check your details");
      setErrorField(field);
      if (field) fieldRefs[field].current?.focus();
      return;
    }
    setState("sending");
    try {
      await api("/contact", { method: "POST", body: parsed.data });
      setState("sent");
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Could not send your message");
      setErrorField(null);
    }
  };

  if (state === "sent") {
    return (
      <section className="card plus-hero">
        <h1>Thank you!</h1>
        <p className="muted">Your message was sent. We'll reply by email as soon as we can.</p>
      </section>
    );
  }

  return (
    <form className="card auth" onSubmit={(e) => void submit(e)} noValidate>
      <h1>Contact us</h1>
      <p className="muted">Questions, feedback or a bug to report? Write to us.</p>
      <label>
        Name
        <input
          ref={fieldRefs.name}
          value={fields.name}
          onChange={set("name")}
          maxLength={60}
          autoComplete="name"
          aria-invalid={errorField === "name" || undefined}
          aria-describedby={errorField === "name" ? "contact-error" : undefined}
        />
      </label>
      <label>
        Email
        <input
          ref={fieldRefs.email}
          type="email"
          value={fields.email}
          onChange={set("email")}
          maxLength={120}
          autoComplete="email"
          aria-invalid={errorField === "email" || undefined}
          aria-describedby={errorField === "email" ? "contact-error" : undefined}
        />
      </label>
      <label>
        Message
        <textarea
          ref={fieldRefs.message}
          value={fields.message}
          onChange={set("message")}
          rows={6}
          maxLength={2000}
          aria-invalid={errorField === "message" || undefined}
          aria-describedby={errorField === "message" ? "contact-error" : undefined}
        />
      </label>
      {/* Honeypot: hidden from people, tempting for bots. */}
      <input
        className="hp"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={fields.website}
        onChange={set("website")}
        name="website"
      />
      {error && (
        <p className="error" id="contact-error" role={errorField ? undefined : "alert"}>
          {error}
        </p>
      )}
      <button className="btn" disabled={state === "sending"}>
        {state === "sending" ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
