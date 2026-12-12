import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Composer from "./Composer";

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
