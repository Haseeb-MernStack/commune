import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import Icon, { type IconName } from "./Icon";

/** One row in the More menu: a page to open, an address on another site, or an action. */
export type MoreItem =
  | { key: string; label: string; icon: IconName; to: string }
  | { key: string; label: string; icon: ReactNode; href: string }
  | { key: string; label: string; icon: IconName; onSelect: () => void };

/**
 * The "More" entry of the left menu. It opens a popover with everything that is not one of the
 * main tabs. It is drawn in a portal, so the scrolling side column never clips it. Keyboard: Enter
 * or Down opens it, Up and Down move, Home and End jump, Esc closes and returns focus to the
 * button. Choosing a page, a click outside, scrolling or a route change closes it.
 */
export default function MoreMenu({ items, children }: { items: MoreItem[]; children: ReactNode }) {
  // The menu belongs to the page it was opened on.
  const { pathname } = useLocation();
  const [openAt, setOpenAt] = useState<string | null>(null);
  // Forget the open menu as soon as the path changes, so returning to the same page (Back, Forward)
  // does not bring it back. Done during render so it never flashes open.
  const [seenAt, setSeenAt] = useState(pathname);
  if (seenAt !== pathname) {
    setSeenAt(pathname);
    setOpenAt(null);
  }
  const open = openAt === pathname;
  const setOpen = (next: boolean | ((was: boolean) => boolean)) =>
    setOpenAt((was) =>
      (typeof next === "function" ? next(was === pathname) : next) ? pathname : null,
    );
  const [pos, setPos] = useState<CSSProperties | undefined>();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };

  // Sit beside the button, above it when there is room (like the account menus people know),
  // otherwise below it, and always inside the window.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const b = button.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const room = window.innerHeight - 16;
    const above = b.bottom - m.height >= 8;
    const top = above
      ? b.bottom - m.height
      : Math.min(b.top, Math.max(8, window.innerHeight - 8 - Math.min(m.height, room)));
    const left = Math.min(Math.max(8, b.left), window.innerWidth - m.width - 8);
    setPos({ top: Math.max(8, top), left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (
        target instanceof Element &&
        !menu.current?.contains(target) &&
        !button.current?.contains(target)
      ) {
        close(false);
      }
    };
    const away = (e: Event) => {
      if (e.target instanceof Node && menu.current?.contains(e.target)) return;
      close(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", away, { passive: true, capture: true });
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", away, { capture: true });
      window.removeEventListener("resize", away);
    };
  }, [open]);

  const onMenuKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      return close(true);
    }
    if (e.key === "Tab") return close(true);
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === "ArrowDown"
        ? (at + 1) % all.length
        : e.key === "ArrowUp"
          ? (at - 1 + all.length) % all.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? all.length - 1
              : -1;
    if (to >= 0) {
      e.preventDefault();
      all[to]?.focus();
    }
  };

  const row = (item: MoreItem) => {
    const icon = "href" in item ? item.icon : <Icon name={item.icon} size={22} />;
    const content = (
      <>
        <span className="more-icon">{icon}</span>
        <span>{item.label}</span>
      </>
    );
    if ("to" in item) {
      return (
        <Link
          key={item.key}
          to={item.to}
          role="menuitem"
          className="more-item"
          tabIndex={-1}
          onClick={() => close(false)}
        >
          {content}
        </Link>
      );
    }
    if ("href" in item) {
      return (
        <a
          key={item.key}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          className="more-item"
          tabIndex={-1}
          onClick={() => close(false)}
        >
          {content}
        </a>
      );
    }
    return (
      <button
        key={item.key}
        type="button"
        role="menuitem"
        className="more-item"
        tabIndex={-1}
        onClick={() => {
          close(false);
          item.onSelect();
        }}
      >
        {content}
      </button>
    );
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`side-link${open ? " active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            id={id}
            role="menu"
            tabIndex={-1}
            aria-label="More"
            className="post-menu more-menu"
            style={pos}
            onKeyDown={onMenuKey}
          >
            {items.map(row)}
          </div>,
          document.body,
        )}
    </>
  );
}
