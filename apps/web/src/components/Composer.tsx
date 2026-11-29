import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, DragEvent, FormEvent } from "react";
import { useCreatePost } from "../hooks/usePosts";
import { useUploadImage } from "../hooks/useUpload";
import { assetUrl } from "../lib/api";
import { measureImage, validateImage, type ImageSize } from "../lib/images";
import {
  FREE_POST_LENGTH,
  MAX_PREMIUM_LENGTH,
  MAX_PRICE_CENTS,
  MIN_PRICE_CENTS,
  PLUS_POST_LENGTH,
} from "@commune/shared";
import { useAuth } from "../store/auth";
import Avatar from "./Avatar";
import EmojiPicker from "./EmojiPicker";
import Icon from "./Icon";

export default function Composer({ communitySlug }: { communitySlug?: string }) {
  const { user } = useAuth();
  const MAX = user?.plus ? PLUS_POST_LENGTH : FREE_POST_LENGTH;
  const [content, setContent] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null); // local copy, shown instantly
  const [imageSize, setImageSize] = useState<ImageSize | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const attempt = useRef(0); // ignores the result of an upload the person has already cancelled
  const [paid, setPaid] = useState(false);
  const [price, setPrice] = useState("5");
  const [premium, setPremium] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const pickerWrapRef = useRef<HTMLSpanElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const create = useCreatePost();
  const upload = useUploadImage("post");

  // Free the temporary preview when it is replaced or the composer goes away.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  // Close the emoji picker on Escape or a click outside it.
  useEffect(() => {
    if (!emojiOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEmojiOpen(false);
        emojiButtonRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (pickerWrapRef.current && !pickerWrapRef.current.contains(e.target as Node)) setEmojiOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [emojiOpen]);

  const insertEmoji = (emoji: string) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? content.length;
    const end = textarea?.selectionEnd ?? content.length;
    const next = `${content.slice(0, start)}${emoji}${content.slice(end)}`.slice(0, MAX);
    setContent(next);
    const cursor = start + emoji.length;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(cursor, cursor);
    });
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
    const localUrl = URL.createObjectURL(file);
    setPreview(localUrl);
    const mine = ++attempt.current;
    // Sent with the post so feeds can reserve the image's space; the post works without it.
    void measureImage(localUrl).then((size) => {
      if (mine === attempt.current) setImageSize(size);
    });
    upload.mutate(file, {
      onSuccess: ({ url }) => {
        if (mine !== attempt.current) return;
        setImageUrl(url);
        setImageSize((size) => size ?? null); // keep the measured size, or stay unknown
      },
      onError: () => {
        if (mine !== attempt.current) return;
        setImageError("The picture could not be uploaded.");
      },
    });
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const file = e.clipboardData?.files?.[0];
    if (file) handleFile(file);
  };

  const onDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = content.trim();
    if (!text && !imageUrl) return;
    const post: {
      text: string;
      communitySlug?: string;
      imageUrl?: string;
      imageWidth?: number;
      imageHeight?: number;
      priceCents?: number;
      premiumText?: string;
    } = {
      text,
      communitySlug,
    };
    if (imageUrl) {
      post.imageUrl = imageUrl;
      if (imageSize) {
        post.imageWidth = imageSize.width;
        post.imageHeight = imageSize.height;
      }
    }
    if (paid) {
      post.priceCents = Math.round(Number(price) * 100);
      const premiumText = premium.trim();
      if (premiumText) post.premiumText = premiumText;
    }
    create.mutate(post, {
      onSuccess: () => {
        setContent("");
        setImageUrl(null);
        setPreview(null);
        setLastFile(null);
        setImageSize(null);
        setImageError(null);
        setPaid(false);
        setPrice("5");
        setPremium("");
      },
    });
  };

  const disabled = create.isPending || (!content.trim() && !imageUrl);

  return (
    <form
      className="card composer"
      onSubmit={onSubmit}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="composer-main">
        <Avatar src={user?.avatarUrl} alt={user?.username} size={40} hue={user?.hue} />
        <div className="composer-fields">
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setContent(e.target.value.slice(0, MAX))}
            onPaste={onPaste}
            placeholder={user?.plus ? `What's happening, ${user.username}?` : "What's happening?"}
            aria-label="Write a post"
            rows={3}
            maxLength={MAX}
          />
          {imageError && <p className="error">{imageError}</p>}
          {preview && (
            <div className="composer-preview">
              <img src={preview} alt="Preview of the attached picture" />
              <button
                type="button"
                className="icon-button"
                aria-label="Remove picture"
                onClick={() => {
                  setPreview(null);
                  setImageUrl(null);
                  setLastFile(null);
                  setImageSize(null);
                  setImageError(null);
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          {dragging && <p className="hint">Drop the picture here</p>}
          <div className="composer-footer">
            <div className="composer-tools">
              <span className="muted">
                {content.length}/{MAX}
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = "";
                }}
              />
              <span ref={pickerWrapRef} style={{ position: "relative", display: "inline-flex" }}>
                <button
                  type="button"
                  ref={emojiButtonRef}
                  className="icon-button"
                  aria-label="Add emoji"
                  aria-expanded={emojiOpen}
                  aria-haspopup="dialog"
                  onClick={() => setEmojiOpen((v) => !v)}
                >
                  <Icon name="smile" size={18} />
                </button>
                {emojiOpen && <EmojiPicker onSelect={insertEmoji} />}
              </span>
              <button type="button" className="icon-button" aria-label="Add a picture" onClick={() => fileRef.current?.click()}>
                <Icon name="image" size={18} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Add paid content"
                aria-pressed={paid}
                onClick={() => setPaid((v) => !v)}
              >
                <Icon name="coin" size={18} />
              </button>
            </div>
            <button className="btn" type="submit" disabled={disabled}>
              {create.isPending ? "Posting…" : "Post"}
            </button>
          </div>
          {paid && (
            <div className="composer-paid">
              <label className="composer-paid-field">
                Price (USD)
                <input
                  type="number"
                  min={MIN_PRICE_CENTS / 100}
                  max={MAX_PRICE_CENTS / 100}
                  step="0.5"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
              <textarea
                value={premium}
                onChange={(e) => setPremium(e.target.value.slice(0, MAX_PREMIUM_LENGTH))}
                placeholder="Premium text (only people who pay can read this)"
                aria-label="Premium text"
                rows={2}
                maxLength={MAX_PREMIUM_LENGTH}
              />
            </div>
          )}
        </div>
      </div>
    </form>
  );
}
