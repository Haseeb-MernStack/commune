import { memo } from "react";
import { Navigate } from "react-router-dom";
import type { ReportDTO, ReportStatus } from "@commune/shared";
import Avatar from "../components/Avatar";
import LoadMoreError from "../components/LoadMoreError";
import RelativeTime from "../components/RelativeTime";
import { REASON_LABELS } from "../components/ReportForm";
import { useErrorEvents, useResolveError, useSlowInteractions } from "../hooks/useErrors";
import { useAdminReports, useDismissReport, useResolveReport } from "../hooks/useModeration";
import { useUrlState, type SetUrlStateOptions } from "../hooks/useUrlState";
import { assetUrl } from "../lib/api";
import { useAuth } from "../store/auth";
import { confirm } from "../lib/confirm";

const TABS: Array<{ id: ReportStatus; label: string }> = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "dismissed", label: "Dismissed" },
];

/** `?view=` and `?status=` values; the first of each is the default. */
const VIEWS = ["reports", "errors"] as const;
type View = (typeof VIEWS)[number];
const STATUSES: readonly ReportStatus[] = TABS.map((t) => t.id);

function ReportItem({ report, actionable }: { report: ReportDTO; actionable: boolean }) {
  const dismiss = useDismissReport();
  const resolve = useResolveReport();
  const busy = dismiss.isPending || resolve.isPending;
  const error = dismiss.error ?? resolve.error;

  const removePost = async () => {
    const ok = await confirm({
      title: "Remove this post?",
      body: "It will be removed for everyone. This can't be undone.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (ok) resolve.mutate({ id: report.id, action: "remove_post" });
  };
  const removeAndSuspend = async () => {
    if (!report.post) return;
    const name = report.post.author.username;
    const ok = await confirm({
      title: `Remove this post and suspend @${name}?`,
      body: `The post will be removed and @${name} will be logged out and unable to post until unsuspended.`,
      confirmLabel: "Remove and suspend",
      danger: true,
    });
    if (ok) resolve.mutate({ id: report.id, action: "remove_post_and_ban" });
  };

  return (
    <article className="card report">
      <div className="report-head">
        <strong>{REASON_LABELS[report.reason]}</strong>
        <span className="muted">
          reported by @{report.reporter.username} · <RelativeTime value={report.createdAt} />
        </span>
      </div>
      {report.details && <p className="report-details">“{report.details}”</p>}

      {report.post ? (
        <div className="report-post post-head">
          <Avatar
            username={report.post.author.username}
            url={report.post.author.avatarUrl}
            size={32}
          />
          <div className="post-main">
            <strong>@{report.post.author.username}</strong>
            {report.post.content && <p className="post-body">{report.post.content}</p>}
            {report.post.imageUrl && (
              <img
                className="post-image"
                src={assetUrl(report.post.imageUrl)}
                alt="Reported attachment"
                loading="lazy"
              />
            )}
          </div>
        </div>
      ) : (
        <p className="muted">This post has already been deleted.</p>
      )}

      {actionable && (
        <div className="row report-actions">
          <button
            className="btn btn-outline"
            onClick={() => dismiss.mutate(report.id)}
            disabled={busy}
          >
            Dismiss
          </button>
          {report.post && (
            <>
              <button className="btn btn-outline" onClick={removePost} disabled={busy}>
                Remove post
              </button>
              <button className="btn btn-danger" onClick={removeAndSuspend} disabled={busy}>
                Remove post and suspend author
              </button>
            </>
          )}
        </div>
      )}
      {error && <p className="error">{error.message}</p>}
    </article>
  );
}

/** The slowest clicks, taps and key presses of the last day, from the sampled visitors. */
function SlowInteractionsPanel() {
  const slow = useSlowInteractions(true);
  const items = slow.data ?? [];
  return (
    <section className="card" aria-labelledby="slow-heading">
      <h2 id="slow-heading" className="section-title">
        Slowest interactions, last 24 hours
      </h2>
      <p className="muted">
        From a small sample of visitors. A click that takes over 200 ms to show a result is listed
        with the scripts that were running.
      </p>
      {slow.isLoading && <p className="muted">Loading…</p>}
      {slow.isError && <p className="error">{slow.error.message}</p>}
      {slow.isSuccess && items.length === 0 && (
        <p className="muted">No slow interactions reported. That is good news.</p>
      )}
      {items.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", fontSize: 14 }}>
            <thead>
              <tr>
                <th align="left">Page</th>
                <th align="left">Element</th>
                <th align="right">Worst</th>
                <th align="right">Reports</th>
                <th align="left">Scripts running</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={`${row.route}|${row.target}`}>
                  <td>{row.route}</td>
                  <td>{row.target || "unknown"}</td>
                  <td align="right">{row.worst} ms</td>
                  <td align="right">{row.count}</td>
                  <td style={{ overflowWrap: "anywhere" }}>
                    {row.scripts.length === 0
                      ? "Not available in this browser"
                      : row.scripts
                          .map((sc) => `${sc.function || "(anonymous)"} ${sc.duration} ms`)
                          .join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ErrorsPanel() {
  const errors = useErrorEvents(true);
  const resolve = useResolveError();
  const items = errors.data ?? [];
  return (
    <>
      <SlowInteractionsPanel />
      {errors.isLoading && <p className="muted center">Loading…</p>}
      {errors.isError && <p className="error center">{errors.error.message}</p>}
      {errors.isSuccess && items.length === 0 && (
        <p className="muted center">No open errors. Everything looks healthy.</p>
      )}
      {items.map((e) => (
        <article key={e.id} className="card report">
          <div className="report-head">
            <strong>{e.message}</strong>
            <span className="muted">
              {e.source === "web" ? "Browser" : e.source === "csp" ? "Security policy" : "API"} ·{" "}
              {e.count}× · last <RelativeTime value={e.lastSeen} />
            </span>
          </div>
          <p className="muted">{e.route}</p>
          {e.stack && (
            <details>
              <summary className="muted">Stack trace</summary>
              <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, overflowWrap: "anywhere" }}>
                {e.stack}
              </pre>
            </details>
          )}
          <div className="row report-actions">
            <button
              className="btn btn-outline"
              onClick={() => resolve.mutate(e.id)}
              disabled={resolve.isPending}
            >
              Mark as fixed
            </button>
          </div>
        </article>
      ))}
    </>
  );
}

export default function AdminPage() {
  const [view, setView] = useUrlState("view", VIEWS, "reports");
  const [status, setStatus] = useUrlState("status", STATUSES, "open");
  return <AdminView view={view} setView={setView} status={status} setStatus={setStatus} />;
}

/** Memoized so that query parameters this page does not use never re-render it. */
const AdminView = memo(function AdminView({
  view,
  setView,
  status,
  setStatus,
}: {
  view: View;
  setView: (view: View) => void;
  status: ReportStatus;
  setStatus: (status: ReportStatus, options?: SetUrlStateOptions) => void;
}) {
  const { user } = useAuth();
  const reports = useAdminReports(status);

  if (user?.role !== "admin") return <Navigate to="/" replace />;

  const items = reports.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <h1 className="page-title">Admin</h1>
      <div className="tabs" role="tablist" aria-label="Admin sections">
        <button
          role="tab"
          aria-selected={view === "reports"}
          className={`tab ${view === "reports" ? "active" : ""}`}
          onClick={() => setView("reports")}
        >
          Moderation
        </button>
        <button
          role="tab"
          aria-selected={view === "errors"}
          className={`tab ${view === "errors" ? "active" : ""}`}
          onClick={() => setView("errors")}
        >
          Errors
        </button>
      </div>
      {view === "errors" ? (
        <ErrorsPanel />
      ) : (
        <>
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={t.id === status}
                className={`tab ${t.id === status ? "active" : ""}`}
                // A filter within the section: Back should leave it, not replay each choice.
                onClick={() => setStatus(t.id, { replace: true })}
              >
                {t.label}
              </button>
            ))}
          </div>

          {reports.isLoading && <p className="muted center">Loading…</p>}
          {reports.isError && !reports.isFetchNextPageError && (
            <p className="error center">{reports.error.message}</p>
          )}
          {reports.isSuccess && items.length === 0 && (
            <p className="muted center">
              {status === "open" ? "No open reports. Nice and quiet." : "Nothing here yet."}
            </p>
          )}
          {items.map((r) => (
            <ReportItem key={r.id} report={r} actionable={status === "open"} />
          ))}
          {reports.isFetchNextPageError && !reports.isFetchingNextPage && (
            <LoadMoreError what="reports" onRetry={() => void reports.fetchNextPage()} />
          )}
          {reports.hasNextPage && (reports.isFetchingNextPage || !reports.isFetchNextPageError) && (
            <button
              className="btn btn-ghost block"
              onClick={() => void reports.fetchNextPage()}
              disabled={reports.isFetchingNextPage}
            >
              {reports.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </>
  );
});
