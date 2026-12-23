# Design system

**Idea: colour belongs to people.** The interface is quiet (chalk, ink, midnight blue, one marigold highlight).
Colour comes from people and places: every name gets one of eight hues (`src/lib/hue.ts`) used for avatars and
community chips.

- Tokens live at the top of `src/styles/theme.css` (light and dark). Change `--accent` or `--gold` there and the
  whole app follows.
- Type: Bricolage Grotesque (variable, self-hosted through `@fontsource-variable/bricolage-grotesque`) for the
  logo, titles and numbers; the system font for reading text.
- Icons: one outline set in `src/components/Icon.tsx` (add a path to extend it). No emoji in the interface.
- Layout: posts form one continuous timeline; desktop has left menu / timeline / right column (search and news);
  phones get a bottom tab bar and edge-to-edge posts.
- Brand mark: `src/components/BrandMark.tsx`. App icons (PWA) were regenerated from the same mark.

## CSS cascade layers

The order of precedence is declared once, at the top of `src/styles/global.css` (and repeated at the start of the inline boot styles in `index.html`): `reset, base, components, theme, pages, utilities`. A rule in a later layer beats one in an earlier layer whatever its selector, so a style no longer needs a more specific selector to win.

- `global.css` is the `components` layer and `theme.css` the `theme` layer. Loading order stays what it was, so nothing looks different.
- `skeleton.css`, `plus.css` and `help.css` are the `pages` layer.
- Every stylesheet must put its rules in a layer. A rule outside any layer beats all layers, which would break the order.
- Moving rules into `reset` and `base`, and merging the overrides in `theme.css` into the component rules, is done one area at a time (#591).
