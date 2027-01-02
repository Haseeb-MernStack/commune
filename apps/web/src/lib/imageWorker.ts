// Runs the heavy part of preparing a photo (decode, resize, encode) off the main thread. Kept thin:
// the logic is in imageCore.ts, which is tested directly. Loaded as its own chunk on first use.
import { shrink, type PrepareOptions, type Surface } from "./imageCore";

export interface WorkerRequest {
  id: number;
  file: Blob;
  fileSize: number;
  options: PrepareOptions;
}

export type WorkerResponse =
  | { id: number; kind: "keep" }
  | { id: number; kind: "blob"; blob: Blob; ext: "webp" | "jpg" }
  /** The worker could not decode this file; the page should do it itself. */
  | { id: number; kind: "fallback" }
  /** A real problem the person should see (for example, the photo is too large). */
  | { id: number; kind: "error"; message: string };

const scope = self as unknown as {
  addEventListener(type: "message", listener: (e: MessageEvent<WorkerRequest>) => void): void;
  postMessage(message: WorkerResponse): void;
};

scope.addEventListener("message", (event) => {
  void handle(event.data);
});

async function handle({ id, file, fileSize, options }: WorkerRequest) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    scope.postMessage({ id, kind: "fallback" });
    return;
  }
  try {
    const holder: { canvas: OffscreenCanvas | null } = { canvas: null };
    const surface: Surface = {
      resize(width, height) {
        holder.canvas = new OffscreenCanvas(width, height);
        return holder.canvas.getContext("2d");
      },
      encode: (type, quality) =>
        holder.canvas ? holder.canvas.convertToBlob({ type, quality }) : Promise.resolve(null),
    };
    const result = await shrink(bitmap, bitmap.width, bitmap.height, fileSize, options, surface);
    scope.postMessage({ id, ...result });
  } catch (err) {
    scope.postMessage({
      id,
      kind: "error",
      message:
        err instanceof Error ? err.message : "We couldn't read that image. Try another photo.",
    });
  } finally {
    bitmap.close();
  }
}
