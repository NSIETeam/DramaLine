import type { ReactNode } from "react";
import { cn } from "cn";

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value || !/^(?:\/(?![/\\])|https?:\/\/|blob:)/i.test(value)) return null;
  try {
    const url = new URL(value, window.location.origin);
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function AssetThumb({
  imageUrl: source,
  alt,
  fallback,
  className,
}: {
  imageUrl: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  className?: string;
}) {
  const imageUrl = safeImageUrl(source);
  return (
    <div className={cn("flex aspect-video items-center justify-center overflow-hidden bg-muted text-muted-foreground", className)}>
      {imageUrl ? (
        <img src={imageUrl} alt={alt} loading="lazy" decoding="async" className="size-full object-contain" />
      ) : (
        fallback
      )}
    </div>
  );
}
