import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyLink, profileQrUrl, shareContent, shareUrl } from "./share";
import * as toast from "./toast";

describe("share helpers", () => {
  let showToastSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    showToastSpy = vi.spyOn(toast, "showToast");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses navigator.share when available and omits undefined text", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });

    await shareContent({
      title: "@alice on Commune",
      url: "https://commune.example/u/alice",
      to: "/u/alice",
    });

    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({
      title: "@alice on Commune",
      url: "https://commune.example/u/alice",
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(showToastSpy).not.toHaveBeenCalled();
  });

  it("passes text to navigator.share when provided and exports shareUrl alias", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });

    expect(shareUrl).toBe(shareContent);

    await shareUrl({
      title: "@alice on Commune",
      text: "Hello world",
      to: "/posts/p1",
    });

    expect(share).toHaveBeenCalledWith({
      title: "@alice on Commune",
      text: "Hello world",
      url: `${window.location.origin}/posts/p1`,
    });
  });

  it("ignores AbortError silently when the user closes the share sheet", async () => {
    const abortError = new DOMException("Share canceled", "AbortError");
    const share = vi.fn().mockRejectedValue(abortError);
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });

    await shareContent({
      title: "@alice on Commune",
      url: "https://commune.example/u/alice",
      to: "/u/alice",
    });

    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(showToastSpy).not.toHaveBeenCalled();
  });

  it("falls back to copying to clipboard when navigator.share rejects with a non-AbortError", async () => {
    const share = vi.fn().mockRejectedValue(new Error("Share failed"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });

    await shareContent({
      title: "@alice on Commune",
      url: "https://commune.example/u/alice",
      to: "/u/alice",
      copiedBody: "Share this profile with anyone.",
    });

    expect(writeText).toHaveBeenCalledWith("https://commune.example/u/alice");
    expect(showToastSpy).toHaveBeenCalledWith({
      title: "Link copied",
      body: "Share this profile with anyone.",
      to: "/u/alice",
    });
  });

  it("copies the link and shows toast feedback when navigator.share is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await shareContent({
      title: "@bob on Commune",
      to: "/u/bob",
    });

    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/u/bob`);
    expect(showToastSpy).toHaveBeenCalledWith({
      title: "Link copied",
      body: "Share this link with anyone.",
      to: "/u/bob",
    });
  });

  it("shows the exact link in the error toast when the clipboard is unavailable", async () => {
    vi.stubGlobal("navigator", {});

    const copied = await copyLink({ to: "/posts/abc" });

    expect(copied).toBe(false);
    expect(showToastSpy).toHaveBeenCalledWith({
      title: "Could not copy the link",
      body: `Copy this link instead: ${window.location.origin}/posts/abc`,
      to: "/posts/abc",
    });
  });

  it("shows the exact link in the error toast when writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const copied = await copyLink({ to: "/u/bob", url: "https://commune.example/u/bob?ref=qr" });

    expect(copied).toBe(false);
    expect(showToastSpy).toHaveBeenCalledWith({
      title: "Could not copy the link",
      body: "Copy this link instead: https://commune.example/u/bob?ref=qr",
      to: "/u/bob",
    });
  });

  it("builds a canonical profile QR URL with ref=qr and encodes special characters", () => {
    expect(profileQrUrl("alice", "https://commune.example")).toBe(
      "https://commune.example/u/alice?ref=qr",
    );
    expect(profileQrUrl("alice/bob?x=1", "https://commune.example/")).toBe(
      "https://commune.example/u/alice%2Fbob%3Fx%3D1?ref=qr",
    );
  });
});
