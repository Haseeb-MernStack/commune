import { useState } from "react";

/** Small built-in emoji set (~104 common emoji, grouped). No emoji library is added, so this stays well under 5 KB gzipped. */
const GROUPS: { id: string; label: string; icon: string; emojis: string[] }[] = [
  {
    id: "faces",
    label: "Smileys and faces",
    icon: "😀",
    emojis: ["😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "😊", "😇", "🙂", "🙃", "😉", "😌", "😍", "🥰", "😘", "😗", "😙", "😚", "😋", "😛", "😜", "🤪"],
  },
  {
    id: "gestures",
    label: "Hands and gestures",
    icon: "👍",
    emojis: ["👍", "👎", "👏", "🙌", "🙏", "🤝", "✌️", "🤞", "🤟", "👌", "💪", "🫶", "👊", "✊", "🤲", "👐", "👋", "🤚", "🖐️", "✋"],
  },
  {
    id: "hearts",
    label: "Hearts",
    icon: "❤️",
    emojis: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "💕", "💖", "💗", "💓", "💞", "💘"],
  },
  {
    id: "animals",
    label: "Animals",
    icon: "🐶",
    emojis: ["🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🐔", "🐧", "🐦", "🦄", "🐝", "🦋", "🐢", "🐍", "🐳"],
  },
  {
    id: "food",
    label: "Food and drink",
    icon: "🍎",
    emojis: ["🍎", "🍊", "🍋", "🍇", "🍓", "🍒", "🍑", "🥭", "🍍", "🥥", "🥝", "🍅", "🥑", "🥦", "🥕", "🌽", "🌶️", "🥔", "🍞", "🧀"],
  },
];

export default function EmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const [groupId, setGroupId] = useState(GROUPS[0].id);
  const group = GROUPS.find((g) => g.id === groupId) ?? GROUPS[0];

  return (
    <div
      role="dialog"
      aria-label="Emoji picker"
      style={{
        position: "absolute",
        bottom: "calc(100% + 8px)",
        left: 0,
        zIndex: 30,
        width: "min(320px, calc(100vw - 32px))",
        background: "var(--surface, #fff)",
        color: "var(--text, inherit)",
        border: "1px solid var(--border, #ccc)",
        borderRadius: "var(--radius-sm, 12px)",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
        padding: 8,
      }}
    >
      <div role="tablist" aria-label="Emoji categories" style={{ display: "flex", gap: 4, marginBottom: 8 }}>
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={groupId === g.id}
            aria-label={g.label}
            title={g.label}
            onClick={() => setGroupId(g.id)}
            style={{
              flex: 1,
              padding: "6px 0",
              fontSize: 18,
              lineHeight: 1,
              background: groupId === g.id ? "var(--accent-soft, #e7eafa)" : "transparent",
              border: "none",
              borderRadius: 8,
              cursor: "pointer",
            }}
          >
            {g.icon}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        aria-label={group.label}
        style={{ display: "grid", gridTemplateColumns: "repeat(8, 1fr)", gap: 2, maxHeight: 192, overflowY: "auto" }}
      >
        {group.emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={`Insert ${emoji}`}
            title={emoji}
            onClick={() => onSelect(emoji)}
            style={{ fontSize: 20, lineHeight: 1, padding: 6, background: "transparent", border: "none", borderRadius: 8, cursor: "pointer" }}
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
