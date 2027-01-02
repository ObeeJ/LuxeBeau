"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { X } from "@/components/icons";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/* A form over the page: a sheet on phones, a card on wider screens. The keyboard
   stays inside it and Escape closes it. Tapping outside does not, so a half-typed
   form isn't lost. */
export function FormDialog({ title, onClose, className, children }: {
  title: string;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onInteractOutside={e => e.preventDefault()}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-surface p-5 text-ink shadow-float outline-none sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-[28px] sm:p-6",
            className,
          )}
        >
          <div className="flex items-center justify-between">
            <DialogPrimitive.Title className="t-display">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-200 hover:bg-canvas">
              <X className="h-5 w-5" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
