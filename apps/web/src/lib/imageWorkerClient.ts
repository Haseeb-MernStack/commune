import type { PrepareOptions, ShrinkResult } from "./imageCore";
import type { WorkerRequest, WorkerResponse } from "./imageWorker";

/** The worker is stopped after this long without work, so it does not hold memory for nothing. */
export const WORKER_IDLE_MS = 30_000;

/** True when this browser can decode, resize and encode in a worker. Otherwise the page does it. */
export function canUseImageWorker(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  );
}

let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
const pending = new Map<number, (response: WorkerResponse | "failed") => void>();

function stopWorker() {
  clearTimeout(idleTimer);
  idleTimer = undefined;
  worker?.terminate();
  worker = null;
  // Anything still waiting is told to fall back, rather than waiting forever.
  for (const settle of pending.values()) settle("failed");
  pending.clear();
}

function startWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./imageWorker.ts", import.meta.url), { type: "module" });
  created.onmessage = (e: MessageEvent<WorkerResponse>) => {
    pending.get(e.data.id)?.(e.data);
    pending.delete(e.data.id);
    armIdleTimer();
  };
  created.onerror = () => stopWorker();
  created.onmessageerror = () => stopWorker();
  worker = created;
  return created;
}

function armIdleTimer() {
  clearTimeout(idleTimer);
  if (pending.size === 0) idleTimer = setTimeout(stopWorker, WORKER_IDLE_MS);
}

/**
 * Shrinks `file` in the worker. Resolves with the result, or `"fallback"` when the worker cannot be
 * used for this file (it failed to start, crashed, or could not decode it): the caller then does the
 * work on the main thread. Rejects with the worker's message for a real problem, and with an
 * AbortError when `signal` aborts (the worker is stopped, since it cannot be interrupted).
 */
export function shrinkInWorker(
  file: File,
  options: PrepareOptions,
  signal?: AbortSignal,
): Promise<ShrinkResult | "fallback"> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    let target: Worker;
    try {
      target = startWorker();
    } catch {
      return resolve("fallback");
    }
    clearTimeout(idleTimer);
    const id = nextId++;
    const onAbort = () => {
      pending.delete(id); // so stopping the worker does not also tell this request to fall back
      stopWorker();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    pending.set(id, (response) => {
      signal?.removeEventListener("abort", onAbort);
      if (response === "failed" || response.kind === "fallback") return resolve("fallback");
      if (response.kind === "error") return reject(new Error(response.message));
      resolve(
        response.kind === "keep"
          ? { kind: "keep" }
          : { kind: "blob", blob: response.blob, ext: response.ext },
      );
    });
    const request: WorkerRequest = { id, file, fileSize: file.size, options };
    target.postMessage(request);
  });
}
