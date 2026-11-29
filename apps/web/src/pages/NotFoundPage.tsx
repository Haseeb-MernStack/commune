import { Link } from "react-router-dom";

/** Friendly page for any address the app does not know. */
export default function NotFoundPage() {
  return (
    <section className="card">
      <h1>Page not found</h1>
      <p className="muted">
        This page does not exist, or it may have moved. Check the address, or head somewhere you
        know.
      </p>
      <div className="row">
        <Link className="btn" to="/">
          Go home
        </Link>
        <Link className="btn btn-outline" to="/explore">
          Explore
        </Link>
      </div>
    </section>
  );
}
