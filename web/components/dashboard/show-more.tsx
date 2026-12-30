import { Button } from "@/components/ui/button";

interface PagedList { data?: unknown[]; total?: number; hasMore: boolean; loadMore: () => void; loadingMore: boolean; moreFailed: boolean }

/* Sits under a long list and loads the next part of it. */
export function ShowMore({ list }: { list: PagedList }) {
  if (!list.hasMore) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-5">
      <p className="text-[14px] tracking-[-0.014em] text-muted" aria-live="polite">
        {list.moreFailed ? "We couldn't load more. Please try again." : `Showing ${(list.data?.length ?? 0).toLocaleString("en-NG")} of ${(list.total ?? 0).toLocaleString("en-NG")}`}
      </p>
      <Button type="button" variant="outline" size="sm" disabled={list.loadingMore} onClick={list.loadMore}>
        {list.loadingMore ? "Loading…" : "Show more"}
      </Button>
    </div>
  );
}
