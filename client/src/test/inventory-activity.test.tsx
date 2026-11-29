import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import InventoryActivity from "../components/inventory/InventoryActivity";
import { inventory } from "../services/api";
import { operation, item, pagination } from "./inventory-history.fixtures";
import type { InventoryOperation } from "../types/inventoryHistory";

vi.mock("../services/api", () => ({ inventory: { activity: vi.fn(), activityDetail: vi.fn(), undo: vi.fn() } }));
const response = { operations: [operation], pagination: { ...pagination, limit: 20 }, currentRevision: 3, recordingStartedAt: "2026-11-29T12:00:00Z" };
function Location() { return <output aria-label="URL">{useLocation().search}</output>; }
function setup(operations: InventoryOperation[] = [operation], initial = "/inventory?tab=activity&card=keep") {
  vi.mocked(inventory.activity).mockResolvedValue({ ...response, operations });
  const onCard = vi.fn(), onChanged = vi.fn();
  render(<MemoryRouter initialEntries={[initial]}><Location /><InventoryActivity onCard={onCard} onChanged={onChanged} /></MemoryRouter>);
  return { onCard, onChanged };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(inventory.activityDetail).mockResolvedValue({ operation, items: [item], pagination });
  vi.mocked(inventory.undo).mockResolvedValue({ operation: { ...operation, type: "UNDO", undoOfId: operation.id, undoable: false }, replayed: false });
});

describe("InventoryActivity", () => {
  it("renders actor, time, grouped variant totals and paginated expandable card changes", async () => {
    const { onCard } = setup();
    expect(await screen.findByText("TRIM · 2 cards")).toBeVisible();
    expect(screen.getByText("You · MANUAL")).toBeVisible();
    expect(document.querySelector('time')?.dateTime).toBe(operation.createdAt);
    expect(screen.getByText("Normal: -4")).toBeVisible();
    expect(screen.getByText("Foil: -2")).toBeVisible();
    expect(screen.getByText("Holofoil: -1")).toBeVisible();
    expect(inventory.activityDetail).not.toHaveBeenCalled();
    const expand = screen.getByRole("button", { name: "Show card changes" });
    await userEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(await screen.findByRole("button", { name: "Elsa — Spirit" }));
    expect(onCard).toHaveBeenCalledWith("history-card");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Operation cards" })).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(inventory.activityDetail).toHaveBeenLastCalledWith("operation-1", 2));
    await userEvent.click(screen.getByRole("button", { name: "Hide card changes" }));
    expect(screen.queryByRole("button", { name: "Elsa — Spirit" })).not.toBeInTheDocument();
  });

  it("sends type/source/card/date filters, resets page and preserves tab/card URL state", async () => {
    setup();
    await screen.findByText("TRIM · 2 cards");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Activity pages" })).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(inventory.activity).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    await userEvent.selectOptions(screen.getByLabelText("Activity type"), "WIPE");
    await userEvent.selectOptions(screen.getByLabelText("Activity source"), "MANUAL");
    fireEvent.change(screen.getByLabelText("Card search"), { target: { value: "Elsa" } });
    fireEvent.change(screen.getByLabelText("From (UTC)"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("To (UTC)"), { target: { value: "2026-11-29" } });
    await waitFor(() => expect(inventory.activity).toHaveBeenLastCalledWith({ type: "WIPE", source: "MANUAL", search: "Elsa", from: "2026-01-01", to: "2026-11-29", page: 1, limit: 20 }));
    expect(screen.getByLabelText("URL")).toHaveTextContent("tab=activity&card=keep");
    expect(screen.getByLabelText("URL")).not.toHaveTextContent("activityPage=2");
    fireEvent.change(screen.getByLabelText("Card search"), { target: { value: "" } });
    expect(screen.getByLabelText("URL")).not.toHaveTextContent("activitySearch=");
  });

  it("links completed transactions but never enables undo for trades, inverse or stale history", async () => {
    setup([
      { ...operation, id: "sale", type: "SALE", source: "MARKETPLACE", transactionId: "transaction-9", undoable: false, undoBlockedReason: "Completed trades cannot be undone" },
      { ...operation, id: "inverse", type: "UNDO", undoOfId: operation.id, undoable: false },
      { ...operation, id: "stale", revision: 2, undoable: false, undoBlockedReason: "A newer change exists" },
    ]);
    const link = await screen.findByRole("link", { name: "View transaction transaction-9" });
    expect(link).toHaveAttribute("href", "/marketplace/transactions");
    for (const button of screen.getAllByRole("button", { name: "Undo" })) expect(button).toBeDisabled();
    expect(screen.getByText("Completed trades cannot be undone")).toBeVisible();
    expect(screen.getByText("A newer change exists")).toBeVisible();
  });

  it("confirms and submits one undo, locks duplicate clicks and refreshes history/inventory", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof inventory.undo>>) => void;
    vi.mocked(inventory.undo).mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { onChanged } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const dialog = screen.getByRole("dialog", { name: "Undo inventory change?" });
    expect(dialog).toHaveFocus();
    expect(inventory.undo).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Confirm undo" });
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(inventory.undo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await act(async () => resolve({ operation: { ...operation, type: "UNDO" }, replayed: false }));
    expect(await screen.findByText(/Undo completed/)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
    expect(inventory.activity).toHaveBeenCalledTimes(2);
  });

  it("retains the undo target after unknown transport failure and retries the same operation", async () => {
    vi.mocked(inventory.undo).mockRejectedValueOnce(new Error("Lost response"));
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome unknown");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Retry same undo" }));
    expect(await screen.findByText(/Undo completed/)).toBeVisible();
    expect(inventory.undo).toHaveBeenNthCalledWith(1, "operation-1");
    expect(inventory.undo).toHaveBeenNthCalledWith(2, "operation-1");
  });

  it("shows known undo conflicts and disables stale retry without asserting rollback", async () => {
    vi.mocked(inventory.undo).mockRejectedValue(Object.assign(new Error("Newer inventory change"), { status: 409 }));
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Newer inventory change");
    expect(screen.getByRole("button", { name: "Confirm undo" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("allows cancellation without a write and supports details error retry", async () => {
    vi.mocked(inventory.activityDetail).mockRejectedValueOnce(new Error("Details offline"));
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(inventory.undo).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Show card changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Details offline");
    await userEvent.click(screen.getByRole("button", { name: "Retry details" }));
    expect(await screen.findByRole("button", { name: "Elsa — Spirit" })).toBeVisible();
  });

  it("renders loading, server validation error, refresh and empty/out-of-range totals", async () => {
    setup([]);
    vi.mocked(inventory.activity).mockRejectedValueOnce(new Error("Invalid date range"));
    expect(screen.getByText("Loading activity…")).toBeVisible();
    await screen.findByText("No activity matches these filters.");
    await userEvent.click(screen.getByRole("button", { name: "Refresh Activity" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid date range");
    await userEvent.click(screen.getByRole("button", { name: "Refresh Activity" }));
    expect(await screen.findByText("No activity matches these filters.")).toBeVisible();
    expect(screen.getByText("Page 1 of 2 · 2 total")).toBeVisible();
  });
});
