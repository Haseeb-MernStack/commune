import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProfileQrSheet from "./ProfileQrSheet";

const mockToCanvas = vi.fn().mockResolvedValue(undefined);

vi.mock("qrcode", () => ({
  toCanvas: (...args: unknown[]) => mockToCanvas(...args),
}));

function Harness({ username = "alice" }: { username?: string }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open QR
      </button>
      <ProfileQrSheet
        username={username}
        open={open}
        onClose={() => setOpen(false)}
        returnFocusTo={triggerRef}
      />
    </>
  );
}

describe("ProfileQrSheet", () => {
  beforeEach(() => {
    mockToCanvas.mockClear();
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens, renders the labelled QR image, closes on Escape, and returns focus", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();

    const opener = screen.getByRole("button", { name: "Open QR" });
    await user.click(opener);

    const dialog = await screen.findByRole("dialog", { name: "Profile QR code" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code for @alice's profile" })).toBeInTheDocument();
    expect(screen.getByText("@alice")).toBeInTheDocument();

    await waitFor(() => {
      expect(mockToCanvas).toHaveBeenCalledWith(
        expect.any(HTMLCanvasElement),
        `${window.location.origin}/u/alice?ref=qr`,
        expect.objectContaining({
          errorCorrectionLevel: "M",
          margin: 4,
          width: 240,
        }),
      );
    });

    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("downloads a 1024x1024 PNG blob and revokes the object URL", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn().mockReturnValue("blob:commune-qr");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<Harness username="sam" />);
    await user.click(screen.getByRole("button", { name: "Open QR" }));
    await user.click(await screen.findByRole("button", { name: "Download image" }));

    await waitFor(
      () => {
        expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:commune-qr");
      },
      { timeout: 2000 },
    );

    expect(mockToCanvas).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      `${window.location.origin}/u/sam?ref=qr`,
      expect.objectContaining({ width: 1024, margin: 4, errorCorrectionLevel: "M" }),
    );
  });

  it("delays revoking the object URL so the download can start", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const createObjectURL = vi.fn().mockReturnValue("blob:commune-qr");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<Harness username="sam" />);
    fireEvent.click(screen.getByRole("button", { name: "Open QR" }));
    fireEvent.click(screen.getByRole("button", { name: "Download image" }));

    for (let i = 0; i < 10 && clickSpy.mock.calls.length === 0; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:commune-qr");
    vi.useRealTimers();
  });

  it("shares the PNG file when navigator.canShare({ files }) is true", async () => {
    const user = userEvent.setup();
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    vi.stubGlobal("navigator", { share, canShare });

    render(<Harness username="alice" />);
    await user.click(screen.getByRole("button", { name: "Open QR" }));
    await user.click(await screen.findByRole("button", { name: "Share" }));

    await waitFor(() => {
      expect(canShare).toHaveBeenCalledWith({
        files: [expect.any(File)],
      });
      expect(share).toHaveBeenCalledWith({
        files: [expect.any(File)],
        title: "@alice on Commune",
        url: `${window.location.origin}/u/alice?ref=qr`,
      });
    });
  });

  it("falls back to copying the link when file sharing is unavailable", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    render(<Harness username="alice" />);
    await user.click(screen.getByRole("button", { name: "Open QR" }));
    await user.click(await screen.findByRole("button", { name: "Share" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/u/alice?ref=qr`);
    });
  });

  it("falls back to copying the link when PNG preparation fails", async () => {
    const user = userEvent.setup();
    const share = vi.fn();
    const canShare = vi.fn().mockReturnValue(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share, canShare, clipboard: { writeText } });
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(null));

    render(<Harness username="alice" />);
    await user.click(screen.getByRole("button", { name: "Open QR" }));
    await user.click(await screen.findByRole("button", { name: "Share" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/u/alice?ref=qr`);
    });
    expect(share).not.toHaveBeenCalled();
  });
});
