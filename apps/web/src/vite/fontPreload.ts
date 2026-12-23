import type { HtmlTagDescriptor, Plugin } from "vite";

/**
 * The one font file worth fetching before the stylesheet asks for it: the Latin part of the
 * variable heading font. fontsource names its files per script, and the build adds a hash, e.g.
 * `assets/bricolage-grotesque-latin-wght-normal-AbC123.woff2`. The Latin Extended and Vietnamese
 * files are only downloaded for text that needs them, so they are not preloaded.
 */
const PRIMARY_FONT = /(^|\/)bricolage-grotesque-latin-wght-normal-[\w-]+\.woff2$/;

/** The preload tag for the primary font, or none when the build has no such file. */
export function fontPreloadTags(fileNames: string[], base = "/"): HtmlTagDescriptor[] {
  const file = fileNames.find((name) => PRIMARY_FONT.test(name));
  if (!file) return [];
  return [
    {
      tag: "link",
      // crossorigin is required for fonts even from the same site, or the file is fetched twice.
      attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: base + file },
      injectTo: "head",
    },
  ];
}

/** Adds the preload to the built index.html. Does nothing in development. */
export function preloadPrimaryFont(): Plugin {
  let base = "/";
  return {
    name: "commune:preload-primary-font",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        return ctx.bundle ? fontPreloadTags(Object.keys(ctx.bundle), base) : [];
      },
    },
  };
}
