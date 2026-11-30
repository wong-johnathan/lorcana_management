import { useEffect, useId, useRef, type ReactNode } from "react";

/** Focus-contained modal. Unsafe-to-dismiss mutations keep their retry identity mounted. */
export default function InventoryDialog({ title, children, onClose, locked = false }: {
  title: string; children: ReactNode; onClose: () => void; locked?: boolean;
}) {
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => previous?.focus();
  }, []);
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3">
    <div ref={root} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-xl border border-gray-700 bg-gray-900 p-4 sm:p-6"
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.stopPropagation(); if (!locked) onClose(); }
        if (event.key === "Tab") {
          const nodes = root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]');
          if (!nodes?.length) { event.preventDefault(); return; }
          const first = nodes[0], last = nodes[nodes.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root.current)) { event.preventDefault(); first.focus(); }
        }
      }}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
        <button type="button" disabled={locked} onClick={onClose} className="rounded bg-gray-800 px-3 py-2 disabled:opacity-50" aria-label="Close dialog">✕</button>
      </div>
      {children}
    </div>
  </div>;
}
