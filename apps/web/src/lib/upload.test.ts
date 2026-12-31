import type { UploadTicket } from "@commune/shared";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api";
import { uploadImage } from "./upload";

vi.mock("./api", () => ({ api: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("includes the server's signed privacy transformation in a direct upload", async () => {
  const id = "a".repeat(32);
  const ticket = {
    mode: "direct",
    uploadUrl: "https://api.cloudinary.com/v1_1/democloud/image/upload",
    apiKey: "test-key",
    timestamp: "1700000000",
    publicId: `commune/${id}`,
    allowedFormats: "png,jpg,gif,webp",
    transformation: "fl_force_strip",
    signature: "test-signature",
  } satisfies UploadTicket;
  const uploaded = { url: `/uploads/${id}.jpg` };
  vi.mocked(api).mockResolvedValueOnce(ticket).mockResolvedValueOnce(uploaded);

  const send = vi.fn();
  class UploadRequest {
    upload = {};
    status = 200;
    responseText = JSON.stringify({ public_id: ticket.publicId, format: "jpg" });
    onload?: () => void;
    open() {}
    send(form: FormData) {
      send(form);
      this.onload?.();
    }
  }
  vi.stubGlobal("XMLHttpRequest", UploadRequest);

  await expect(uploadImage(new File(["test"], "test.jpg"))).resolves.toEqual(uploaded);
  expect(send).toHaveBeenCalledTimes(1);
  const form = send.mock.calls[0]![0] as FormData;
  expect(form.get("transformation")).toBe(ticket.transformation);
  expect(form.get("signature")).toBe(ticket.signature);
  expect(api).toHaveBeenLastCalledWith("/uploads/complete", {
    method: "POST",
    body: { id, format: "jpg" },
  });
});
