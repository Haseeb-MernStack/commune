import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitLinks } from "@commune/shared";
import RichText from "./RichText";

vi.mock("@commune/shared", async () => {
  const actual = await vi.importActual<typeof import("@commune/shared")>("@commune/shared");
  return {
    ...actual,
    splitLinks: vi.fn(actual.splitLinks),
  };
});

describe("RichText", () => {
  beforeEach(() => {
    vi.mocked(splitLinks).mockClear();
  });

  it("parses links once across re-renders with the same text", () => {
    const text = "Check https://example.com/docs for details";
    const { rerender } = render(<RichText text={text} highlight="Check" />);

    expect(splitLinks).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "example.com/docs" })).toHaveAttribute(
      "href",
      "https://example.com/docs",
    );
    expect(screen.getByText("Check").tagName).toBe("MARK");

    rerender(<RichText text={text} highlight="details" />);

    expect(splitLinks).toHaveBeenCalledTimes(1);
    expect(screen.getByText("details").tagName).toBe("MARK");
  });

  it("re-parses when text changes and reuses cached parse across remounts", () => {
    const first = "Visit https://first.example.org today";
    const second = "Visit https://second.example.org tomorrow";

    const { rerender, unmount } = render(<RichText text={first} />);
    expect(splitLinks).toHaveBeenCalledTimes(1);

    rerender(<RichText text={second} />);
    expect(splitLinks).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: "second.example.org" })).toHaveAttribute(
      "href",
      "https://second.example.org/",
    );

    unmount();
    render(<RichText text={first} />);
    expect(splitLinks).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("link", { name: "first.example.org" })).toHaveAttribute(
      "href",
      "https://first.example.org/",
    );
  });

  it("keeps unsafe schemes as plain text without injecting markup", () => {
    render(<RichText text="ignore javascript:alert(1) and <script>x</script>" />);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(
      screen.getByText("ignore javascript:alert(1) and <script>x</script>"),
    ).toBeInTheDocument();
  });
});
