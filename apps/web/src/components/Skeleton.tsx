import type { CSSProperties, ReactNode } from "react";

/**
 * Loading placeholders that copy the shape of the real content (like Instagram's grey blocks),
 * so the screen is laid out immediately and nothing jumps when the data arrives.
 * Styles live in styles/skeleton.css.
 */

/** One grey block. Give it a width and height, or use the shape classes. */
export function Sk({
  w,
  h,
  circle,
  className = "",
  style,
}: {
  w?: number | string;
  h?: number | string;
  circle?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`sk${circle ? " sk-circle" : ""} ${className}`}
      style={{ width: w, height: h, ...style }}
      aria-hidden="true"
    />
  );
}

/** Wraps a group of placeholders so screen readers hear one short "loading" message. */
function Busy({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sk-sr">{label}</span>
      {children}
    </div>
  );
}

// Different widths so a list does not look like a copied block.
const BODY_WIDTHS = [["92%", "78%", "55%"], ["85%", "40%"], ["96%", "88%", "64%"], ["70%"]];

/**
 * A line of text: the box is as tall as the real line (`lineHeight`), and only a bar of about
 * 12px is painted in the middle of it, so a block of these takes the same room as the text.
 */
export function SkText({
  w,
  lineHeight,
  className = "",
}: {
  w?: number | string;
  lineHeight: string;
  className?: string;
}) {
  return (
    <Sk className={`sk-text ${className}`} w={w} style={{ "--lh": lineHeight } as CSSProperties} />
  );
}

/** The post body is 0.96875rem at a line height of 1.55 (see .post-body). */
const BODY_LINE = "1.5016rem";

/**
 * Laid out like PostCard (.ig-post): avatar and name row, text, picture, the 44px action bar and
 * the likes line, with the same gaps, so the real post replaces it without moving anything below.
 * The picture uses the 4:3 box a post without a stored size gets (see PostImage).
 */
export function PostSkeleton({ index = 0 }: { index?: number }) {
  const lines = BODY_WIDTHS[index % BODY_WIDTHS.length]!;
  const withImage = index % 3 === 1;
  return (
    <div className="card post ig-post sk-post" aria-hidden="true">
      <div className="ig-head">
        <Sk circle w={40} h={40} />
        <div className="ig-who">
          <SkText w={140} lineHeight="1.3rem" />
        </div>
      </div>
      <div>
        {lines.map((w, i) => (
          <SkText key={i} w={w} lineHeight={BODY_LINE} />
        ))}
      </div>
      {withImage && <Sk className="sk-image" />}
      <div className="ig-bar sk-bar">
        <Sk circle w={25} h={25} />
        <Sk circle w={25} h={25} />
        <Sk circle w={24} h={24} />
      </div>
      <div className="ig-stats">
        <SkText w={72} lineHeight="1.3125rem" />
      </div>
    </div>
  );
}

export function PostListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Busy label="Loading posts">
      {Array.from({ length: count }, (_, i) => (
        <PostSkeleton key={i} index={i} />
      ))}
    </Busy>
  );
}

/** The "What's happening" panel. */
export function NewsPanelSkeleton({ count = 5 }: { count?: number }) {
  return (
    <Busy label="Loading news">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="sk-news" aria-hidden="true">
          <Sk className="sk-line" w="40%" />
          <Sk className="sk-line tall" w="95%" />
          <Sk className="sk-line tall" w={i % 2 ? "60%" : "75%"} />
        </div>
      ))}
    </Busy>
  );
}

/** Cards on the full news page. */
export function NewsCardsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <Busy label="Loading headlines">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card sk-news-card" aria-hidden="true">
          <Sk className="sk-line" w="30%" />
          <Sk className="sk-line tall" w="92%" />
          <Sk className="sk-line tall" w={i % 2 ? "55%" : "70%"} />
        </div>
      ))}
    </Busy>
  );
}

/** Rows with an avatar and two lines: conversations, notifications, communities. */
export function RowsSkeleton({
  count = 6,
  avatar = 44,
  card = false,
}: {
  count?: number;
  avatar?: number;
  card?: boolean;
}) {
  return (
    <Busy label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`sk-convo${card ? " card" : ""}`} aria-hidden="true">
          <Sk circle w={avatar} h={avatar} />
          <div className="sk-stack">
            <Sk className="sk-line tall" w={`${40 + ((i * 17) % 35)}%`} />
            <Sk className="sk-line" w={`${55 + ((i * 11) % 35)}%`} />
          </div>
        </div>
      ))}
    </Busy>
  );
}

export function ThreadSkeleton() {
  const sides = [false, false, true, false, true, true, false];
  return (
    <Busy label="Loading conversation">
      <div className="sk-thread" aria-hidden="true">
        {sides.map((me, i) => (
          <Sk key={i} className={`sk-bubble${me ? " me" : ""}`} w={`${30 + ((i * 13) % 35)}%`} />
        ))}
      </div>
    </Busy>
  );
}

/**
 * Laid out like the profile card: the 132px cover, the 96px photo (with its 4px ring) overlapping
 * it by half, the name, joined and bio lines at their real line heights, and the three stats.
 */
export function ProfileSkeleton() {
  return (
    <Busy label="Loading profile">
      <div className="card sk-profile" aria-hidden="true">
        <Sk className="sk-cover" w="100%" h={132} />
        <div className="sk-profile-body">
          <div className="sk-profile-head">
            <Sk circle w={96} h={96} />
            <Sk className="sk-pill sk-profile-btn" w={110} />
          </div>
          <div className="sk-profile-identity">
            <SkText w="42%" lineHeight="1.86rem" />
            <SkText w="28%" lineHeight="1.35rem" />
          </div>
          <SkText w="75%" lineHeight="1.55rem" />
        </div>
        <div className="sk-stats">
          {[0, 1, 2].map((i) => (
            <div key={i} className="sk-stat">
              <SkText w="40%" lineHeight="1.95rem" />
              <SkText w="60%" lineHeight="1.23rem" />
            </div>
          ))}
        </div>
      </div>
      <PostSkeleton index={0} />
      <PostSkeleton index={2} />
    </Busy>
  );
}

/** Generic stack of cards, for pages without a special shape. */
export function CardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Busy label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card sk-news-card" aria-hidden="true">
          <Sk className="sk-line tall" w="50%" />
          <Sk className="sk-line" w="90%" />
          <Sk className="sk-line" w="65%" />
        </div>
      ))}
    </Busy>
  );
}

/** Shown while the app signs you in and while a page's code downloads. */
export function PageSkeleton() {
  return (
    <div className="route-loading">
      <Sk className="sk-page-title" />
      <PostListSkeleton count={3} />
    </div>
  );
}
