import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Composer from "./Composer";

// The real upload hook runs here; only the network and image decoding are replaced.
const h = vi.hoisted(() => ({ uploadImage: vi.fn() }));

vi.mock("../lib/upload", () => ({ uploadImage: h.uploadImage }));
vi.mock("../lib/images", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/images")>()),
  prepareImage: async (file: File) => file,
  measureImage: async () => null,
}));
vi.mock("../hooks/usePosts", () => ({
  useCreatePost: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const ui = {
  photo: () => screen.getByRole("button", { name: "Attach an image" }),
  post: () => screen.getByRole("button", { name: "Post" }),
  remove: () => screen.getByRole("button", { name: "Remove image" }),
  text: () => screen.getByLabelText("Write a post"),
  fileInput: (container: HTMLElement) =>
    container.querySelector<HTMLInputElement>('input[type="file"]')!,
};

function renderComposer() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Composer />
    </QueryClientProvider>,
  );
}

const photo = (name = "big.png") => new File(["x"], name, { type: "image/png" });

beforeEach(() => {
  h.uploadImage.mockReset();
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Composer photo removed while it uploads", () => {
  it("unblocks Post and Photo at once when the upload never finishes", async () => {
    h.uploadImage.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    const { container } = renderComposer();

    await user.upload(ui.fileInput(container), photo());
    expect(await screen.findByRole("status")).toHaveTextContent(/Preparing photo|Uploading/);
    expect(ui.photo()).toBeDisabled();

    await user.click(ui.remove());
    expect(ui.photo()).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await user.type(ui.text(), "Posting without the photo");
    expect(ui.post()).toBeEnabled();
  });

  it("ignores the abandoned upload's result and lets a new photo upload", async () => {
    const first = deferred<{ url: string }>();
    const second = deferred<{ url: string }>();
    h.uploadImage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    const { container } = renderComposer();

    await user.upload(ui.fileInput(container), photo("first.png"));
    await screen.findByRole("status");
    await user.click(ui.remove());

    await user.upload(ui.fileInput(container), photo("second.png"));
    expect(h.uploadImage).toHaveBeenCalledTimes(2);
    expect(ui.photo()).toBeDisabled();

    // Only the new upload's progress is shown.
    type Report = (percent: number) => void;
    const [, reportFirst] = h.uploadImage.mock.calls[0] as [File, Report];
    const [, reportSecond] = h.uploadImage.mock.calls[1] as [File, Report];
    act(() => reportSecond(25));
    act(() => reportFirst(80));
    expect(screen.getByRole("status")).toHaveTextContent("Uploading… 25%");

    // The abandoned upload finishing neither ends the new upload's pending state nor attaches.
    await act(async () => first.resolve({ url: "first.png" }));
    expect(ui.photo()).toBeDisabled();
    expect(screen.getByRole("status")).toBeInTheDocument();

    await act(async () => second.resolve({ url: "second.png" }));
    expect(ui.photo()).toBeEnabled();
    expect(screen.getByAltText("Attached preview")).toBeInTheDocument();
    expect(ui.post()).toBeEnabled();
  });

  it("drops the abandoned upload's result when no new photo was chosen", async () => {
    const first = deferred<{ url: string }>();
    h.uploadImage.mockReturnValueOnce(first.promise);
    const user = userEvent.setup();
    const { container } = renderComposer();

    await user.upload(ui.fileInput(container), photo());
    await screen.findByRole("status");
    await user.click(ui.remove());

    await act(async () => first.resolve({ url: "late.png" }));
    expect(screen.queryByAltText("Attached preview")).not.toBeInTheDocument();
    expect(ui.post()).toBeDisabled(); // nothing typed and no photo attached
  });
});
