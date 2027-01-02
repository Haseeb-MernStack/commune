import { useState } from "react";
import {
  applyTextSizePreference,
  getTextSizePreference,
  type TextSizePreference,
} from "../lib/textSize";

const CHOICES: Array<{ value: TextSizePreference; label: string }> = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
];

/** Settings: pick Small, Default or Large text. Saved on this device and applied at once. */
export default function TextSizeSettings() {
  const [preference, setPreference] = useState<TextSizePreference>(() => getTextSizePreference());

  const choose = (value: TextSizePreference) => {
    setPreference(value);
    applyTextSizePreference(value);
  };

  return (
    <section className="card theme-settings" aria-labelledby="text-size-title">
      <h2 id="text-size-title" className="push-title">
        Text size
      </h2>
      <p className="muted small">
        Saved on this device. Makes text across Commune smaller or larger.
      </p>
      <div className="theme-choices" role="radiogroup" aria-label="Text size">
        {CHOICES.map((choice) => (
          <label key={choice.value} className="theme-choice">
            <input
              type="radio"
              name="text-size"
              value={choice.value}
              checked={preference === choice.value}
              onChange={() => choose(choice.value)}
            />
            {choice.label}
          </label>
        ))}
      </div>
    </section>
  );
}
