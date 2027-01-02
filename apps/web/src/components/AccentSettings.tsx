import { useState, type CSSProperties } from "react";
import {
  ACCENT_OPTIONS,
  applyAccentPreference,
  getAccentPreference,
  type AccentId,
} from "../lib/accent";

/** Settings: pick the accent colour used for buttons, links and focus rings. Saved on this device
 * and applied at once. The name is always shown, so colour is never the only signal. */
export default function AccentSettings() {
  const [preference, setPreference] = useState<AccentId>(() => getAccentPreference());

  const choose = (value: AccentId) => {
    setPreference(applyAccentPreference(value));
  };

  return (
    <section className="card theme-settings" aria-labelledby="accent-title">
      <h2 id="accent-title" className="push-title">
        Accent colour
      </h2>
      <p className="muted small">Saved on this device. Colours buttons, links and highlights.</p>
      <div className="theme-choices" role="radiogroup" aria-label="Accent colour">
        {ACCENT_OPTIONS.map((option) => (
          <label key={option.id} className="theme-choice">
            <input
              type="radio"
              name="accent"
              value={option.id}
              checked={preference === option.id}
              onChange={() => choose(option.id)}
            />
            <span
              className="accent-swatch"
              aria-hidden="true"
              style={{ "--swatch": option.light, "--swatch-dark": option.dark } as CSSProperties}
            />
            {option.label}
          </label>
        ))}
      </div>
    </section>
  );
}
