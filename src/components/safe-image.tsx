import { useEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";

type SafeImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string;
  /** Rendered in place of the image once it fails to load, so no broken-image icon is ever shown. */
  fallback: ReactNode;
};

/**
 * Image with a graceful broken-image fallback.
 *
 * Remote product, QR and payment screenshot URLs can 404, expire (signed URLs) or be blocked. Without a
 * handler the browser paints its broken-image icon and, for images with alt text, the alt string next to it.
 * This component swaps in the caller's fallback instead. It also catches images that already failed before
 * hydration attached the error handler (a server-rendered image can finish failing before React loads).
 * The failed state is keyed to the URL, so a new src (for example a refreshed signed URL) is tried again.
 */
export function SafeImage({ src, fallback, ...imgProps }: SafeImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailedSrc(src);
  }, [src]);

  if (failedSrc === src) return <>{fallback}</>;
  return <img {...imgProps} ref={ref} src={src} onError={() => setFailedSrc(src)} />;
}
