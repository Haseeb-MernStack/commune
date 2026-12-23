import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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
});
