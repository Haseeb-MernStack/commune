import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useAuth } from "./store/auth";
import Header, { AUTH_PATHS } from "./components/Header";
import FeedPage from "./pages/FeedPage";
import VerifyBanner from "./components/VerifyBanner";
import CookieNotice from "./components/CookieNotice";
import BadgeSync from "./components/BadgeSync";
import PwaBanner from "./components/PwaBanner";
import Toasts from "./components/Toasts";
import { setBaseTitle } from "./lib/badge";
import ExplorePage from "./pages/ExplorePage";
import LeftNav from "./components/LeftNav";
import RightRail from "./components/RightRail";
import BottomNav from "./components/BottomNav";
import Brand from "./components/BrandMark";
import Icon from "./components/Icon";
import { PageSkeleton } from "./components/Skeleton";
import LowercaseUsername from "./components/LowercaseUsername";
import { prefetchLikelyRoutes } from "./lib/prefetch";
import ScrollRestorer from "./components/ScrollRestorer";
import ConfirmDialog from "./components/ConfirmDialog";
import { handleShortcutKey } from "./lib/shortcuts";
import { applyRobotsMeta } from "./lib/indexing";

const PostPage = lazy(() => import("./pages/PostPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const FollowListPage = lazy(() => import("./pages/FollowListPage"));
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ShortcutsDialog = lazy(() => import("./components/ShortcutsDialog"));
const VerifyEmailPage = lazy(() => import("./pages/VerifyEmailPage"));
const SearchPage = lazy(() => import("./pages/SearchPage"));
const CommunitiesPage = lazy(() => import("./pages/CommunitiesPage"));
const CommunityPage = lazy(() => import("./pages/CommunityPage"));
const CommunityMembersPage = lazy(() => import("./pages/CommunityMembersPage"));
const PlusPage = lazy(() => import("./pages/PlusPage"));
const InsightsPage = lazy(() => import("./pages/InsightsPage"));
const MessagesPage = lazy(() => import("./pages/MessagesPage"));
const NewsPage = lazy(() => import("./pages/NewsPage"));
const SavedPage = lazy(() => import("./pages/SavedPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const ContactPage = lazy(() => import("./pages/ContactPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPassword"));
const HelpPage = lazy(() => import("./pages/HelpPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

const TITLES: Record<string, string> = {
  "/": "Commune: an open source community platform",
  "/explore": "Explore",
  "/news": "Latest news",
  "/contact": "Contact",
  "/privacy": "Privacy Policy",
  "/terms": "Terms of Service",
  "/plus": "Commune Plus",
  "/insights": "Insights",
  "/messages": "Messages",
  "/communities": "Communities",
  "/notifications": "Notifications",
  "/search": "Search",
  "/login": "Log in",
  "/register": "Sign up",
  "/forgot-password": "Forgot password",
  "/reset-password": "Reset password",
  "/verify-email": "Verify email",
  "/admin": "Admin",
  "/settings": "Settings",
  "/saved": "Saved",
  "/help": "Help and FAQ",
};

/** Per-page browser title and canonical link, so tabs, history and search engines get real names. */
export function RouteMeta() {
  const { pathname } = useLocation();
  const [announcement, setAnnouncement] = useState("");
  const lastPathname = useRef<string | null>(null);
  useEffect(() => {
    const user = /^\/u\/([^/]+)/.exec(pathname)?.[1];
    const community = /^\/c\/([^/]+)/.exec(pathname)?.[1];
    const name =
      TITLES[pathname] ??
      (user
        ? pathname.endsWith("/followers")
          ? `Followers of @${decodeURIComponent(user)}`
          : pathname.endsWith("/following")
            ? `Followed by @${decodeURIComponent(user)}`
            : `@${decodeURIComponent(user)}`
        : community
          ? `c/${decodeURIComponent(community)}`
          : pathname.startsWith("/messages")
            ? "Messages"
            : pathname.startsWith("/posts/")
              ? "Post"
              : "Page not found");
    applyRouteMeta(pathname, name);
    applyRobotsMeta(pathname);

    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.appendChild(link);
    }
    link.href = `${window.location.origin}${pathname}`;

    // Move keyboard and screen-reader focus to the page content after navigating, but not on
    // the first page load (the ref is null then; StrictMode's second effect run sees the same path).
    if (lastPathname.current !== null && lastPathname.current !== pathname) {
      document.getElementById("main")?.focus({ preventScroll: true });
    }
    lastPathname.current = pathname;
    // Tell screen reader users the page changed. A live region only announces a change in its text,
    // so clear it first and set the title on a later tick; a repeated title is then announced again.
    setAnnouncement("");
    const timer = window.setTimeout(() => setAnnouncement(name), 100);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  return (
    <div className="sr-only" aria-live="polite" role="status">
      {announcement}
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageSkeleton />;
  // Remember the page asked for, so sign-in can send the visitor back to it.
  return user ? <>{children}</> : <Navigate to="/login" replace state={{ from: location }} />;
}

/** "/" shows the feed to members and the public Explore page to everyone else. */
function Home() {
  const { user, loading } = useAuth();
  if (loading) return <PageSkeleton />;
  return user ? <FeedPage /> : <ExplorePage />;
}

function AppRoutes() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/explore" element={<ExplorePage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/" element={<Home />} />
        <Route
          path="/posts/:id"
          element={
            <Protected>
              <PostPage />
            </Protected>
          }
        />
        <Route
          path="/u/:username/followers"
          element={
            <Protected>
              <LowercaseUsername>
                <FollowListPage kind="followers" />
              </LowercaseUsername>
            </Protected>
          }
        />
        <Route
          path="/u/:username/following"
          element={
            <Protected>
              <LowercaseUsername>
                <FollowListPage kind="following" />
              </LowercaseUsername>
            </Protected>
          }
        />
        <Route
          path="/u/:username"
          element={
            <Protected>
              <LowercaseUsername>
                <ProfilePage />
              </LowercaseUsername>
            </Protected>
          }
        />
        <Route
          path="/notifications"
          element={
            <Protected>
              <NotificationsPage />
            </Protected>
          }
        />
        <Route
          path="/saved"
          element={
            <Protected>
              <SavedPage />
            </Protected>
          }
        />
        <Route
          path="/settings"
          element={
            <Protected>
              <SettingsPage />
            </Protected>
          }
        />
        <Route
          path="/admin"
          element={
            <Protected>
              <AdminPage />
            </Protected>
          }
        />

        <Route
          path="/communities"
          element={
            <Protected>
              <CommunitiesPage />
            </Protected>
          }
        />
        <Route
          path="/c/:slug/members"
          element={
            <Protected>
              <CommunityMembersPage />
            </Protected>
          }
        />
        <Route
          path="/c/:slug"
          element={
            <Protected>
              <CommunityPage />
            </Protected>
          }
        />
        <Route
          path="/search"
          element={
            <Protected>
              <SearchPage />
            </Protected>
          }
        />
        <Route
          path="/plus"
          element={
            <Protected>
              <PlusPage />
            </Protected>
          }
        />
        <Route
          path="/insights"
          element={
            <Protected>
              <InsightsPage />
            </Protected>
          }
        />
        <Route path="/news" element={<NewsPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route
          path="/messages"
          element={
            <Protected>
              <MessagesPage />
            </Protected>
          }
        />
        <Route
          path="/messages/:id"
          element={
            <Protected>
              <MessagesPage />
            </Protected>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

/** Left panel of the sign-in screens (hidden on phones). */
function AuthArt() {
  return (
    <aside className="auth-art" aria-hidden="true">
      <Brand size={40} />
      <div className="auth-art-body">
        <p className="art-title">Your people, your news, one open place.</p>
        <ul>
          <li>
            <Icon name="users" size={20} /> Join communities and follow people
          </li>
          <li>
            <Icon name="mail" size={20} /> Message friends privately
          </li>
          <li>
            <Icon name="news" size={20} /> Live news beside your feed
          </li>
        </ul>
      </div>
      <span className="blob b1" />
      <span className="blob b2" />
      <span className="blob b3" />
    </aside>
  );
}

export default function App() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const authPage = AUTH_PATHS.includes(pathname);
  const signedIn = Boolean(user);
  const navigate = useNavigate();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Once signed in, quietly download the most-used pages so tapping them is instant.
  useEffect(() => {
    if (signedIn) prefetchLikelyRoutes();
  }, [signedIn]);
  // Global keyboard shortcuts: "?" opens this help, "n" writes a post,
  // "/" focuses search. They never fire while typing, with a modifier key,
  // or while a modal dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      handleShortcutKey(e, {
        "?": () => setShortcutsOpen(true),
        n: () => {
          const composer = document.querySelector<HTMLTextAreaElement>(
            'textarea[aria-label="Write a post"]',
          );
          if (composer) {
            composer.focus();
          } else {
            navigate("/");
          }
        },
        "/": () => {
          document.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        },
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
  // Messages need room for two panes, so that page drops the news column.
  const wide = pathname.startsWith("/messages");

  const skip = (
    <a href="#main" className="skip-link" onClick={() => document.getElementById("main")?.focus()}>
      Skip to main content
    </a>
  );

  if (authPage) {
    return (
      <>
        {skip}
        <RouteMeta />
        <ScrollRestorer />
        <PwaBanner />
        <CookieNotice />
        <div className="auth-split">
          <AuthArt />
          <main id="main" tabIndex={-1} className="auth-main">
            <Link to="/" className="auth-brand" aria-label="Commune home">
              <Brand size={36} />
            </Link>
            <AppRoutes />
          </main>
        </div>
      </>
    );
  }

  return (
    <>
      {skip}
      <RouteMeta />
      <ScrollRestorer />
      <Header />
      <VerifyBanner />
      <BadgeSync />
      <Toasts />
      <ConfirmDialog />
      <PwaBanner />
      <CookieNotice />
      <div className={`shell${user ? " has-left" : ""}${wide ? " wide" : ""}`}>
        {user && <LeftNav onOpenShortcuts={() => setShortcutsOpen(true)} />}
        <main id="main" tabIndex={-1} className="container">
          <AppRoutes />
        </main>
        {!wide && <RightRail />}
      </div>
      <BottomNav />
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

const DEFAULT_DESCRIPTION =
  "Commune is an open source community platform. Share posts, follow people and join the conversation.";

const DESCRIPTIONS: Record<string, string> = {
  "/explore": "Explore posts, people and communities on Commune, and find conversations to join.",
  "/news":
    "Read the latest news on Commune, with topics for technology, world, business, science and sport.",
  "/contact": "Contact the Commune team, report a problem or ask a question.",
  "/privacy": "Read Commune's privacy policy and how your data is handled.",
  "/terms": "Read Commune's terms of use.",
  "/register": "Create a Commune account to share posts, follow people and join communities.",
};

/** Sets the page title and meta description for a route, restoring the default description. */
function applyRouteMeta(pathname: string, name: string) {
  setBaseTitle(pathname === "/" ? name : `${name} · Commune`);
  const description = DESCRIPTIONS[pathname] ?? DEFAULT_DESCRIPTION;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "description";
    document.head.appendChild(meta);
  }
  meta.content = description;
}
