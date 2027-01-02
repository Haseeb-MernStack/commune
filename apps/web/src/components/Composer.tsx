import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, DragEvent, FormEvent } from "react";
import { useAutosize } from "../hooks/useAutosize";
import { useCreatePost } from "../hooks/usePosts";
import { useUploadImage } from "../hooks/useUpload";
import { assetUrl } from "../lib/api";
import { DRAFT_SAVE_DELAY, clearDraft, readDraft, writeDraft } from "../lib/draft";
import {
  canMakePreview,
  makePreview,
  measureImage,
  validateImage,
  type ImageSize,
} from "../lib/images";
import {
  FREE_POST_LENGTH,
  IMAGE_ALT_LENGTH,
  MAX_PREMIUM_LENGTH,
  MAX_PRICE_CENTS,
  MIN_PRICE_CENTS,
  PLUS_POST_LENGTH,
} from "@commune/shared";
import { useAuth } from "../store/auth";
import Avatar from "./Avatar";
import EmojiButton from "./EmojiButton";
import Icon from "./Icon";

/**
 * What a field should hold once a post has been sent. The fields stay editable while the post
 * is sending, so only the text that was sent is removed: anything typed after it is kept.
 */
export function afterSent(current: string, sent: string): string {
  if (current === sent) return "";
  if (sent && current.startsWith(sent)) return current.slice(sent.length).replace(/^\s+/, "");
  return current;
}

export default function Composer({ communitySlug }: { communitySlug?: string }) {
  const { user } = useAuth();
  const MAX = user?.plus ? PLUS_POST_LENGTH : FREE_POST_LENGTH;
  const [initialDraft] = useState(() => readDraft(user?.id));
  const [content, setContent] = useState(initialDraft);
  // Set while the box holds a draft from an earlier visit, cleared once they edit or discard it.
  const [restored, setRestored] = useState(initialDraft.trim() !== "");
  // The account this box belongs to. When another account signs in on this tab the composer keeps
  // running, so its text has to go with the account instead of being saved for the new one.
  const [draftOwner, setDraftOwner] = useState(user?.id);
  if (draftOwner !== user?.id) {
    const next = readDraft(user?.id);
    setDraftOwner(user?.id);
    setContent(next);
    setRestored(next.trim() !== "");
  }
  // Three counter states: normal, under 50 characters left, and at the limit.
  const remaining = MAX - content.length;
  const countState = remaining <= 0 ? "at-limit" : remaining < 50 ? "near" : "normal";
  const countHint =
    countState === "at-limit"
      ? "Character limit reached."
      : countState === "near"
        ? `${remaining} characters remaining.`
        : "";
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null); // local copy, shown instantly
  const [imageSize, setImageSize] = useState<ImageSize | null>(null);
  const [imageAlt, setImageAlt] = useState("");
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const attempt = useRef(0); // ignores the result of an upload the person has already cancelled
  const [paid, setPaid] = useState(false);
  const [price, setPrice] = useState("5");
  const [premium, setPremium] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  useAutosize(textRef, content);
  // The latest field values, read when a post finishes sending (its callback sees old state).
  const latest = useRef({ content, imageUrl, imageAlt, preview, premium });
  latest.current = { content, imageUrl, imageAlt, preview, premium };
  const create = useCreatePost((sent) => {
    // The mutation runs this even when the composer has already gone, so a sent post cannot come
    // back on the next visit. Anything typed after it was sent stays a draft.
    writeDraft(user?.id, afterSent(latest.current.content, sent.content));
  });
  const upload = useUploadImage("post");

  // Free the temporary preview when it is replaced or the composer goes away.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  // Keep the draft current while they write, and drop the key once the box is empty.
  useEffect(() => {
    const timer = setTimeout(() => writeDraft(user?.id, content), DRAFT_SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [content, user?.id]);

  const discardDraft = () => {
    setContent("");
    setRestored(false);
    clearDraft(user?.id);
  };

  /** Used by the file picker, paste and drag-and-drop. */
  const handleFile = (file: File) => {
    const problem = validateImage(file);
    if (problem) {
      setImageError(problem);
      return;
    }
    setImageError(null);
    setImageUrl(null);
    setLastFile(file);
    setImageSize(null);
    const mine = ++attempt.current;
    // Show the original file, and read its size from it (this decodes the whole photo).
    const showOriginal = () => {
      const localUrl = URL.createObjectURL(file);
      setPreview(localUrl);
      // Sent with the post so feeds can reserve the image's space; the post works without it.
      void measureImage(localUrl).then((size) => {
        if (mine === attempt.current) setImageSize(size);
      });
    };
    if (canMakePreview(file)) {
      // A small picture keeps far less memory than the decoded camera photo.
      void makePreview(file).then((result) => {
        if (mine !== attempt.current) {
          if (result) URL.revokeObjectURL(result.url);
          return;
        }
        if (result) {
          setPreview(result.url);
          setImageSize(result.size);
        } else {
          showOriginal();
        }
      });
    } else {
      showOriginal();
    }
    upload.mutate(file, {
      onSuccess: ({ url }) => {
        if (mine !== attempt.current) return;
        setImageUrl(url);
        setLastFile(null);
      },
      onError: (err) => {
        if (mine === attempt.current) setImageError(err.message);
      },
    });
  };

  const pickImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow choosing the same file again later
    if (file) handleFile(file);
  };

  const imageFrom = (files: FileList | null | undefined) =>
    Array.from(files ?? []).find(
      (f) => f.type.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(f.name),
    );

  const onPaste = (e: ClipboardEvent) => {
    const file = imageFrom(e.clipboardData.files);
    if (file) {
      e.preventDefault();
      handleFile(file);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = imageFrom(e.dataTransfer.files);
    if (file) handleFile(file);
  };

  const removeImage = () => {
    attempt.current++;
    // Drop the upload in flight too, or its pending state keeps Post and Photo disabled.
    upload.reset();
    setImageUrl(null);
    setImageSize(null);
    setImageAlt("");
    setPreview(null);
    setLastFile(null);
    setImageError(null);
  };

  const priceCents = Math.round(Number(price) * 100);
  const priceOk = priceCents >= MIN_PRICE_CENTS && priceCents <= MAX_PRICE_CENTS;
  const paidOk = !paid || (priceOk && premium.trim().length > 0);
  const canPost = (content.trim().length > 0 || imageUrl !== null) && !upload.isPending && paidOk;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canPost) return;
    const sent = { content, imageUrl, imageAlt, preview, paid, premium };
    create.mutate(
      {
        content,
        imageUrl,
        ...(imageUrl && imageAlt.trim() ? { imageAlt: imageAlt.trim() } : {}),
        ...(imageUrl && imageSize
          ? {
              imageWidth: imageSize.width,
              imageHeight: imageSize.height,
              ...(imageSize.color ? { imageColor: imageSize.color } : {}),
            }
          : {}),
        ...(communitySlug ? { community: communitySlug } : {}),
        ...(paid ? { priceCents, premiumContent: premium } : {}),
      },
      {
        onSuccess: () => {
          const now = latest.current;
          setContent(afterSent(now.content, sent.content));
          setRestored(false);
          setImageAlt(afterSent(now.imageAlt, sent.imageAlt));
          const premiumLeft = afterSent(now.premium, sent.premium);
          setPremium(premiumLeft);
          if (sent.paid && premiumLeft === "") setPaid(false);
          // Keep an image that was attached or replaced while the post was sending.
          if (now.imageUrl === sent.imageUrl && now.preview === sent.preview) {
            setImageUrl(null);
            setImageSize(null);
            setPreview(null);
          }
        },
      },
    );
  };

  return (
    <form
      className={`card composer${dragging ? " dragging" : ""}`}
      onSubmit={submit}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="composer-row">
        {user && <Avatar username={user.username} url={user.avatarUrl} size={42} />}
        <textarea
          ref={textRef}
          className="autosize"
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            setRestored(false);
          }}
          placeholder={
            communitySlug ? `Post in c/${communitySlug}` : "What's happening in your community?"
          }
          maxLength={MAX}
          rows={2}
          aria-label="Write a post"
          onPaste={onPaste}
        />
      </div>
      {restored && (
        <p className="muted small composer-draft" role="status">
          Draft restored.{" "}
          <button type="button" className="link-btn" onClick={discardDraft}>
            Discard
          </button>
        </p>
      )}
      {paid && (
        <div className="paid-fields">
          <label>
            Price (USD, {MIN_PRICE_CENTS / 100} to {MAX_PRICE_CENTS / 100})
            <input
              type="number"
              min={MIN_PRICE_CENTS / 100}
              max={MAX_PRICE_CENTS / 100}
              step="0.01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <textarea
            value={premium}
            onChange={(e) => setPremium(e.target.value)}
            placeholder="The content people pay to unlock. The text above stays free as a teaser."
            maxLength={MAX_PREMIUM_LENGTH}
            rows={4}
            autoComplete="off"
          />
          {!priceOk && <p className="error">Enter a price within the range.</p>}
        </div>
      )}
      {(preview || imageUrl) && (
        <div className="image-preview">
          <img src={preview ?? assetUrl(imageUrl)} alt="Attached preview" />
          {upload.isPending && (
            <div
              className="upload-progress"
              role="progressbar"
              aria-label="Uploading image"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={upload.progress ?? 0}
            >
              <span style={{ width: `${Math.max(6, upload.progress ?? 0)}%` }} />
            </div>
          )}
          <button
            type="button"
            className="image-remove"
            aria-label="Remove image"
            onClick={removeImage}
          >
            ×
          </button>
        </div>
      )}
      {(preview || imageUrl) && (
        <label className="image-alt-field">
          <span>Describe this image</span>
          <input
            className="input"
            value={imageAlt}
            onChange={(e) => setImageAlt(e.target.value)}
            maxLength={IMAGE_ALT_LENGTH}
            placeholder="What does it show? Read aloud by screen readers."
          />
        </label>
      )}
      {upload.isPending && (
        <p className="muted small" role="status">
          {upload.progress ? `Uploading… ${upload.progress}%` : "Preparing photo…"}
        </p>
      )}
      {imageError && (
        <p className="error" role="alert">
          {imageError}{" "}
          {lastFile && !upload.isPending && (
            <button type="button" className="link-btn" onClick={() => handleFile(lastFile)}>
              Try again
            </button>
          )}
        </p>
      )}
      <div className="composer-footer">
        <span className="row">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            onChange={pickImage}
          />
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => fileRef.current?.click()}
            disabled={upload.isPending}
            aria-label="Attach an image"
          >
            <Icon name="image" size={20} /> Photo
          </button>
          <EmojiButton
            textareaRef={textRef}
            value={content}
            max={MAX}
            onChange={(next) => {
              setContent(next);
              setRestored(false);
            }}
          />
          <label className="row paid-toggle">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            Paid
          </label>
          <span className={`composer-count composer-count--${countState}`}>
            {content.length}/{MAX}
            <span className="sr-only" aria-live="polite">
              {countHint}
            </span>
          </span>
        </span>
        <button className="btn" disabled={create.isPending || !canPost}>
          {create.isPending ? "Posting…" : "Post"}
        </button>
      </div>
      {create.isError && <p className="error">{create.error.message}</p>}
    </form>
  );
}
