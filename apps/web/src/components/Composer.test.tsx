import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Composer, { afterSent } from "./Composer";

const h = vi.hoisted(() => ({
  create: vi.fn(),
  upload: vi.fn(),
  user: null as null | { id: string; username: string },
  onSent: null as null | ((input: { content: string }) => void),
}));

vi.mock("../hooks/usePosts", () => ({
  useCreatePost: (onSent?: (input: { content: string }) => void) => {
    h.onSent = onSent ?? null;
    return { mutate: h.create, isPending: false, isError: false };
  },
}));
vi.mock("../hooks/useUpload", () => ({
  useUploadImage: () => ({ mutate: h.upload, isPending: false, progress: null }),
}));
vi.mock("../store/auth", () => ({ useAuth: () => ({ user: h.user }) }));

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
  h.user = null;
  localStorage.clear();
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

describe("Composer premium content field", () => {
  it("turns off autocomplete so unlocked-content text is not saved by the browser", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.click(screen.getByRole("checkbox", { name: /paid/i }));

    expect(ui.premium()).toHaveAttribute("autocomplete", "off");
  });
});

describe("Composer while a post is sending", () => {
  /** Resolves the post that was sent, as the server answering after the person kept typing. */
  const succeed = () => {
    const [input, options] = h.create.mock.calls[0] as [
      { content: string },
      { onSuccess: () => void },
    ];
    act(() => {
      h.onSent?.(input);
      options.onSuccess();
    });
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

describe("Composer drafts", () => {
  const key = "commune:draft:u-alice";
  /** A write waits for a pause in typing, so the test waits for the key to appear. */
  const saved = (text: string) =>
    waitFor(() => expect(localStorage.getItem(key)).toBe(text), { timeout: 3000 });

  beforeEach(() => {
    h.user = { id: "u-alice", username: "alice" };
  });

  it("restores the text after the composer goes away", async () => {
    const user = userEvent.setup();
    const first = render(<Composer />);
    await user.type(ui.teaser(), "half a thought");
    await saved("half a thought");
    first.unmount();

    render(<Composer />);

    expect(ui.teaser()).toHaveValue("half a thought");
    expect(screen.getByText(/draft restored/i)).toBeInTheDocument();
  });

  it("saves what is left after the person keeps writing", async () => {
    const user = userEvent.setup();
    localStorage.setItem(key, "half a thought");
    render(<Composer />);

    await user.type(ui.teaser(), " more");

    expect(screen.queryByText(/draft restored/i)).not.toBeInTheDocument();
    await saved("half a thought more");
  });

  it("discards a restored draft from the box and from storage", async () => {
    const user = userEvent.setup();
    localStorage.setItem(key, "something I dropped");
    render(<Composer />);

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(ui.teaser()).toHaveValue("");
    expect(screen.queryByText(/draft restored/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("clears the draft when the post goes out", async () => {
    const user = userEvent.setup();
    localStorage.setItem(key, "Ready to post");
    render(<Composer />);

    await user.click(ui.post());
    const [input, options] = h.create.mock.calls[0] as [
      { content: string },
      { onSuccess: () => void },
    ];
    act(() => {
      h.onSent?.(input);
      options.onSuccess();
    });

    expect(ui.teaser()).toHaveValue("");
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("keeps text rewritten while a post was sending as the draft", async () => {
    const user = userEvent.setup();
    render(<Composer />);
    await user.type(ui.teaser(), "hello");
    await user.click(ui.post());
    await user.clear(ui.teaser());
    await user.type(ui.teaser(), "goodbye");
    await saved("goodbye");

    const [input, options] = h.create.mock.calls[0] as [
      { content: string },
      { onSuccess: () => void },
    ];
    act(() => {
      h.onSent?.(input);
      options.onSuccess();
    });

    expect(ui.teaser()).toHaveValue("goodbye");
    expect(localStorage.getItem(key)).toBe("goodbye");
  });

  it("drops the previous account's text when another account signs in", async () => {
    const user = userEvent.setup();
    const view = render(<Composer />);
    await user.type(ui.teaser(), "alice was here");
    await saved("alice was here");

    h.user = { id: "u-bob", username: "bob" };
    view.rerender(<Composer />);

    expect(ui.teaser()).toHaveValue("");
    await waitFor(() => expect(localStorage.getItem("commune:draft:u-bob")).toBeNull());
    expect(localStorage.getItem(key)).toBe("alice was here");
  });

  it("shows nobody another account's draft", async () => {
    localStorage.setItem("commune:draft:u-bob", "bob's half-written post");
    render(<Composer />);

    expect(ui.teaser()).toHaveValue("");
    expect(screen.queryByText(/draft restored/i)).not.toBeInTheDocument();
    expect(localStorage.getItem("commune:draft:u-bob")).toBe("bob's half-written post");
  });

  it("still composes when localStorage throws", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      const user = userEvent.setup();
      render(<Composer />);

      await user.type(ui.teaser(), "still typing");
      await waitFor(() => expect(setItem).toHaveBeenCalled());

      expect(ui.teaser()).toHaveValue("still typing");
      expect(screen.queryByText(/draft restored/i)).not.toBeInTheDocument();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
      removeItem.mockRestore();
    }
  });
});
