import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { UploadResponse } from "@commune/shared";
import { AVATAR_PHOTO, POST_PHOTO, prepareImage } from "../lib/images";
import { uploadImage } from "../lib/upload";

/**
 * Shrinks and uploads one image; resolves with its stored path ({ url }).
 * `progress` is 0 to 100 while a file is being sent, otherwise null.
 * `reset` abandons the upload in flight: `isPending` turns false at once, and the abandoned
 * upload's result, callbacks and progress are ignored.
 */
export function useUploadImage(kind: "post" | "avatar" = "post") {
  const [progress, setProgress] = useState<number | null>(null);
  // Only the latest upload reports progress, so an abandoned one cannot overwrite it.
  const latest = useRef(0);
  // Lets `reset` stop the photo being prepared (and the image worker with it).
  const preparing = useRef<AbortController | null>(null);
  const mutation = useMutation<UploadResponse, Error, File>({
    mutationFn: async (file) => {
      const mine = ++latest.current;
      const report = (percent: number | null) => {
        if (mine === latest.current) setProgress(percent);
      };
      report(0);
      const controller = new AbortController();
      preparing.current = controller;
      try {
        const ready = await prepareImage(
          file,
          kind === "avatar" ? AVATAR_PHOTO : POST_PHOTO,
          controller.signal,
        );
        return await uploadImage(ready, report);
      } finally {
        report(null);
      }
    },
  });
  const reset = () => {
    preparing.current?.abort();
    latest.current++;
    setProgress(null);
    mutation.reset();
  };
  return { ...mutation, reset, progress };
}
