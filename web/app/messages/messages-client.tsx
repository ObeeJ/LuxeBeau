"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Send } from "@/components/icons";
import SiteShell, { Container, initials } from "@/components/site/shell";
import { BackLink } from "@/components/site/breadcrumbs";
import { EmptyState, LoadError } from "@/components/site/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { homeFor } from "@/lib/roles";
import { useAuth } from "@/lib/store";
import {
  markRead,
  useConversations,
  useMessages,
  useSendMessage,
  type Conversation,
  type Message,
} from "@/lib/social";
import { formatLagosDateTime } from "@/lib/format";
import { API_BASE } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";

function ConvItem({ conv, active, onClick }: { conv: Conversation; active: boolean; onClick: () => void }) {
  const name = conv.other_name || "LuxeBeau member";
  const unread = active ? 0 : conv.unread ?? 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        active && "bg-brand-wash",
      )}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-wash text-[13px] font-semibold text-brand-deep">
        {initials(name)}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold">{name}</p>
        {conv.last_body && <p className={cn("truncate text-[13px]", unread ? "font-semibold text-ink" : "text-muted")}>{conv.last_body}</p>}
        {conv.last_at && <p className="text-[12px] text-muted">{formatLagosDateTime(conv.last_at)}</p>}
      </div>
      {unread > 0 && (
        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-surface">
          {unread > 99 ? "99+" : unread}<span className="sr-only"> unread</span>
        </span>
      )}
    </button>
  );
}

function Bubble({ msg, mine }: { msg: Message; mine: boolean }) {
  return (
    <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div className={cn(
        "max-w-[75%] rounded-[18px] px-4 py-2.5 text-[14px] leading-relaxed",
        mine ? "rounded-br-[4px] bg-brand text-surface" : "rounded-bl-[4px] bg-surface text-ink shadow-soft",
      )}>
        <p>{msg.body}</p>
        {msg.created_at && (
          <p className={cn("mt-1 text-[11px]", mine ? "text-surface/70" : "text-muted")}>
            {formatLagosDateTime(msg.created_at)}
          </p>
        )}
      </div>
    </div>
  );
}

function Thread({ convId, myId }: { convId: string; myId: string }) {
  const q = useMessages(convId);
  const qc = useQueryClient();
  const send = useSendMessage();
  const [body, setBody] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const msgs = [...(q.data ?? [])].reverse();
  const parts = convId.split(":");
  const recipientId = parts[0] === myId ? parts[1] : parts[0];

  const newest = msgs[msgs.length - 1];
  const oldestId = msgs[0]?.id;
  const fromBottom = useRef<number | null>(null);

  useEffect(() => {
    // Scroll the chat itself, never the page around it.
    const box = listRef.current;
    box?.scrollTo?.({ top: box.scrollHeight });
  }, [newest?.id]);

  // Older messages are added above: stay on the one being read.
  useLayoutEffect(() => {
    const box = listRef.current;
    if (!box || fromBottom.current === null) return;
    box.scrollTop = box.scrollHeight - fromBottom.current;
    fromBottom.current = null;
  }, [oldestId]);

  const loadOlder = () => {
    const box = listRef.current;
    if (box) fromBottom.current = box.scrollHeight - box.scrollTop;
    void q.fetchNextPage();
  };

  // Read on opening, and again for each message that arrives while it is open.
  const unreadId = newest && newest.sender_id !== myId ? newest.id : undefined;
  useEffect(() => {
    if (!unreadId) return;
    markRead(convId)
      .then(() => qc.invalidateQueries({ queryKey: ["me", "conversations"] }))
      .catch(() => {});
  }, [convId, unreadId, qc]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text || send.isPending) return;
    setBody("");
    send.mutate({ recipientId, body: text }, { onError: () => setBody(b => b || text) });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={listRef} className="flex-1 overflow-y-auto p-4 space-y-2">
        {q.isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-3/4 rounded-[18px]" />)}
          </div>
        ) : q.isError ? (
          <LoadError onRetry={() => q.refetch()} message="We couldn't load messages." />
        ) : msgs.length === 0 ? (
          <EmptyState art="chat" title="Say hello" className="bg-transparent">Ask about a product, a size or a time that suits you.</EmptyState>
        ) : (
          <>
            {q.hasNextPage && (
              <div className="pb-2 text-center">
                <Button size="sm" variant="outline" onClick={loadOlder} disabled={q.isFetchingNextPage}>
                  {q.isFetchingNextPage ? "Loading…" : "Show older messages"}
                </Button>
              </div>
            )}
            {msgs.map(m => <Bubble key={m.id} msg={m} mine={m.sender_id === myId} />)}
          </>
        )}
      </div>
      {send.isError && <p role="alert" className="px-4 pb-1 text-[13px] text-destructive">Your message wasn&apos;t sent. Please try again.</p>}
      <form onSubmit={submit} className="flex items-end gap-2 border-t border-hairline p-3">
        <textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(e as unknown as React.FormEvent);
            }
          }}
          placeholder="Message…"
          rows={1}
          maxLength={2000}
          className="lb-input flex-1 resize-none rounded-[20px] py-2.5 text-[14px]"
          aria-label="Message"
        />
        <Button type="submit" size="sm" disabled={!body.trim() || send.isPending} aria-label="Send">
          {send.isPending
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <Send className="h-4 w-4" aria-hidden />}
        </Button>
      </form>
    </div>
  );
}

export default function MessagesClient() {
  const user = useAuth(s => s.user);
  const status = useAuth(s => s.status);
  const searchParams = useSearchParams();
  const toParam = searchParams.get("to");
  const qc = useQueryClient();
  const convs = useConversations(Boolean(user));
  // Until someone picks a chat (or goes back to the list), the link decides.
  const [picked, setActiveConvId] = useState<string | null | undefined>(undefined);
  const linked = toParam && user ? [user.id, toParam].sort().join(":") : null;
  const activeConvId = picked === undefined ? linked : picked;

  // SSE realtime
  useEffect(() => {
    if (!user) return;
    const apiRoot = API_BASE.replace(/\/api\/v1\/?$/, "");
    const es = new EventSource(`${apiRoot}/api/v1/me/messages/stream`, { withCredentials: true });
    es.onmessage = (e) => {
      if (e.data && !e.data.startsWith(":")) {
        qc.invalidateQueries({ queryKey: ["me", "conversations"] });
        qc.invalidateQueries({ queryKey: ["messages", e.data] });
      }
    };
    return () => es.close();
  }, [user, qc]);

  if (status === "loading") {
    return (
      <SiteShell>
        <Container className="pt-8"><div role="status" aria-busy="true"><Skeleton className="h-64 w-full rounded-[28px] bg-surface" /></div></Container>
      </SiteShell>
    );
  }

  if (!user) {
    return (
      <SiteShell>
        <Container className="flex min-h-[60vh] items-center justify-center">
          <div className="w-full max-w-xl">
            <h1 className="sr-only">Messages</h1>
            <EmptyState size="page" art="chat" title="Your messages live here" action={<Button asChild size="lg"><Link href="/signin">Sign in</Link></Button>}>
              Sign in to talk to sellers and artisans.
            </EmptyState>
          </div>
        </Container>
      </SiteShell>
    );
  }

  return (
    <SiteShell footer={false}>
      <div className="flex h-[calc(100dvh-7.5rem-env(safe-area-inset-bottom))] md:h-dvh">
        <aside className={cn(
          "flex w-full flex-col border-r border-hairline bg-surface md:w-80 md:shrink-0",
          activeConvId && "hidden md:flex",
        )}>
          <div className="flex h-14 items-center justify-between border-b border-hairline px-4">
            <h1 className="text-[16px] font-semibold">Messages</h1>
            <BackLink href={homeFor(user.role)} label="Account" />
          </div>
          <div className="flex-1 overflow-y-auto">
            {convs.isLoading ? (
              <div className="space-y-1 p-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full rounded-[16px]" />)}
              </div>
            ) : convs.isError ? (
              <LoadError onRetry={() => convs.refetch()} message="We couldn't load conversations." />
            ) : (convs.data ?? []).length === 0 ? (
              <div className="p-4"><EmptyState art="chat" title="No conversations yet" action={<Button asChild size="sm"><Link href="/services">Find an artisan</Link></Button>}>Message a seller or an artisan and the chat will appear here.</EmptyState></div>
            ) : (
              (convs.data ?? []).map(c => (
                <ConvItem
                  key={c.id}
                  conv={c}
                  active={c.id === activeConvId}
                  onClick={() => setActiveConvId(c.id)}
                />
              ))
            )}
          </div>
        </aside>

        <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !activeConvId && "hidden md:flex")}>
          {activeConvId ? (
            <>
              <div className="flex h-14 shrink-0 items-center gap-3 border-b border-hairline px-4">
                <BackLink onClick={() => setActiveConvId(null)} label="Back" className="md:hidden" />
                <h2 className="truncate text-[16px] font-semibold">
                  {(convs.data ?? []).find(c => c.id === activeConvId)?.other_name || "New message"}
                </h2>
              </div>
              <Thread key={activeConvId} convId={activeConvId} myId={user.id} />
            </>
          ) : (
            <div className="hidden flex-1 items-center justify-center md:flex">
              {(convs.data ?? []).length > 0 && (
                <EmptyState art="chat" title="Pick a conversation" className="bg-transparent">Choose one on the left to read and reply.</EmptyState>
              )}
            </div>
          )}
        </div>
      </div>
    </SiteShell>
  );
}
