import { AlertCircle, ImageOff, Loader2, RefreshCw } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

export type CastingCandidateStatus = "queued" | "generating" | "completed" | "failed";

export interface CastingCandidate {
  id: string;
  characterId: string;
  imageUrl: string | null;
  errorMessage: string | null;
  status: CastingCandidateStatus;
}

export interface CastingCandidateGalleryProps {
  candidates: CastingCandidate[];
  selectedCandidateId: string | null;
  onPreview: (id: string) => void;
  onRetry: (id: string) => void;
}

const STATUS_LABEL: Record<CastingCandidateStatus, string> = {
  queued: "排队中",
  generating: "生成中",
  completed: "已完成",
  failed: "生成失败",
};

function CandidateCard({ candidate, selected, onPreview, onRetry }: {
  candidate: CastingCandidate;
  selected: boolean;
  onPreview: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const { id, status, imageUrl, errorMessage } = candidate;
  const previewable = status === "completed" && !!imageUrl;
  const label = STATUS_LABEL[status];
  return (
    <li
      data-candidate-id={id}
      data-status={status}
      data-selected={selected ? "true" : undefined}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "bg-card flex min-w-0 flex-col overflow-hidden rounded-xl border border-border transition-colors",
        selected && "border-primary ring-1 ring-primary",
      )}
    >
      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-muted">
        {previewable ? (
          <button
            type="button"
            aria-label={`预览候选 ${id}`}
            aria-pressed={selected}
            onClick={() => onPreview(id)}
            className="group size-full cursor-pointer outline-none focus-visible:ring-3 focus-visible:ring-ring"
          >
            <img src={imageUrl} alt={`候选 ${id} 定妆照`} className="size-full object-cover" />
          </button>
        ) : status === "failed" ? (
          <div role="alert" className="flex flex-col items-center gap-2 p-3 text-center">
            <AlertCircle aria-hidden className="size-7 text-destructive" />
            <span className="text-xs leading-relaxed text-destructive wrap-anywhere">{errorMessage || "生成失败，请重试"}</span>
          </div>
        ) : (
          <button
            type="button"
            disabled
            aria-label={`预览候选 ${id}`}
            title={status === "completed" ? "暂无预览图" : label}
            className="flex size-full cursor-not-allowed flex-col items-center justify-center gap-2 text-muted-foreground"
          >
            {status === "completed"
              ? <ImageOff aria-hidden className="size-7" />
              : <Loader2 aria-hidden className="size-7 animate-spin" />}
            <span className="text-xs">{status === "completed" ? "暂无预览图" : label}</span>
          </button>
        )}
        <span
          className={cn(
            "absolute top-2 left-2 rounded-full border border-border bg-background/90 px-2 py-0.5 text-[11px] font-medium",
            status === "failed" && "text-destructive",
            status === "completed" && "text-primary",
          )}
        >
          {label}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 p-2.5">
        <span className="min-w-0 truncate text-sm font-semibold" title={id}>{id}</span>
        {status === "failed" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`重试候选 ${id}`}
            onClick={() => onRetry(id)}
          >
            <RefreshCw aria-hidden />重试
          </Button>
        )}
      </div>
    </li>
  );
}

export function CastingCandidateGallery({
  candidates,
  selectedCandidateId,
  onPreview,
  onRetry,
}: CastingCandidateGalleryProps) {
  return (
    <section aria-label="候选定妆画廊" className="space-y-3">
      {!candidates.length ? (
        <p role="status" className="border-l-2 border-border pl-3 text-sm text-muted-foreground">
          暂无候选，生成后将在此展示。
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-3">
          {candidates.map((candidate) => (
            <CandidateCard
              key={candidate.id}
              candidate={candidate}
              selected={candidate.id === selectedCandidateId}
              onPreview={onPreview}
              onRetry={onRetry}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
