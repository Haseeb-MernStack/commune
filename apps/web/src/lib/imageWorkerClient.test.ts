import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in Worker: tests answer its requests by hand. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  sent: { id: number; fileSize: number }[] = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(request: { id: number; fileSize: number }) {
    this.sent.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

const file = new File([new Uint8Array(10)], "a.jpg", { type: "image/jpeg" });
const options = { maxSide: 1600 };

async function load() {
  vi.resetModules();
  return import("./imageWorkerClient");
}

beforeEach(() => {
  FakeWorker.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("createImageBitmap", () => Promise.resolve({}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("canUseImageWorker", () => {
  it("needs Worker, OffscreenCanvas and createImageBitmap", async () => {
    const { canUseImageWorker } = await load();
    expect(canUseImageWorker()).toBe(true);
    vi.stubGlobal("OffscreenCanvas", undefined);
    expect(canUseImageWorker()).toBe(false);
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("Worker", undefined);
    expect(canUseImageWorker()).toBe(false);
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("createImageBitmap", undefined);
    expect(canUseImageWorker()).toBe(false);
  });
});

describe("shrinkInWorker", () => {
  it("sends the file, resolves with the result and reuses the worker", async () => {
    const { shrinkInWorker } = await load();
    const first = shrinkInWorker(file, options);
    const worker = FakeWorker.instances[0]!;
    expect(worker.sent[0]).toMatchObject({ fileSize: 10 });
    worker.reply({ id: worker.sent[0]!.id, kind: "blob", blob: new Blob(["x"]), ext: "webp" });
    await expect(first).resolves.toMatchObject({ kind: "blob", ext: "webp" });

    const second = shrinkInWorker(file, options);
    expect(FakeWorker.instances).toHaveLength(1);
    worker.reply({ id: worker.sent[1]!.id, kind: "keep" });
    await expect(second).resolves.toEqual({ kind: "keep" });
  });

  it("asks the caller to fall back when the worker cannot decode the file", async () => {
    const { shrinkInWorker } = await load();
    const run = shrinkInWorker(file, options);
    const worker = FakeWorker.instances[0]!;
    worker.reply({ id: worker.sent[0]!.id, kind: "fallback" });
    await expect(run).resolves.toBe("fallback");
  });

  it("rejects with the worker's message for a real problem", async () => {
    const { shrinkInWorker } = await load();
    const run = shrinkInWorker(file, options);
    const worker = FakeWorker.instances[0]!;
    worker.reply({ id: worker.sent[0]!.id, kind: "error", message: "That photo is too large." });
    await expect(run).rejects.toThrow("That photo is too large.");
  });

  it("falls back when the worker crashes, and starts a new one next time", async () => {
    const { shrinkInWorker } = await load();
    const run = shrinkInWorker(file, options);
    FakeWorker.instances[0]!.onerror?.();
    await expect(run).resolves.toBe("fallback");
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
    void shrinkInWorker(file, options);
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it("falls back when a worker cannot be created", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("blocked");
        }
      },
    );
    const { shrinkInWorker } = await load();
    await expect(shrinkInWorker(file, options)).resolves.toBe("fallback");
  });

  it("stops the worker when the request is aborted", async () => {
    const { shrinkInWorker } = await load();
    const controller = new AbortController();
    const run = shrinkInWorker(file, options, controller.signal);
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it("rejects at once for a signal that is already aborted", async () => {
    const { shrinkInWorker } = await load();
    const controller = new AbortController();
    controller.abort();
    await expect(shrinkInWorker(file, options, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it("stops the worker after it has been idle, not while it is busy", async () => {
    const { shrinkInWorker, WORKER_IDLE_MS } = await load();
    const run = shrinkInWorker(file, options);
    const worker = FakeWorker.instances[0]!;
    vi.advanceTimersByTime(WORKER_IDLE_MS * 2);
    expect(worker.terminated).toBe(false); // a request is still being worked on
    worker.reply({ id: worker.sent[0]!.id, kind: "keep" });
    await run;
    vi.advanceTimersByTime(WORKER_IDLE_MS - 1);
    expect(worker.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker.terminated).toBe(true);
  });
});
