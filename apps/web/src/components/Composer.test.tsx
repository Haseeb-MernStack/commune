import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Composer from "./Composer";

const createMutate = vi.fn();
const uploadMutate = vi.fn();
let uploadPending = false;
let uploadProgress: number | null = null;

vi.mock("../store/auth", () => ({
  useAuth: () => ({
    user: { id: "u-1", username: "alice", avatarUrl: null, plus: false },
  }),
}));

vi.mock("../hooks/usePosts", () => ({
  useCreatePost: () => ({
    mutate: createMutate,
    isPending: false,
    isError: false,
    error: null,
  }),
}));

vi.mock("../hooks/useUpload", () => ({
  useUploadImage: () => ({
    mutate: uploadMutate,
    isPending: uploadPending,
    progress: uploadProgress,
  }),
}));

vi.mock("../lib/images", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/images")>();
  return {
    ...actual,
    measureImage: vi.fn(() => Promise.resolve({ width: 800, height: 600 })),
  };
});

function makePhoto(name = "photo.png") {
  return new File(["pixels"], name, { type: "image/png" });
}

function getFileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("Expected file input in Composer");
  }
  return input;
}

describe("Composer", () => {
  beforeEach(() => {
    createMutate.mockReset();
    uploadMutate.mockReset();
    uploadPending = false;
    uploadProgress = null;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:preview-1"),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("allows text-only posts when no image is attached", async () => {
    const user = userEvent.setup();
    render(<Composer />);

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).toBeDisabled();

    await user.type(screen.getByLabelText("Write a post"), "Hello world");
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Hello world", imageUrl: null }),
      expect.any(Object),
    );
  });

  it("disables Post while an image upload has failed even when text is present", async () => {
    const user = userEvent.setup();
    uploadMutate.mockImplementation((_file, opts) => {
      opts?.onError?.(new Error("Upload failed"));
    });

    const { container } = render(<Composer />);
    await user.type(screen.getByLabelText("Write a post"), "Look at this photo");
    await user.upload(getFileInput(container), makePhoto());

    expect(screen.getByAltText("Attached preview")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Upload failed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).toBeDisabled();
    expect(createMutate).not.toHaveBeenCalled();
  });

  it("re-enables Post and submits the photo once a retry succeeds", async () => {
    const user = userEvent.setup();
    uploadMutate
      .mockImplementationOnce((_file, opts) => {
        opts?.onError?.(new Error("Network timeout"));
      })
      .mockImplementationOnce((_file, opts) => {
        opts?.onSuccess?.({ url: "/uploads/photo.webp" });
      });

    const { container } = render(<Composer />);
    await user.type(screen.getByLabelText("Write a post"), "Look at this photo");
    await user.upload(getFileInput(container), makePhoto());

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "Look at this photo",
        imageUrl: "/uploads/photo.webp",
      }),
      expect.any(Object),
    );
  });

  it("allows posting text once a failed photo is removed", async () => {
    const user = userEvent.setup();
    uploadMutate.mockImplementation((_file, opts) => {
      opts?.onError?.(new Error("Upload failed"));
    });

    const { container } = render(<Composer />);
    await user.type(screen.getByLabelText("Write a post"), "Text fallback");
    await user.upload(getFileInput(container), makePhoto());

    const postBtn = screen.getByRole("button", { name: "Post" });
    expect(postBtn).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(screen.queryByAltText("Attached preview")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(postBtn).toBeEnabled();

    await user.click(postBtn);
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Text fallback", imageUrl: null }),
      expect.any(Object),
    );
  });

  it("keeps Post disabled while an image is uploading", async () => {
    const user = userEvent.setup();
    uploadMutate.mockImplementation(() => {
      uploadPending = true;
      uploadProgress = 40;
    });

    const { container } = render(<Composer />);
    await user.type(screen.getByLabelText("Write a post"), "Uploading soon");
    await user.upload(getFileInput(container), makePhoto());

    expect(screen.getByRole("progressbar", { name: "Uploading image" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
    expect(createMutate).not.toHaveBeenCalled();
  });
});
