import { memo, useState } from "react";
import { RowsSkeleton } from "../components/Skeleton";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createCommunitySchema } from "@commune/shared";
import { useCommunities, useCreateCommunity } from "../hooks/useCommunities";
import { useStableCallback, useUrlState } from "../hooks/useUrlState";

/** `?tab=` values; the first is the default. */
const TABS = ["all", "mine"] as const;
type Tab = (typeof TABS)[number];

export default function CommunitiesPage() {
  const [tab, setTab] = useUrlState("tab", TABS, "all");
  // `useNavigate` re-renders its caller on every URL change, so it stays out of the view.
  const navigate = useNavigate();
  const open = useStableCallback((slug: string) => void navigate(`/c/${slug}`));
  return <CommunitiesView tab={tab} setTab={setTab} open={open} />;
}

/** Memoized so that query parameters this page does not use never re-render it. */
const CommunitiesView = memo(function CommunitiesView({
  tab,
  setTab,
  open,
}: {
  tab: Tab;
  setTab: (tab: Tab) => void;
  open: (slug: string) => void;
}) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ slug: "", name: "", description: "" });
  const [error, setError] = useState<string | null>(null);

  const list = useCommunities({ q: q.trim() || undefined, mine: tab === "mine" });
  const create = useCreateCommunity();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = createCommunitySchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid input");
      return;
    }
    create.mutate(parsed.data, {
      onSuccess: (c) => open(c.slug),
      onError: (err) => setError(err.message),
    });
  };

  const set = (key: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <>
      <div className="row between">
        <h1 className="search-title">Communities</h1>
        <button className="btn" onClick={() => setCreating((c) => !c)}>
          {creating ? "Cancel" : "Create a community"}
        </button>
      </div>

      {creating && (
        <form className="card auth" onSubmit={submit}>
          <label>
            Name
            <input value={form.name} onChange={(e) => set("name")(e.target.value)} maxLength={40} />
          </label>
          <label>
            Address (letters, numbers, underscores)
            <input
              value={form.slug}
              onChange={(e) => set("slug")(e.target.value.toLowerCase())}
              maxLength={24}
              placeholder="e.g. typescript"
            />
          </label>
          <label>
            Description
            <textarea
              value={form.description}
              onChange={(e) => set("description")(e.target.value)}
              maxLength={280}
              rows={3}
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn block" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create community"}
          </button>
        </form>
      )}

      <input
        className="community-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Find a community"
        aria-label="Find a community"
        maxLength={30}
      />

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`tab ${tab === t ? "active" : ""}`}
            onClick={() => setTab(t)}
          >
            {t === "all" ? "Popular" : "Joined"}
          </button>
        ))}
      </div>

      {list.isLoading && <RowsSkeleton count={5} avatar={40} card />}
      {list.isError && <p className="error center">{list.error.message}</p>}
      {list.isSuccess && list.data.length === 0 && (
        <p className="muted center">
          {tab === "mine" ? "You haven't joined any community yet." : "No communities found."}
        </p>
      )}
      {list.data?.map((c) => (
        <Link key={c.id} to={`/c/${c.slug}`} className="card person">
          <div>
            <strong>{c.name}</strong> <span className="muted">c/{c.slug}</span>
            {c.description && <p className="muted">{c.description}</p>}
            <p className="muted">
              {c.memberCount} {c.memberCount === 1 ? "member" : "members"}
              {c.joinedByMe && " · Joined"}
            </p>
          </div>
        </Link>
      ))}
    </>
  );
});
