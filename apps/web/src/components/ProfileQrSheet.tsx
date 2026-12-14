import { useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";
import { copyLink, profileQrUrl } from "../lib/share";

interface ProfileQrSheetProps {
  username: string;
  open: boolean;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}

const PREVIEW_SIZE = 240;
const EXPORT_SIZE = 1024;
const QR_OPTIONS = {
  errorCorrectionLevel: "M" as const,
  margin: 4,
  color: {
    dark: "#000000",
    light: "#ffffff",
  },
};

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create PNG image"));
    }, "image/png");
  });
}

async function renderQrPngBlob(url: string): Promise<Blob> {
  const QRCode = await import("qrcode");
  const canvas = document.createElement("canvas");
  await QRCode.toCanvas(canvas, url, { ...QR_OPTIONS, width: EXPORT_SIZE });
  return canvasToPngBlob(canvas);
}

/**
 * Modal sheet displaying a scannable QR code for a user's profile link.
 * Lazily loads `qrcode` on open so the main bundle is unaffected.
 */
export default function ProfileQrSheet({
  username,
  open,
  onClose,
  returnFocusTo,
}: ProfileQrSheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"download" | "share" | null>(null);

  const qrUrl = profileQrUrl(username);
  const profilePath = `/u/${encodeURIComponent(username)}`;

  const closeSheet = () => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") dialog.close();
    else dialog?.removeAttribute("open");
    onClose();
    const target = returnFocusTo?.current ?? previousFocusRef.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    closeBtnRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    let active = true;
    setRendering(true);
    setError(null);

    void import("qrcode")
      .then((QRCode) => {
        if (!active || !canvasRef.current) return;
        return QRCode.toCanvas(canvasRef.current, qrUrl, {
          ...QR_OPTIONS,
          width: PREVIEW_SIZE,
        });
      })
      .catch(() => {
        if (active) setError("Could not generate QR code.");
      })
      .finally(() => {
        if (active) setRendering(false);
      });

    return () => {
      active = false;
    };
  }, [open, qrUrl]);

  if (!open) return null;

  const handleDownload = async () => {
    setBusyAction("download");
    try {
      const blob = await renderQrPngBlob(qrUrl);
      const objectUrl = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = `commune-${username}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        // Some browsers start the download after the click handler returns,
        // so release the URL after a short delay (same as AccountData).
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    } catch {
      setError("Could not download QR code.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = () => {
    void copyLink({
      url: qrUrl,
      to: profilePath,
      copiedBody: "Share this profile link with anyone.",
    });
  };

  const handleShare = async () => {
    setBusyAction("share");
    try {
      if (typeof navigator.share === "function" && typeof navigator.canShare === "function") {
        try {
          const blob = await renderQrPngBlob(qrUrl);
          const file = new File([blob], `commune-${username}.png`, { type: "image/png" });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: `@${username} on Commune`,
              url: qrUrl,
            });
            return;
          }
        } catch (err) {
          if (
            typeof err === "object" &&
            err !== null &&
            "name" in err &&
            (err as { name: unknown }).name === "AbortError"
          ) {
            return;
          }
        }
      }
      await copyLink({
        url: qrUrl,
        to: profilePath,
        copiedBody: "Share this profile link with anyone.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  return createPortal(
    // eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/no-noninteractive-element-interactions -- Backdrop click is a pointer shortcut; keyboard users close via Escape or the Close button.
    <dialog
      ref={dialogRef}
      className="qr-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeSheet();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSheet();
      }}
    >
      <div className="qr-dialog-content">
        <div className="qr-dialog-head">
          <h2 id={titleId}>Profile QR code</h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost qr-close"
            onClick={closeSheet}
            aria-label="Close"
          >
            <Icon name="close" size={20} />
          </button>
        </div>

        <div className="qr-tile">
          <canvas
            ref={canvasRef}
            className="qr-canvas"
            width={PREVIEW_SIZE}
            height={PREVIEW_SIZE}
            role="img"
            aria-label={`QR code for @${username}'s profile`}
          />
          <p className="qr-handle">@{username}</p>
        </div>

        {rendering && (
          <p className="qr-status" aria-live="polite">
            Generating QR code…
          </p>
        )}
        {error && (
          <p className="error qr-status" role="alert">
            {error}
          </p>
        )}

        <div className="qr-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void handleDownload()}
            disabled={busyAction !== null}
          >
            <Icon name="download" size={18} />
            {busyAction === "download" ? "Preparing…" : "Download image"}
          </button>
          <button type="button" className="btn btn-outline" onClick={handleCopy}>
            <Icon name="link" size={18} />
            Copy link
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void handleShare()}
            disabled={busyAction !== null}
          >
            <Icon name="share" size={18} />
            {busyAction === "share" ? "Sharing…" : "Share"}
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
