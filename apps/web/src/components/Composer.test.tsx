import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Composer, { afterSent } from "./Composer";

const h = vi.hoisted(() => ({
  create: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("../hooks/usePosts", () => ({
  useCreatePost: () => ({ mutate: h.create, isPending: false, isError: false }),
}));
vi.mock("../hooks/useUpload", () => ({
  useUploadImage: () => ({ mutate: h.upload, isPending: false, progress: null }),
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: null }) }));

const ui = {
  price: () => screen.getByLabelText<HTMLInputElement>(/price/i),
  teaser: () => screen.getByLabelText("Write a post"),
  premium: () => screen.getByPlaceholderText(/content people pay to unlock/i),
  post: () => screen.getByRole("button", { name: "Post" }),
};

async function fillPaidPost(user: ReturnType<typeof userEvent.setup>, price: string) {
  await user.click(screen.getByRole("checkbox", { name: /paid/i }));
  await user.clear(ui.price());
  await user.type(ui.price(), price);
  await user.type(ui.teaser(), "A teaser");
  await user.type(ui.premium(), "The full story");
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Composer paid posts", () => {
  it("submits an ordinary price such as 2.99 as cents", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await fillPaidPost(user, "2.99");

    expect(ui.price()).toHaveAttribute("step", "0.01");
    expect(screen.queryByText(/within the range/i)).not.toBeInTheDocument();
    expect(ui.post()).toBeEnabled();

    await user.click(ui.post());
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({ priceCents: 299, premiumContent: "The full story" }),
      expect.anything(),
    );
  });

  it("refuses a price below the minimum with a message", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await fillPaidPost(user, "0.5");

    expect(ui.price().validity.rangeUnderflow).toBe(true);
    expect(screen.getByText(/within the range/i)).toBeInTheDocument();
    expect(ui.post()).toBeDisabled();
  });

  it("refuses a price above the maximum with a message", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await fillPaidPost(user, "500.01");

    expect(ui.price().validity.rangeOverflow).toBe(true);
    expect(screen.getByText(/within the range/i)).toBeInTheDocument();
    expect(ui.post()).toBeDisabled();
  });
});

describe("Composer while a post is sending", () => {
  /** Resolves the post that was sent, as the server answering after the person kept typing. */
  const succeed = () => {
    const options = h.create.mock.calls[0]?.[1] as { onSuccess: () => void };
    act(() => options.onSuccess());
  };

  it("clears the sent text when the post succeeds", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.type(ui.teaser(), "First post");
    await user.click(ui.post());
    succeed();
    expect(ui.teaser()).toHaveValue("");
  });

  it("keeps text typed after pressing Post", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.type(ui.teaser(), "First post");
    await user.click(ui.post());
    await user.type(ui.teaser(), " Second post");
    succeed();
    expect(ui.teaser()).toHaveValue("Second post");
  });

  it("keeps text that was rewritten while sending", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.type(ui.teaser(), "First post");
    await user.click(ui.post());
    await user.clear(ui.teaser());
    await user.type(ui.teaser(), "Something new");
    succeed();
    expect(ui.teaser()).toHaveValue("Something new");
  });

  it("keeps paid content typed while sending", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await fillPaidPost(user, "5");
    await user.click(ui.post());
    await user.type(ui.premium(), " and more");
    succeed();
    expect(ui.premium()).toHaveValue("and more");
    expect(screen.getByRole("checkbox", { name: /paid/i })).toBeChecked();
  });

  it("resets the paid fields when nothing was typed", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await fillPaidPost(user, "5");
    await user.click(ui.post());
    succeed();
    expect(screen.getByRole("checkbox", { name: /paid/i })).not.toBeChecked();
  });
});

describe("afterSent", () => {
  it.each([
    ["hello", "hello", ""],
    ["hello world", "hello", "world"],
    ["edited", "hello", "edited"],
    ["", "hello", ""],
    ["new", "", "new"],
  ])("%j after sending %j is %j", (current, sent, expected) => {
    expect(afterSent(current, sent)).toBe(expected);
  });
});
