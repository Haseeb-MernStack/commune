import { Suspense, lazy, memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import { Link } from "react-router-dom";
import {
  FREE_POST_LENGTH,
  IMAGE_ALT_LENGTH,
  PLUS_POST_LENGTH,
  type PostDTO,
} from "@commune/shared";
import { useAuth } from "../store/auth";
import RichText from "./RichText";
import {
  useDeletePost,
  usePinPost,
  useToggleLike,
  useUndoableDeletePost,
  useUpdatePost,
} from "../hooks/usePosts";
import { useHiddenPosts } from "../lib/pendingDeletes";
import { confirm } from "../lib/confirm";
import { useToggleBookmark } from "../hooks/useBookmarks";
import { useDoubleTap } from "../hooks/useDoubleTap";
import { useAutosize } from "../hooks/useAutosize";
import { formatPrice, useCheckout } from "../hooks/usePayments";
import { useSetBlock } from "../hooks/useBlocks";
import { assetUrl } from "../lib/api";
import { copyLink, shareContent } from "../lib/share";
import Avatar from "./Avatar";
import Icon from "./Icon";
import PlusBadge from "./PlusBadge";
import PostImage from "./PostImage";
import { formatCount, formatDateTime, formatExactCount } from "../lib/format";
import { hueFor } from "../lib/hue";
import RelativeTime from "./RelativeTime";
import { previewText } from "../lib/preview";
import { tap } from "../lib/haptics";
import PostMenu, { type MenuItem } from "./PostMenu";
import ReportForm from "./ReportForm";

const ImageViewer = lazy(() => import("./ImageViewer"));

function PostCard({
  post,
  fullText = false,
  highlight,
  priority = false,
}: {
  post: PostDTO;
  fullText?: boolean;
  highlight?: string;
  /** The first post on a page: its picture is fetched at once instead of lazily. */
  priority?: boolean;
}) {
  const { user } = useAuth();
  const like = useToggleLike();
  const del = useDeletePost();
  const pin = usePinPost();
  const deleteWithUndo = useUndoableDeletePost();
  const hidden = useHiddenPosts();
  const checkout = useCheckout();
  const update = useUpdatePost();
  const setBlock = useSetBlock();
  const bookmark = useToggleBookmark();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.content);
  const editRef = useRef<HTMLTextAreaElement>(null);
  // "" while closed, so opening the editor re-runs the sizing on the filled text.
  useAutosize(editRef, editing ? draft : "");
  const [altDraft, setAltDraft] = useState(post.imageAlt ?? "");
  const cardRef = useRef<HTMLElement>(null);
  const restoreEditFocus = useRef(false);
  const [reporting, setReporting] = useState(false);
  // Plays the small "pop" only right after a tap, never when a post first appears.
  const [popped, setPopped] = useState<"like" | "save" | null>(null);
  const [heart, setHeart] = useState(false);
  const [heartKey, setHeartKey] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const preview = useMemo(() => previewText(post.content), [post.content]);
  const collapsed = !fullText && preview.truncated && !expanded;
  const likeWord = post.likeCount === 1 ? "like" : "likes";
  const commentWord = post.commentCount === 1 ? "comment" : "comments";
  useEffect(() => {
    setExpanded(false);
  }, [post.content]);
  useEffect(() => {
    if (editing || !restoreEditFocus.current) return;
    restoreEditFocus.current = false;
    cardRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus();
  }, [editing]);

  const mine = user?.id === post.author.id;
  const isAdmin = user?.role === "admin";
  const max = user?.plus ? PLUS_POST_LENGTH : Math.max(FREE_POST_LENGTH, post.content.length);

  const startEdit = () => {
    setDraft(post.content);
    setAltDraft(post.imageAlt ?? "");
    update.reset();
    setEditing(true);
  };
  const closeEdit = () => {
    restoreEditFocus.current = true;
    setEditing(false);
  };
  const save = () => {
    const next = draft.trim();
    const nextAlt = altDraft.trim();
    const altChanged = Boolean(post.imageUrl) && nextAlt !== (post.imageAlt ?? "");
    if (update.isPending) return;
    if (next === post.content && !altChanged) return closeEdit();
    update.mutate(
      { id: post.id, content: next, ...(altChanged ? { imageAlt: nextAlt } : {}) },
      { onSuccess: closeEdit },
    );
  };

  const postPath = `/posts/${post.id}`;
  const shareTarget = {
    to: postPath,
    url: `${window.location.origin}${postPath}`,
    copiedBody: "Share this post with anyone.",
  };

  const copyPostLink = () => copyLink(shareTarget);

  const share = () =>
    shareContent({
      ...shareTarget,
      title: `@${post.author.username} on Commune`,
      // Paid posts never put their text in a share sheet.
      text: post.priceCents == null ? post.content.slice(0, 120) : undefined,
    });

  // Tapping twice quickly likes the post (and never un-likes it). Works with a mouse and on touch.
  const showHeart = () => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setHeartKey((value) => value + 1);
      setHeart(true);
    }
    if (!post.likedByMe && !like.isPending) like.mutate(post.id);
  };
  const onTextTap = useDoubleTap(showHeart);
  // A tap on the image opens it full screen inside the app, after the short wait that tells one
  // tap from two (two taps like the post). Clicks with Ctrl, Cmd or Shift open it straight away.
  const [viewing, setViewing] = useState(false);
  const tapImage = useDoubleTap(showHeart, () => setViewing(true));
  const onImageTap = (e: MouseEvent<HTMLButtonElement>) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return setViewing(true);
    tapImage(e);
  };
  const menuItems: MenuItem[] = [
    { key: "copy", label: "Copy link", icon: "link", onSelect: () => void copyPostLink() },
  ];
  if (mine && !editing) {
    menuItems.push({ key: "edit", label: "Edit post", icon: "pencil", onSelect: startEdit });
  }
  if (mine) {
    menuItems.push({
      key: "pin",
      label: post.pinned ? "Unpin from profile" : "Pin to profile",
      icon: "pin",
      disabled: pin.isPending,
      onSelect: () => pin.mutate({ id: post.id, pin: !post.pinned }),
    });
  }
  if (!mine) {
    menuItems.push(
      { key: "report", label: "Report post", icon: "flag", onSelect: () => setReporting(true) },
      {
        key: "mute",
        label: `Mute @${post.author.username}`,
        icon: "mute",
        disabled: setBlock.isPending,
        onSelect: () => setBlock.mutate({ username: post.author.username, kind: "mute" }),
      },
      {
        key: "block",
        label: `Block @${post.author.username}`,
        icon: "block",
        danger: true,
        disabled: setBlock.isPending,
        onSelect: async () => {
          const ok = await confirm({
            title: `Block @${post.author.username}?`,
            body: "They won't be able to see your posts or message you, and you won't see theirs. You can unblock them later from Settings.",
            confirmLabel: "Block",
            danger: true,
          });
          if (ok) setBlock.mutate({ username: post.author.username, kind: "block" });
        },
      },
    );
  }
  if (mine || isAdmin) {
    menuItems.push({
      key: "delete",
      label: mine ? "Delete post" : "Remove post",
      icon: "trash",
      danger: true,
      disabled: del.isPending,
      // Your own post: deleted after a short Undo window. An admin removal keeps its confirm.
      onSelect: async () => {
        if (mine) return deleteWithUndo(post.id);
        const ok = await confirm({
          title: "Remove this post?",
          body: "It will be removed for everyone. This can't be undone.",
          confirmLabel: "Remove",
          danger: true,
        });
        if (ok) del.mutate(post.id);
      },
    });
  }

  // Hidden while its delete is pending, so Undo shows it again in the same place.
  if (hidden.has(post.id)) return null;

  return (
    <article ref={cardRef} className="card post ig-post" data-post-id={post.id}>
      {post.pinned && (
        <div className="pinned-label muted">
          <Icon name="pin" size={14} />
          <span>Pinned</span>
        </div>
      )}
      <header className="ig-head">
        <Link
          to={`/u/${post.author.username}`}
          className="ig-avatar"
          tabIndex={-1}
          aria-hidden="true"
        >
          <Avatar username={post.author.username} url={post.author.avatarUrl} size={40} />
        </Link>
        <div className="ig-who">
          <div className="post-meta">
            <Link to={`/u/${post.author.username}`} className="user-link">
              @{post.author.username}
            </Link>
            <PlusBadge plus={post.author.plus} />
            <Link
              to={`/posts/${post.id}`}
              className="post-time muted"
              title={formatDateTime(post.createdAt)}
            >
              <span aria-hidden="true">· </span>
              <RelativeTime value={post.createdAt} />
            </Link>
            {post.editedAt && (
              <span className="post-edited muted" title={`Edited ${formatDateTime(post.editedAt)}`}>
                · edited
              </span>
            )}
          </div>
          {(post.community || post.priceCents != null) && (
            <div className="ig-sub">
              {post.community && (
                <Link
                  to={`/c/${post.community.slug}`}
                  className="community-tag"
                  style={{ "--hue": hueFor(post.community.slug).bg } as CSSProperties}
                >
                  c/{post.community.slug}
                </Link>
              )}
              {post.priceCents != null && (
                <span className="price-badge">{formatPrice(post.priceCents)}</span>
              )}
            </div>
          )}
        </div>
        <PostMenu
          items={menuItems}
          label={`More options for the post by @${post.author.username}`}
        />
      </header>
      {editing && post.content && (
        <p className="post-body print-only">
          <RichText text={post.content} />
        </p>
      )}
      {editing ? (
        <div className="post-edit">
          {/* eslint-disable jsx-a11y-x/no-autofocus -- Editing starts only after the user selects Edit post, so focusing the editor is intentional. */}
          <textarea
            ref={editRef}
            className="input autosize"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeEdit();
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
            }}
            maxLength={max}
            aria-label="Edit your post"
            autoFocus
          />
          {/* eslint-enable jsx-a11y-x/no-autofocus */}
          {post.imageUrl && (
            <label className="image-alt-field">
              <span>Describe this image</span>
              <input
                className="input"
                value={altDraft}
                onChange={(e) => setAltDraft(e.target.value)}
                maxLength={IMAGE_ALT_LENGTH}
                placeholder="What does it show? Read aloud by screen readers."
              />
            </label>
          )}
          <div className="post-edit-bar">
            <span
              className={`muted small${draft.length >= max ? " at-limit" : ""}`}
              aria-live="polite"
            >
              {draft.length}/{max}
            </span>
            <span className="row">
              <button className="btn btn-outline" onClick={closeEdit}>
                Cancel
              </button>
              <button
                className="btn"
                onClick={save}
                disabled={update.isPending || (!draft.trim() && !post.imageUrl)}
              >
                {update.isPending ? "Saving…" : "Save"}
              </button>
            </span>
          </div>
          {update.isError && (
            <p className="error" role="alert">
              {update.error.message}
            </p>
          )}
        </div>
      ) : (
        post.content && (
          /* eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/no-noninteractive-element-interactions -- Double-tap is an optional pointer shortcut; the native Like button provides equivalent keyboard-accessible functionality. */
          <p className="post-body" onClick={onTextTap}>
            <RichText text={collapsed ? preview.text : post.content} highlight={highlight} />
            {collapsed && (
              <>
                {"… "}
                <button
                  type="button"
                  className="more-btn"
                  aria-expanded={false}
                  aria-label="Show more of this post"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(true);
                  }}
                >
                  more
                </button>
              </>
            )}
            {!fullText && preview.truncated && expanded && (
              <>
                {" "}
                <button
                  type="button"
                  className="more-btn"
                  aria-expanded
                  aria-label="Show less of this post"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(false);
                  }}
                >
                  less
                </button>
              </>
            )}
          </p>
        )
      )}
      {post.imageUrl && (
        <>
          <PostImage
            post={post}
            priority={priority}
            onOpen={onImageTap}
            openLabel={`View the picture by @${post.author.username} full screen`}
          />
          {viewing && (
            <Suspense fallback={null}>
              <ImageViewer
                src={assetUrl(post.imageUrl) ?? ""}
                alt={post.imageAlt || `Post by @${post.author.username}`}
                caption={`@${post.author.username}`}
                onClose={() => setViewing(false)}
              />
            </Suspense>
          )}
        </>
      )}
      {post.locked && post.priceCents != null && (
        <div className="paywall">
          <p>
            <Icon name="lock" size={16} /> The rest of this post is for people who unlock it.
          </p>
          <button
            className="btn"
            disabled={checkout.isPending}
            onClick={() => checkout.mutate(post.id)}
          >
            {checkout.isPending
              ? "Opening checkout…"
              : `Unlock for ${formatPrice(post.priceCents)}`}
          </button>
          {checkout.isError && (
            <p className="error" role="alert">
              {checkout.error.message}
            </p>
          )}
        </div>
      )}
      {post.premiumContent && (
        <div className="premium">
          <span className="premium-label">Unlocked content</span>
          <p className="post-body">{post.premiumContent}</p>
        </div>
      )}
      <div className="ig-bar">
        <div className="ig-bar-left">
          <button
            type="button"
            className={`ig-icon-btn${post.likedByMe ? " liked" : ""}${popped === "like" ? " pop" : ""}`}
            onClick={() => {
              if (like.isPending) return;
              if (!post.likedByMe) {
                setPopped("like");
                tap();
              }
              like.mutate(post.id);
            }}
            onAnimationEnd={() => setPopped(null)}
            aria-pressed={post.likedByMe}
            aria-label={`${post.likedByMe ? "Unlike" : "Like"}, ${post.likeCount} ${
              post.likeCount === 1 ? "like" : "likes"
            }`}
          >
            <Icon name="heart" size={25} filled={post.likedByMe} />
          </button>
          <Link
            className="ig-icon-btn"
            to={`/posts/${post.id}`}
            aria-label={`${post.commentCount} ${post.commentCount === 1 ? "comment" : "comments"}, open post`}
          >
            <Icon name="comment" size={25} />
          </Link>
          <button
            type="button"
            className="ig-icon-btn"
            onClick={() => void share()}
            aria-label="Share post"
            title="Share"
          >
            <Icon name="share" size={24} />
          </button>
        </div>
        <button
          type="button"
          className={`ig-icon-btn ig-save${post.bookmarkedByMe ? " saved" : ""}${popped === "save" ? " pop" : ""}`}
          onClick={() => {
            if (bookmark.isPending) return;
            if (!post.bookmarkedByMe) {
              setPopped("save");
              tap();
            }
            bookmark.mutate(post.id);
          }}
          onAnimationEnd={() => setPopped(null)}
          aria-pressed={post.bookmarkedByMe}
          aria-label={post.bookmarkedByMe ? "Remove from saved" : "Save post"}
          title={post.bookmarkedByMe ? "Saved" : "Save"}
        >
          <Icon name="bookmark" size={25} filled={post.bookmarkedByMe} />
        </button>
      </div>
      <p className="ig-stats">
        <strong title={`${formatExactCount(post.likeCount)} ${likeWord}`}>
          <span aria-hidden="true">
            {formatCount(post.likeCount)} {likeWord}
          </span>
          <span className="sr-only">
            {formatExactCount(post.likeCount)} {likeWord}
          </span>
        </strong>
        {post.commentCount > 0 && (
          <Link
            to={`/posts/${post.id}`}
            className="muted"
            title={`${formatExactCount(post.commentCount)} ${commentWord}`}
            aria-label={`${formatExactCount(post.commentCount)} ${commentWord}`}
          >
            {formatCount(post.commentCount)} {commentWord}
          </Link>
        )}
      </p>
      {/* A failed like shows the shared banner with Retry instead. */}
      {(del.isError || bookmark.isError) && (
        <p className="error" role="alert">
          {del.isError
            ? "Could not delete this post. Try again."
            : "Could not update your saved posts. Try again."}
        </p>
      )}
      {reporting && <ReportForm postId={post.id} onClose={() => setReporting(false)} />}
      {heart && (
        <span
          key={heartKey}
          className="double-tap-heart"
          onAnimationEnd={() => setHeart(false)}
          aria-hidden="true"
        >
          <Icon name="heart" size={80} filled />
        </span>
      )}
    </article>
  );
}

/** Memoised so that a change to one post re-renders its card and not the whole list. */
export default memo(PostCard);
