import type { ReactNode } from "react";
import Icon, { type IconName } from "./Icon";

/** Shared presentation for a list that loaded successfully but has no items yet. */
export default function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: IconName;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true">
        <Icon name={icon} size={28} />
      </span>
      <h2 className="empty-state-title">{title}</h2>
      <p className="muted empty-state-body">{description}</p>
      {action}
    </div>
  );
}
