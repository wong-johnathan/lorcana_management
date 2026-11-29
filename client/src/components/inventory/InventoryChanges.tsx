import type { InventoryCountSet } from "../../types";
import type { InventoryOperationItem, InventoryPageInfo } from "../../types/inventoryHistory";

export function InventoryCounts({ counts, delta = false }: { counts: InventoryCountSet; delta?: boolean }) {
  return <span className="inline-flex flex-wrap gap-2 text-sm">
    {([ ["Normal", counts.quantity], ["Foil", counts.foilQuantity], ["Holofoil", counts.holofoilQuantity] ] as const).map(([label, value]) =>
      <span key={label} className="rounded bg-gray-800 px-2 py-1">{label}: {delta && value > 0 ? "+" : ""}{value}</span>)}
  </span>;
}

export function InventoryChanges({ before, after, delta }: { before: InventoryCountSet; after: InventoryCountSet; delta?: InventoryCountSet }) {
  return <dl className="space-y-2">
    <div><dt className="text-xs text-gray-400">Before</dt><dd><InventoryCounts counts={before} /></dd></div>
    <div><dt className="text-xs text-gray-400">After</dt><dd><InventoryCounts counts={after} /></dd></div>
    {delta && <div><dt className="text-xs text-gray-400">Delta</dt><dd><InventoryCounts counts={delta} delta /></dd></div>}
  </dl>;
}

export function InventoryItems({ items, onCard }: { items: InventoryOperationItem[]; onCard?: (id: string) => void }) {
  return <ul className="divide-y divide-gray-800">
    {items.map((item) => <li key={item.id} className="space-y-2 py-3">
      {onCard ? <button type="button" className="text-left text-amber-300 underline" onClick={() => onCard(item.cardId)}>{item.card.name} — {item.card.subtitle}</button>
        : <p className="font-medium">{item.card.name} — {item.card.subtitle}</p>}
      <p className="text-xs text-gray-400">{item.card.setName} · {item.card.cardNumber}</p>
      <InventoryChanges before={item.before} after={item.after} delta={item.delta} />
    </li>)}
  </ul>;
}

export function InventoryPager({ pagination, onPage, disabled = false, label }: {
  pagination: InventoryPageInfo; onPage: (page: number) => void; disabled?: boolean; label: string;
}) {
  return <nav aria-label={label} className="my-3 flex flex-wrap items-center gap-3 text-sm">
    <button type="button" disabled={disabled || pagination.page <= 1} onClick={() => onPage(pagination.page - 1)} className="rounded bg-gray-800 px-3 py-2 disabled:opacity-40">Previous</button>
    <span>Page {pagination.page} of {pagination.totalPages} · {pagination.total} total</span>
    <button type="button" disabled={disabled || pagination.page >= pagination.totalPages} onClick={() => onPage(pagination.page + 1)} className="rounded bg-gray-800 px-3 py-2 disabled:opacity-40">Next</button>
  </nav>;
}

export function inventoryError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function uncertainMutation(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === undefined || status >= 500;
}
