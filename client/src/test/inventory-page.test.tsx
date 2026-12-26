import { MemoryRouter } from "react-router-dom";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InventoryPage from "../pages/InventoryPage";
import { inventory, cards } from "../services/api";
import { operation, preview, item, historyCard } from "./inventory-history.fixtures";
import type { Card, InventoryEntry, InventoryStats } from "../types";

vi.mock("../components/FilterBar", () => ({
  default: ({ onChange }: { filters: Record<string, string>; onChange: (filters: Record<string, string>) => void }) => (
    <button type="button" onClick={() => onChange({ search: "mickey" })}>
      Mock filters
    </button>
  ),
}));

vi.mock("../services/api", () => ({
  inventory: {
    list: vi.fn(),
    exportCsv: vi.fn(),
    stats: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),

    activity: vi.fn(),
    activityDetail: vi.fn(),
    undo: vi.fn(),
    createPreview: vi.fn(),
    preview: vi.fn(),
    commitPreview: vi.fn(),
  },
  cards: { get: vi.fn(), priceHistory: vi.fn() },
}));

function makeCard(overrides: Partial<Card> = {}): Card {
  return {
    id: "card_1",
    externalId: 1,
    tcgPlayerId: 12345,
    cardTraderUrl: null,
    cardmarketUrl: null,
    name: "Mickey Mouse",
    subtitle: "Brave Little Tailor",
    character: "Mickey Mouse",
    types: ["Hero"],
    cardType: "Character",
    color: "Amber",
    setCode: "SET1",
    setName: "The First Chapter",
    rarity: "Legendary",
    inkCost: 8,
    inkable: true,
    strength: 5,
    willpower: 5,
    lore: 4,
    abilities: "Evasive",
    cardNumber: "1/204 • EN • 1",
    foilTypes: ["None", "Silver"],
    imageUrl: "https://img.example/card.jpg",
    prices: [{ variant: "Normal", lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: 4, updatedAt: "2026-01-01T00:00:00Z" }],
    ...overrides,
  };
}

function makeInventoryEntry(overrides: Partial<InventoryEntry> = {}): InventoryEntry {
  const card = overrides.card ?? makeCard();
  return {
    id: "entry_1",
    userId: "user_1",
    cardId: card.id,
    card,
    quantity: 1,
    foilQuantity: 2,
    holofoilQuantity: 0,
    ...overrides,
  };
}

const stats: InventoryStats = {
  totalUnique: 1,
  totalCards: 3,
  totalValue: 12,
  missingPriceCount: 0,
  setBreakdown: [{ setName: "The First Chapter", owned: 1, total: 204 }],
};

describe("InventoryPage", () => {
  beforeEach(() => {
    localStorage.setItem("inventoryViewMode", "rows");
    vi.mocked(inventory.list).mockReset();
    vi.mocked(inventory.stats).mockReset();
    vi.mocked(inventory.update).mockReset();
    vi.mocked(inventory.remove).mockReset();

  });

  it("retains checked printings across filters and retries a failed download without exporting other cards", async () => {
    const user = userEvent.setup();
    const mickey = makeInventoryEntry();
    const tiana = makeInventoryEntry({ id: "entry_2", card: makeCard({ id: "tiana", name: "Tiana", subtitle: "Party Hostess" }) });
    vi.mocked(inventory.list).mockResolvedValueOnce([mickey, tiana]).mockResolvedValueOnce([mickey]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.exportCsv).mockRejectedValueOnce(new Error("Download unavailable"))
      .mockResolvedValue(new Blob(["csv"], { type: "text/csv" }));
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const url = vi.fn(() => "blob:test");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = url;
      static revokeObjectURL = revoke;
    });
    try {
      render(<MemoryRouter><InventoryPage /></MemoryRouter>);
      await user.click(await screen.findByRole("button", { name: "CSV" }));
      await user.click(screen.getByRole("checkbox", { name: /Select Tiana/ }));
      expect(screen.getByRole("checkbox", { name: "Select all shown" })).toBePartiallyChecked();
      await user.click(screen.getByRole("button", { name: "Mock filters" }));
      const allShown = screen.getByRole("checkbox", { name: "Select all shown" });
      await user.click(allShown);
      expect(screen.getByRole("button", { name: "Export selected (2)" })).toBeEnabled();
      await user.click(allShown);
      await user.click(screen.getByRole("button", { name: "Export selected (1)" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Download unavailable");
      expect(inventory.exportCsv).toHaveBeenLastCalledWith(["tiana"]);
      expect(download).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Export filtered (1)" }));
      expect(inventory.exportCsv).toHaveBeenLastCalledWith([mickey.cardId]);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(download.mock.instances[0]).toHaveProperty("download", "lorcana_selection.csv");
      await user.click(screen.getByRole("button", { name: "Clear selection" }));
      expect(screen.getByRole("button", { name: "Export selected (0)" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Export all" }));
      expect(download.mock.instances[1]).toHaveProperty("download", "lorcana_collection.csv");
      await waitFor(() => expect(revoke).toHaveBeenCalledTimes(2));
      await user.click(screen.getByRole("button", { name: "CSV" }));
      expect(screen.queryByRole("checkbox", { name: "Select all shown" })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens private Activity from its URL and explains forward-only recording", async () => {
    vi.mocked(inventory.list).mockResolvedValue([]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.activity).mockResolvedValue({ operations: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, recordingStartedAt: null, currentRevision: 0 });
    render(<MemoryRouter initialEntries={["/inventory?tab=activity"]}><InventoryPage /></MemoryRouter>);
    expect(await screen.findByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText(/Activity is recorded from this update onward/)).toBeVisible();
  });

  it("shows manual edit failures rather than silently losing the edit", async () => {
    vi.mocked(inventory.list).mockResolvedValue([makeInventoryEntry()]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.update).mockRejectedValue(new Error("Listed copies cannot be removed"));
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await userEvent.click(await screen.findByRole("button", { name: /Mickey Mouse/i }));
    await userEvent.click(screen.getByRole("button", { name: /add normal card/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Listed copies cannot be removed");
  });

  it("reviews server full-collection wipe counts even while collection is filtered, then reloads", async () => {
    vi.mocked(inventory.list).mockResolvedValue([makeInventoryEntry()]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.createPreview).mockResolvedValue({ ...preview, action: "WIPE" });
    vi.mocked(inventory.commitPreview).mockResolvedValue({ operation, replayed: false, changedCards: 200, removedCounts: preview.removedCounts });
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    await screen.findByRole("button", { name: /Mickey Mouse/i });
    await userEvent.click(screen.getByRole("button", { name: "Mock filters" }));
    await userEvent.click(screen.getByRole("button", { name: "Wipe" }));
    expect(await screen.findByText("200 affected cards")).toBeVisible();
    expect(inventory.createPreview).toHaveBeenCalledWith("WIPE");
    expect(inventory.commitPreview).not.toHaveBeenCalled();
    const calls = vi.mocked(inventory.list).mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Confirm wipe" }));
    expect(await screen.findByText(/Bulk action completed/)).toBeVisible();
    expect(inventory.commitPreview).toHaveBeenCalledWith("preview-1");
    await waitFor(() => expect(inventory.list).toHaveBeenCalledTimes(calls + 1));
    expect(inventory.list).toHaveBeenLastCalledWith({ search: "mickey" });
  });

  it("fetches the full card for the real existing popup from Activity", async () => {
    vi.mocked(inventory.list).mockResolvedValue([]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.activity).mockResolvedValue({ operations: [operation], pagination: preview.pagination, recordingStartedAt: null, currentRevision: 3 });
    vi.mocked(inventory.activityDetail).mockResolvedValue({ operation, items: [item], pagination: preview.pagination });
    vi.mocked(cards.get).mockResolvedValue(historyCard);
    vi.mocked(cards.priceHistory).mockRejectedValue(new Error("No history"));
    render(<MemoryRouter initialEntries={["/inventory?tab=activity"]}><InventoryPage /></MemoryRouter>);
    await userEvent.click(await screen.findByRole("button", { name: "Show card changes" }));
    await userEvent.click(await screen.findByRole("button", { name: "Elsa — Spirit" }));
    expect(await screen.findByRole("heading", { name: "Elsa" })).toBeVisible();
    expect(cards.get).toHaveBeenCalledWith("history-card");
    expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
  });

  it("updates edited row state from the API response without reloading the inventory list", async () => {
    const originalEntry = makeInventoryEntry();
    const updatedEntry = makeInventoryEntry({ quantity: 2 });
    vi.mocked(inventory.list).mockResolvedValue([originalEntry]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.update).mockResolvedValue(updatedEntry);

    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>
    );

    await screen.findByRole("button", { name: /Mickey Mouse/i });
    await waitFor(() => expect(inventory.list).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: /Mickey Mouse/i }));
    expect(screen.getByText("Remove from collection")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /add normal card/i }));

    await waitFor(() => expect(screen.getByText("2x normal")).toBeInTheDocument());
    expect(screen.getByText("4x")).toBeInTheDocument();
    expect(screen.getByText("Remove from collection")).toBeInTheDocument();
    expect(inventory.update).toHaveBeenCalledWith("entry_1", { quantity: 2 });
    expect(inventory.list).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });
  it.each(["rows", "grid"] as const)("saves an exact inventory quantity in %s view", async (mode) => {
    localStorage.setItem("inventoryViewMode", mode);
    vi.mocked(inventory.list).mockResolvedValue([makeInventoryEntry()]);
    vi.mocked(inventory.stats).mockResolvedValue(stats);
    vi.mocked(inventory.update).mockResolvedValue(makeInventoryEntry({ foilQuantity: 25 }));
    render(<MemoryRouter><InventoryPage /></MemoryRouter>);
    if (mode === "rows") await userEvent.click(await screen.findByRole("button", { name: /Mickey Mouse/i }));
    const input = await screen.findByRole("textbox", { name: "Foil quantity" });
    await userEvent.clear(input);
    await userEvent.type(input, "25{Enter}");
    await waitFor(() => expect(input).toHaveValue("25"));
    expect(inventory.update).toHaveBeenCalledWith("entry_1", {
      quantity: 1, foilQuantity: 25, holofoilQuantity: 0,
    });
    expect(inventory.update).toHaveBeenCalledTimes(1);
  });

});
