import { beforeEach, describe, expect, it } from "vitest";
import {
  ROBOTS_PRIVATE,
  ROBOTS_PUBLIC,
  applyRobotsMeta,
  isPrivateRoute,
  robotsFor,
} from "./indexing";

describe("isPrivateRoute", () => {
  it.each(["/messages", "/messages/abc", "/settings", "/notifications", "/admin", "/saved"])(
    "treats %s as private",
    (path) => expect(isPrivateRoute(path)).toBe(true),
  );

  it.each(["/", "/explore", "/news", "/u/sam", "/posts/123", "/c/devs", "/register", "/privacy"])(
    "keeps %s indexable",
    (path) => expect(isPrivateRoute(path)).toBe(false),
  );

  it("does not match a longer public path that only starts the same way", () => {
    expect(isPrivateRoute("/settingsfoo")).toBe(false);
    expect(isPrivateRoute("/u/messages")).toBe(false);
  });
});

describe("applyRobotsMeta", () => {
  beforeEach(() => {
    document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
  });

  it("creates the tag and switches between private and public", () => {
    applyRobotsMeta("/messages");
    const tags = document.head.querySelectorAll('meta[name="robots"]');
    expect(tags).toHaveLength(1);
    expect((tags[0] as HTMLMetaElement).content).toBe(ROBOTS_PRIVATE);

    applyRobotsMeta("/explore");
    expect(document.head.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
    expect((document.head.querySelector('meta[name="robots"]') as HTMLMetaElement).content).toBe(
      ROBOTS_PUBLIC,
    );
  });

  it("always keeps the AI opt-out directives", () => {
    expect(robotsFor("/")).toContain("noai");
    expect(robotsFor("/settings")).toContain("noimageai");
  });
});
