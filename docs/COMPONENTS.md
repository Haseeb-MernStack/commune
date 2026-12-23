# Shared components

A short catalogue of the components in `apps/web/src/components`. Check here before you build a new menu, modal or avatar.

Each row gives the name, what it renders, its props (names and types as in the code) and one or two files that use it. File paths are relative to `apps/web/src`. A `?` after a prop name means it is optional, and a value in brackets is its default. A component with no props says "none". There is no `ui/` subfolder: every component sits directly in `components/`.

The design tokens and the icon set are described in [DESIGN.md](DESIGN.md).

## Layout

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `Header` | The top bar: brand, search box, navigation links and a drawer on small screens. Renders nothing on the sign-in pages listed in the exported `AUTH_PATHS`. | none | `App.tsx` |
| `LeftNav` | The left column for signed-in members: brand, main links with unread counts, a "More" menu and the account. Renders nothing when signed out. | `onOpenShortcuts`: `() => void` | `App.tsx` |
| `RightRail` | The right column: search (signed-in members only), the news panel and footer links. `App.tsx` hides it on `/messages`. | none | `App.tsx` |
| `BottomNav` | The tab bar with Home, News, Messages, Alerts and the member's own avatar. Renders nothing when signed out. | none | `App.tsx` |
| `LegalPage` | The shared card layout for long text pages: a title, "Last updated" line, intro and the content. The same file exports `Section`, which takes `title`: `string` and `children`: `ReactNode`. | `title`: `string`, `updated`: `string`, `intro`: `string`, `children`: `ReactNode` | `pages/PrivacyPage.tsx`, `pages/TermsPage.tsx` |
| `NewsPanel` | The "What's happening" card with live headlines, a loading skeleton and a "Try again" button on error. | `limit?`: `number` (4) | `components/RightRail.tsx` |
| `ScrollRestorer` | Nothing visible. Restores the scroll position on Back and Forward and starts at the top on other navigation. | none | `App.tsx` |
| `ErrorBoundary` | Wraps the app. If rendering throws, it reports the error and shows a friendly screen. After a new deployment it reloads the page once if a page file is gone. | `children`: `ReactNode` | `main.tsx` |

## Posts

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `PostCard` | One post: author, "more" menu, text, image, like, comment, share and save buttons, and the report form. | `post`: `PostDTO`, `fullText?`: `boolean` (false), `highlight?`: `string` | `components/PostList.tsx`, `pages/PostPage.tsx` |
| `PostList` | A whole infinite post list: loading skeleton, error, empty message, the cards, "Load more" and an "all caught up" note. | `query`: `ReturnType<typeof useFeed>`, `emptyMessage`: `string`, `highlight?`: `string` | `pages/FeedPage.tsx`, `pages/CommunityPage.tsx` |
| `PostImage` | A post's image in a box of the right size before it loads, so the feed does not jump. | `post`: `Pick<PostDTO, "imageUrl" \| "imageWidth" \| "imageHeight" \| "imageColor" \| "author">`; `priority` (first post on a page) | `components/PostCard.tsx` |
| `RichText` | User text with web links turned into real links. Everything else stays plain text. | `text`: `string`, `highlight?`: `string` | `components/PostCard.tsx`, `pages/ExplorePage.tsx` |
| `AdSlot` | One Google AdSense unit. Renders nothing unless it is a production build and `VITE_ADSENSE_CLIENT` and a slot id are set. The same file exports `FEED_AD_SLOT`. | `slot`: `string \| undefined` | `pages/ExplorePage.tsx` |

## Forms

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `AuthForm` | The sign-in or sign-up form, with the Google button when `VITE_GOOGLE_CLIENT_ID` is set. | `mode`: `"login" \| "register"` | `pages/LoginPage.tsx`, `pages/RegisterPage.tsx` |
| `GoogleButton` | The official "Sign in with Google" button. Calls `onCredential` with Google's ID token. The same file exports `GOOGLE_CLIENT_ID`. | `onCredential`: `(credential: string) => void`, `text?`: `"signin_with" \| "signup_with" \| "continue_with"` (`"continue_with"`) | `components/AuthForm.tsx` |
| `Composer` | The box for writing a post, with an image and the paid-post options. Do not confuse it with the private `Composer` function inside `pages/MessagesPage.tsx`, which is a different component. | `communitySlug?`: `string` | `pages/FeedPage.tsx`, `pages/CommunityPage.tsx` |
| `ReportForm` | The small inline form under a post for reporting it. The same file exports `REASON_LABELS`. | `postId`: `string`, `onClose`: `() => void` | `components/PostCard.tsx` |
| `AvatarEditor` | Your own profile photo with a camera button to choose a new one. The same file exports `PhotoNotice`, which shows how many photo changes are left today (props: `allowance`: `AvatarAllowance \| undefined`, `photo`, `hasPhoto`: `boolean`). | `username`: `string`, `url`: `string \| null`, `size`: `number`, `photo`: `ReturnType<typeof useProfilePhoto>` | `pages/ProfilePage.tsx` |
| `SearchBox` | The search field with a list of recent searches. Submitting goes to `/search?q=...`. The same file exports `loadRecentSearches`, `recordRecentSearch`, `removeRecentSearch` and `clearRecentSearches`. | none | `components/Header.tsx`, `components/RightRail.tsx` |

## Menus and overlays

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `PostMenu` | The "three dots" menu: a popover on a laptop and a bottom sheet on a phone. `MenuItem` is `{ key: string; label: string; icon: IconName; onSelect: () => void; danger?: boolean; disabled?: boolean }`. | `items`: `MenuItem[]`, `label`: `string` | `components/PostCard.tsx` |
| `MoreMenu` | The "More" entry of the left menu, which opens a popover. Each `MoreItem` has a `key`, `label` and `icon`, plus one of `to` (a page), `href` (another site) or `onSelect` (an action). | `items`: `MoreItem[]`, `children`: `ReactNode` | `components/LeftNav.tsx` |
| `EmojiButton` | A button that opens the emoji picker and inserts the chosen emoji at the caret of a textarea, refusing one that would go over the limit. Loads the picker and its data (`data/emoji.json`, made by `scripts/generate-emoji.py`) on first open. | `textareaRef`, `value`: `string`, `max`: `number`, `onChange`: `(next: string) => void`, `disabled?`: `boolean` | `components/Composer.tsx`, `pages/MessagesPage.tsx` |
| `EmojiPicker` | The searchable grid itself (search field, category tabs, arrow key navigation, recent emoji). Use `EmojiButton`, which lazy loads it. | `onPick`: `(emoji: string) => void`, `onClose`: `() => void` | `components/EmojiButton.tsx` |
| `ImageViewer` | A picture shown full screen in a native `<dialog>`. Escape or a click on the dark area closes it; a click on the picture zooms. | `src`: `string`, `alt`: `string`, `caption?`: `string`, `onClose`: `() => void` | `components/PostCard.tsx` |
| `ShortcutsDialog` | A modal listing the keyboard shortcuts from `lib/shortcuts.ts`. | `open`: `boolean`, `onClose`: `() => void` | `App.tsx` |
| `CookieNotice` | The notice about analytics and advertising cookies, with a choice. Shown once, and again when "Cookie settings" is opened. | none | `App.tsx` |

## Feedback

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `Toasts` | The stack of small banners. It only displays them: to show one, call `showToast` from `lib/toast.ts` with `title`, `body` and optionally `to` or `action` (`{ label, onClick }`). | none | `App.tsx` (callers of `showToast`: `hooks/usePosts.ts`) |
| `Skeleton` (file `Skeleton.tsx`) | Grey loading placeholders in the shape of the real content. Exports `Sk`, `PostSkeleton`, `PostListSkeleton`, `NewsPanelSkeleton`, `NewsCardsSkeleton`, `RowsSkeleton`, `ThreadSkeleton`, `ProfileSkeleton`, `CardsSkeleton` and `PageSkeleton`. | `Sk`: `w?`: `number \| string`, `h?`: `number \| string`, `circle?`: `boolean`, `className?`: `string`, `style?`: `CSSProperties`. `PostSkeleton`: `index?`: `number` (0). `PostListSkeleton`, `NewsPanelSkeleton`, `NewsCardsSkeleton`, `CardsSkeleton`: `count?`: `number`. `RowsSkeleton`: `count?`: `number` (6), `avatar?`: `number` (44), `card?`: `boolean` (false). The others: none | `PostListSkeleton` in `components/PostList.tsx`, `RowsSkeleton` in `pages/MessagesPage.tsx`, `PageSkeleton` in `App.tsx` |
| `VerifyBanner` | A banner for signed-in members whose email is not verified yet, with a button to send the email again. Renders nothing otherwise. | none | `App.tsx` |
| `BackToTop` | A round button that appears after scrolling more than two screen heights and scrolls back to the top. | none | `components/PostList.tsx` |

## Icons and identity

| Component | What it renders | Props | Used in |
| --- | --- | --- | --- |
| `Icon` | One icon from the app's single outline set. To add an icon, add a path to `PATHS` in the same file. `IconName` is exported. | `name`: `IconName`, `size?`: `number` (22), `filled?`: `boolean` (false), `style?`: `CSSProperties` | `components/PostMenu.tsx`, `components/LeftNav.tsx` |
| `BrandMark` (file `BrandMark.tsx`) | The default export `Brand` is the mark with the word "Commune". The named export `BrandMark` is the mark alone. | `Brand`: `size?`: `number` (30). `BrandMark`: `size?`: `number` (32) | `components/Header.tsx`, `components/LeftNav.tsx` |
| `Avatar` | A profile photo, or a coloured circle with the user's initial when there is none. | `username`: `string`, `url?`: `string \| null`, `size?`: `number` (40) | `components/PostCard.tsx`, `pages/PostPage.tsx` |
| `PlusBadge` | A small gold mark next to the name of a Commune Plus member. Renders nothing when `plus` is false. | `plus`: `boolean` | `components/PostCard.tsx`, `pages/MessagesPage.tsx` |
