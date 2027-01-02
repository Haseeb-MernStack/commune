import RichText from "../components/RichText";
import { useRef, useState } from "react";
import { PostListSkeleton } from "../components/Skeleton";
import type { FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import Avatar from "../components/Avatar";
import BackLink from "../components/BackLink";
import LoadMoreError from "../components/LoadMoreError";
import PostCard from "../components/PostCard";
import RelativeTime from "../components/RelativeTime";
import PlusBadge from "../components/PlusBadge";
import { useAutosize } from "../hooks/useAutosize";
import { useTrackView } from "../hooks/useBilling";
import {
  isPendingComment,
  useAddComment,
  useComments,
  useDeleteComment,
  usePost,
  useEditComment,
} from "../hooks/usePosts";
import { usePageTitle } from "../lib/pageTitle";
import { useAuth } from "../store/auth";
import { formatDateTime } from "../lib/format";

export default function PostPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  // Coming back from checkout: the unlock arrives by webhook, so keep checking for a moment.
  const justPaid = params.get("unlocked") === "1";
  const post = usePost(id, justPaid);
  useTrackView(id);
  // Only the author's name: the text of a post, paid or not, never goes in the tab.
  usePageTitle(post.data ? `Post by @${post.data.author.username}` : null);
  const comments = useComments(id);
  const { user } = useAuth();
  const add = useAddComment(
    id,
    user
      ? { id: user.id, username: user.username, avatarUrl: user.avatarUrl, plus: user.plus }
      : null,
  );
  const remove = useDeleteComment(id);
  const edit = useEditComment(id);
  const commentItems = comments.data?.pages.flatMap((page) => page.items) ?? [];
  const [content, setContent] = useState("");
  const commentRef = useRef<HTMLTextAreaElement>(null);
  useAutosize(commentRef, content);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    const sent = content;
    // The comment shows in the list at once, so the box is cleared straight away.
    setContent("");
    add.mutate(sent, {
      // Give the text back unless something new was typed meanwhile.
      onError: () => setContent((now) => (now ? now : sent)),
    });
  };
  const deleteComment = (commentId: string) => {
    setConfirmingId(null);
    remove.mutate(commentId);
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const editRef = useRef<HTMLTextAreaElement>(null);
  useAutosize(editRef, editingId ? editContent : "", [editingId]);
  const editContentRef = useRef(editContent);
  editContentRef.current = editContent;
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set());
  const savingIdsRef = useRef<Set<string>>(new Set());
  const saveComment = (commentId: string, originalContent: string) => {
    const next = editContent.trim();
    if (!next || edit.isPending || savingIdsRef.current.has(commentId)) return;
    if (next === originalContent) {
      setEditingId(null);
      setEditContent("");
      return;
    }

    savingIdsRef.current.add(commentId);
    setSavingIds((prev) => new Set(prev).add(commentId));
    edit.mutate(
      { id: commentId, content: next },
      {
        onSuccess: () => {
          setEditingId((cur) => {
            if (cur === commentId && editContentRef.current.trim() === next) {
              setEditContent("");
              return null;
            }
            return cur;
          });
        },
        onSettled: () => {
          savingIdsRef.current.delete(commentId);
          setSavingIds((prev) => {
            if (!prev.has(commentId)) return prev;
            const copy = new Set(prev);
            copy.delete(commentId);
            return copy;
          });
        },
      },
    );
  };
  const closeEdit = () => {
    edit.reset();
    setEditingId(null);
    setEditContent("");
  };
  return (
    <>
      <BackLink />
      {post.isLoading && <PostListSkeleton count={1} />}
      {post.isError && <p className="error center">Post not found.</p>}
      {justPaid && post.data?.locked && (
        <p className="notice">Payment received. Unlocking your post, this takes a few seconds…</p>
      )}
      {post.data && <PostCard post={post.data} fullText />}
      <form className="card composer" onSubmit={submit}>
        <textarea
          ref={commentRef}
          className="autosize"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Write a comment"
          maxLength={300}
          rows={2}
        />
        <div className="composer-footer">
          <span className="muted">{content.length}/300</span>
          <button className="btn" disabled={add.isPending || !content.trim()}>
            Comment
          </button>
        </div>
        {add.isError && <p className="error">{add.error.message}</p>}
      </form>
      {remove.isError && (
        <p className="error" role="alert">
          {remove.error.message}
        </p>
      )}
      {commentItems.map((c) => {
        const canDelete =
          !isPendingComment(c) &&
          (user?.id === c.author.id || user?.id === post.data?.author.id || user?.role === "admin");
        const canEdit = !isPendingComment(c) && user?.id === c.author.id;
        return (
          <div
            key={c.id}
            className={`card comment post-head${isPendingComment(c) ? " comment-pending" : ""}`}
            aria-busy={isPendingComment(c) || undefined}
          >
            <Avatar username={c.author.username} url={c.author.avatarUrl} size={32} />
            <div className="post-main">
              <div className="post-meta">
                <Link to={`/u/${c.author.username}`} className="user-link">
                  @{c.author.username}
                </Link>
                <PlusBadge plus={c.author.plus} />
                <span className="muted">
                  · {isPendingComment(c) ? "Sending…" : <RelativeTime value={c.createdAt} />}
                </span>
                {!isPendingComment(c) && c.editedAt && (
                  <span
                    className="post-edited muted"
                    title={`Edited ${formatDateTime(c.editedAt)}`}
                  >
                    · edited
                  </span>
                )}

                {canEdit && editingId !== c.id && (
                  <button
                    type="button"
                    className="more-btn"
                    onClick={() => {
                      edit.reset();
                      setEditingId(c.id);
                      setEditContent(c.content);
                    }}
                    title="Edit your comment"
                    aria-label="Edit your comment"
                  >
                    ✎ Edit
                  </button>
                )}

                {canDelete && confirmingId !== c.id && (
                  <button type="button" className="more-btn" onClick={() => setConfirmingId(c.id)}>
                    Delete
                  </button>
                )}
              </div>
              {canEdit && editingId === c.id && (
                <p className="post-body print-only">
                  <RichText text={c.content} />
                </p>
              )}
              {canEdit && editingId === c.id ? (
                <div className="post-edit">
                  {/* eslint-disable jsx-a11y-x/no-autofocus -- Editing starts only after the user selects Edit, so focusing the editor is intentional. */}
                  <textarea
                    ref={editRef}
                    className="input autosize"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") closeEdit();
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        saveComment(c.id, c.content);
                      }
                    }}
                    maxLength={300}
                    aria-label="Edit your comment"
                    disabled={edit.isPending || savingIds.has(c.id)}
                    autoFocus
                  />
                  {/* eslint-enable jsx-a11y-x/no-autofocus */}
                  <div className="post-edit-bar">
                    <span
                      className={`muted small${editContent.length >= 300 ? " at-limit" : ""}`}
                      aria-live="polite"
                    >
                      {editContent.length}/300
                    </span>
                    <span className="row">
                      <button type="button" className="btn btn-outline" onClick={closeEdit}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={!editContent.trim() || edit.isPending || savingIds.has(c.id)}
                        onClick={() => saveComment(c.id, c.content)}
                      >
                        {edit.isPending || savingIds.has(c.id) ? "Saving…" : "Save"}
                      </button>
                    </span>
                  </div>
                  {edit.isError && (
                    <p className="error" role="alert">
                      {edit.error.message}
                    </p>
                  )}
                </div>
              ) : (
                <p className="post-body">
                  <RichText text={c.content} />
                </p>
              )}
              {canDelete && confirmingId === c.id && (
                <div className="post-edit-bar">
                  <span className="muted small">Delete this comment?</span>
                  <span className="row">
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setConfirmingId(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={remove.isPending}
                      onClick={() => deleteComment(c.id)}
                    >
                      {remove.isPending ? "Deleting…" : "Confirm delete"}
                    </button>
                  </span>
                </div>
              )}
            </div>
          </div>
        );
      })}
      {comments.isFetchNextPageError && !comments.isFetchingNextPage && (
        <LoadMoreError what="comments" onRetry={() => void comments.fetchNextPage()} />
      )}
      {comments.hasNextPage && (comments.isFetchingNextPage || !comments.isFetchNextPageError) && (
        <button
          className="btn btn-outline load-more"
          onClick={() => void comments.fetchNextPage()}
          disabled={comments.isFetchingNextPage}
        >
          {comments.isFetchingNextPage ? "Loading…" : "Show more comments"}
        </button>
      )}
    </>
  );
}
