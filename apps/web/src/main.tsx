import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { AuthProvider } from "./store/auth";
import { RealtimeProvider } from "./store/realtime";
import ErrorBoundary from "./components/ErrorBoundary";
import { installErrorReporting } from "./lib/report";
import { installVitalsReporting } from "./lib/vitals";
import { whenIdle } from "./lib/idle";
import { createMutationCache } from "./lib/mutationFailures";
import { registerServiceWorker } from "./lib/pwa";
import { armSoundUnlock } from "./lib/sound";
import { loadAnalytics } from "./lib/analytics";
import "@fontsource-variable/bricolage-grotesque";
import "./styles/global.css";
import "./styles/theme.css";
import "./styles/skeleton.css";
import "./styles/print.css";

// Error reporting goes first so an error while starting up is caught. Anything the first screen
// does not need runs later, when the browser is idle (see lib/idle.ts). Sound unlock only adds
// three listeners and must exist before the first tap, so it stays here.
installErrorReporting();
armSoundUnlock();
loadAnalytics();

const queryClient: QueryClient = new QueryClient({
  // A failed like, follow and the like shows a banner with Retry (see lib/mutationFailures).
  mutationCache: createMutationCache(() => queryClient),
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 15 * 60_000, retry: 1, refetchOnWindowFocus: false },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <RealtimeProvider>
              <App />
            </RealtimeProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);

// The performance observers are buffered, so starting them later still sees the early events.
whenIdle(installVitalsReporting, { timeout: 5000 });

registerServiceWorker();
