import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Composer from "./Composer";

const h = vi.hoisted(() => ({ mutate: vi.fn() }));

// The composer reaches the API only through these hooks, so that is what we replace.
vi.mock("../store/auth", () => ({
  useAuth: () => ({ user: { username: "ada", avatarUrl: null, plus: false } }),
}));
vi.mock("../hooks/usePosts", () => ({
  useCreatePost: () => ({ mutate: h.mutate, isPending: false, isError: false, error: null }),
}));
vi.mock("../hooks/useUpload", () => ({
  useUploadImage: () => ({ mutate: vi.fn(), isPending: false, progress: null }),
}));

describe("Composer paid post price", () => {
  beforeEach(() => h.mutate.mockReset());

  it("accepts a price with cents such as 2.99", async () => {
    const user = userEvent.setup();
    await fillPaidPost(user, "2.99");

    expect(priceInput()).toBeValid();
    await user.click(screen.getByRole("button", { name: "Post" }));

    expect(h.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ priceCents: 299, premiumContent: "The secret" }),
      expect.anything(),
    );
  });

  it("still refuses a price below the minimum with a message", async () => {
    const user = userEvent.setup();
    await fillPaidPost(user, "0.99");

    expect(screen.getByText("Enter a price within the range.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
  });

  it("still refuses a price above the maximum with a message", async () => {
    const user = userEvent.setup();
    await fillPaidPost(user, "500.01");

    expect(screen.getByText("Enter a price within the range.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
  });
});

const priceInput = () => screen.getByLabelText(/^price/i);

async function fillPaidPost(user: ReturnType<typeof userEvent.setup>, price: string) {
  render(<Composer />);
  await user.type(screen.getByLabelText("Write a post"), "A teaser");
  await user.click(screen.getByLabelText("Paid"));
  await user.clear(priceInput());
  await user.type(priceInput(), price);
  await user.type(screen.getByPlaceholderText(/the content people pay to unlock/i), "The secret");
}
