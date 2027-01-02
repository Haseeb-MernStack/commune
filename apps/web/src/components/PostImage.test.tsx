import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PostImage from "./PostImage";

const author = { id: "u1", username: "sam", avatarUrl: null, plus: false };
const imageUrl = "/uploads/0123456789abcdef0123456789abcdef.jpg";

describe("PostImage", () => {
  it("reserves the image's own shape when its size is known", () => {
    render(<PostImage post={{ author, imageUrl, imageWidth: 1600, imageHeight: 900 }} />);
    const img = screen.getByRole("img", { name: "Post by @sam" });

    expect(img).toHaveAttribute("width", "1600");
    expect(img).toHaveAttribute("height", "900");
    expect(img.style.aspectRatio).toBe("1600 / 900");
    expect(img).not.toHaveClass("post-image-unsized");
  });

  it("gives an older post without a size a 4:3 box", () => {
    render(<PostImage post={{ author, imageUrl, imageWidth: null, imageHeight: null }} />);
    const img = screen.getByRole("img");

    expect(img).toHaveClass("post-image", "post-image-unsized");
    expect(img).not.toHaveAttribute("width");
    expect(img.style.aspectRatio).toBe("");
  });

  it("treats a missing size field the same as no size", () => {
    render(<PostImage post={{ author, imageUrl }} />);
    expect(screen.getByRole("img")).toHaveClass("post-image-unsized");
  });

  it("marks the image loaded so it can fade in over the placeholder", () => {
    render(<PostImage post={{ author, imageUrl, imageWidth: 4, imageHeight: 3 }} />);
    const img = screen.getByRole("img");

    expect(img).not.toHaveClass("is-loaded");
    fireEvent.load(img);
    expect(img).toHaveClass("is-loaded");
  });

  it("provides an accessible name when the image is linked", () => {
    render(
      <a href={imageUrl}>
        <PostImage post={{ author, imageUrl }} />
      </a>,
    );

    expect(screen.getByRole("link", { name: "Post by @sam" })).toBeInTheDocument();
  });

  it("renders nothing for a post without an image", () => {
    const { container } = render(<PostImage post={{ author, imageUrl: null }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("uses the author's description as alt text, and the fallback without one (#343)", () => {
    const { unmount } = render(
      <PostImage post={{ author, imageUrl, imageAlt: "A red bicycle against a wall" }} />,
    );
    expect(screen.getByRole("img")).toHaveAttribute("alt", "A red bicycle against a wall");
    unmount();

    render(<PostImage post={{ author, imageUrl, imageAlt: null }} />);
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Post by @sam");
  });

  it("shows the picture's own colour until it loads, then drops it", () => {
    render(
      <PostImage
        post={{ author, imageUrl, imageWidth: 4, imageHeight: 3, imageColor: "#336699" }}
      />,
    );
    const img = screen.getByRole("img");

    expect(img.style.backgroundColor).toBe("rgb(51, 102, 153)");
    fireEvent.load(img);
    expect(img.style.backgroundColor).toBe("");
  });

  it("offers smaller versions of a stored upload", () => {
    render(<PostImage post={{ author, imageUrl }} />);
    const img = screen.getByRole("img");

    expect(img.getAttribute("srcset")).toContain(`${imageUrl}?w=480 480w`);
    expect(img.getAttribute("srcset")).toContain(`${imageUrl}?w=1200 1200w`);
    expect(img.getAttribute("sizes")).toBeTruthy();
  });

  it("is lazy by default and eager with high priority for the first picture", () => {
    const { unmount } = render(<PostImage post={{ author, imageUrl }} />);
    expect(screen.getByRole("img")).toHaveAttribute("loading", "lazy");
    expect(screen.getByRole("img")).not.toHaveAttribute("fetchpriority");
    unmount();

    render(<PostImage post={{ author, imageUrl }} priority />);
    expect(screen.getByRole("img")).toHaveAttribute("loading", "eager");
    expect(screen.getByRole("img")).toHaveAttribute("fetchpriority", "high");
  });

  it("keeps the box and offers to try again when the picture cannot be loaded", () => {
    render(<PostImage post={{ author, imageUrl, imageWidth: 1600, imageHeight: 900 }} />);
    fireEvent.error(screen.getByRole("img"));

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Picture could not be loaded");
    // The alt text still reaches a screen reader.
    expect(status).toHaveTextContent("Post by @sam");
    const box = status.closest(".post-image-failed") as HTMLElement;
    expect(box).toHaveClass("post-image");
    expect(box.style.aspectRatio).toBe("1600 / 900");
  });

  it("gives a failed older post the same 4:3 box", () => {
    render(<PostImage post={{ author, imageUrl }} />);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("status").closest(".post-image-failed")).toHaveClass(
      "post-image-unsized",
    );
  });

  it("asks for the picture again once for each press of Try again", () => {
    render(<PostImage post={{ author, imageUrl }} />);
    fireEvent.error(screen.getByRole("img"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const img = screen.getByRole("img", { name: "Post by @sam" });
    expect(img.getAttribute("src")).toContain(`${imageUrl}?retry=1`);
    expect(img.getAttribute("srcset")).toContain(`${imageUrl}?w=480&retry=1 480w`);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.load(img);
    expect(img).toHaveClass("is-loaded");
  });

  it("shows the note again, without trying by itself, when the picture fails again", () => {
    render(<PostImage post={{ author, imageUrl }} />);
    fireEvent.error(screen.getByRole("img"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.error(screen.getByRole("img"));

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("img").getAttribute("src")).toContain("retry=2");
  });

  it("is a button that opens the picture, until the picture fails", () => {
    const onOpen = vi.fn();
    render(<PostImage post={{ author, imageUrl }} onOpen={onOpen} openLabel="View full screen" />);
    fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.error(screen.getByRole("img"));
    // Try again is the only button: it is not inside the one that opens the viewer.
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Try again"]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "View full screen" })).toBeInTheDocument();
  });
});
