import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BulkInventoryPreview from "../components/inventory/BulkInventoryPreview";
import { inventory } from "../services/api";
import { operation, preview, item } from "./inventory-history.fixtures";

vi.mock("../services/api", () => ({ inventory: { createPreview: vi.fn(), preview: vi.fn(), commitPreview: vi.fn() } }));
async function readyConfirm() {
  const button = screen.getByRole("button", { name: "Confirm Remove Extras" });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}
function setup(action: "TRIM" | "WIPE" = "TRIM", onCommitted = vi.fn()) {
  const onClose = vi.fn();
  render(<BulkInventoryPreview action={action} onClose={onClose} onCommitted={onCommitted} />);
  return { onClose, onCommitted };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(inventory.createPreview).mockResolvedValue(preview);
  vi.mocked(inventory.preview).mockResolvedValue({ ...preview, pagination: { ...preview.pagination, page: 2 }, items: [{ ...item, id: "item-2", card: { ...item.card, name: "Mickey" } }] });
  vi.mocked(inventory.commitPreview).mockResolvedValue({ operation, changedCards: 200, removedCounts: preview.removedCounts, replayed: false });
});

describe("BulkInventoryPreview", () => {
  it("uses server full-collection counts and pages item details without creating another preview", async () => {
    setup("WIPE");
    const dialog = screen.getByRole("dialog", { name: "Wipe entire collection?" });
    expect(dialog).toHaveFocus();
    expect(await screen.findByText("200 affected cards")).toBeVisible();
    expect(inventory.createPreview).toHaveBeenCalledWith("WIPE");
    expect(screen.getByText("Normal: 90")).toBeVisible();
    expect(screen.getByText("Foil: 40")).toBeVisible();
    expect(screen.getByText("Holofoil: 20")).toBeVisible();
    await userEvent.click(within(screen.getByRole("navigation", { name: "Preview cards" })).getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Mickey/)).toBeVisible();
    expect(inventory.preview).toHaveBeenCalledWith("preview-1", 2);
    expect(inventory.createPreview).toHaveBeenCalledTimes(1);
  });

  it("blocks unsafe previews and allows an explicit refresh after commitments change", async () => {
    vi.mocked(inventory.createPreview).mockResolvedValueOnce({ ...preview, canExecute: false, blockedReason: "Listed copies are protected" });
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Listed copies are protected");
    expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toBeEnabled());
    expect(inventory.commitPreview).not.toHaveBeenCalled();
  });

  it("disables expired previews and requires refreshed review", async () => {
    vi.mocked(inventory.createPreview).mockResolvedValueOnce({ ...preview, expiresAt: "2000-01-01T00:00:00Z" });
    setup();
    expect(await screen.findByText(/Preview expired/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await waitFor(() => expect(screen.queryByText(/Preview expired/)).not.toBeInTheDocument());
  });

  it("commits once, locks duplicate submits and close while pending, reloads after success", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof inventory.commitPreview>>) => void;
    vi.mocked(inventory.commitPreview).mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { onClose, onCommitted } = setup();
    await screen.findByText("200 affected cards");
    const confirm = screen.getByRole("button", { name: "Confirm Remove Extras" });
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(inventory.commitPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => resolve({ operation, replayed: false, changedCards: 200, removedCounts: preview.removedCounts }));
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Bulk action completed/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("retains preview identity on unknown transport outcome and retries that same ID", async () => {
    vi.mocked(inventory.commitPreview).mockRejectedValueOnce(new TypeError("Network interrupted"));
    const { onClose, onCommitted } = setup();
    await userEvent.click(await readyConfirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome unknown");
    expect(screen.queryByRole("button", { name: "Refresh preview" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Retry same preview" }));
    expect(await screen.findByText(/Bulk action completed/)).toBeVisible();
    expect(inventory.commitPreview).toHaveBeenNthCalledWith(1, "preview-1");
    expect(inventory.commitPreview).toHaveBeenNthCalledWith(2, "preview-1");
    expect(inventory.createPreview).toHaveBeenCalledTimes(1);
    expect(onCommitted).toHaveBeenCalledOnce();
  });

  it("reconciles an already committed preview without another write", async () => {
    vi.mocked(inventory.commitPreview).mockRejectedValueOnce(Object.assign(new Error("Server interrupted"), { status: 503 }));
    vi.mocked(inventory.preview).mockResolvedValue({ ...preview, committed: true, committedOperationId: operation.id });
    const { onCommitted } = setup();
    await userEvent.click(await readyConfirm());
    await userEvent.click(await screen.findByRole("button", { name: "Reconcile outcome" }));
    expect(await screen.findByText(/Bulk action completed/)).toBeVisible();
    expect(inventory.commitPreview).toHaveBeenCalledTimes(1);
    expect(onCommitted).toHaveBeenCalledOnce();
  });

  it("keeps unresolved reconciliation on the same ID", async () => {
    vi.mocked(inventory.commitPreview).mockRejectedValueOnce(new Error("Lost response"));
    vi.mocked(inventory.preview).mockResolvedValue(preview);
    setup();
    await userEvent.click(await readyConfirm());
    await userEvent.click(await screen.findByRole("button", { name: "Reconcile outcome" }));
    expect(await screen.findByRole("button", { name: "Retry same preview" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(inventory.createPreview).toHaveBeenCalledTimes(1);
  });

  it("requires explicit new preview after a known stale 409 rejection", async () => {
    vi.mocked(inventory.commitPreview).mockRejectedValueOnce(Object.assign(new Error("Inventory changed; refresh preview"), { status: 409 }));
    vi.mocked(inventory.createPreview).mockResolvedValueOnce(preview).mockResolvedValueOnce({ ...preview, id: "preview-2" });
    setup();
    await userEvent.click(await readyConfirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("Inventory changed");
    expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Confirm Remove Extras" }));
    expect(inventory.commitPreview).toHaveBeenLastCalledWith("preview-2");
  });

  it("renders creation and paging errors with retry and does not mutate", async () => {
    vi.mocked(inventory.createPreview).mockRejectedValueOnce(new Error("Preview unavailable"));
    vi.mocked(inventory.preview).mockRejectedValueOnce(new Error("Page unavailable"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Preview unavailable");
    await userEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await screen.findByText("200 affected cards");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Preview cards" })).getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Page unavailable");
    expect(inventory.commitPreview).not.toHaveBeenCalled();
  });

  it("restores focus and supports Escape/cancel before a mutation", async () => {
    const trigger = document.createElement("button"); document.body.append(trigger); trigger.focus();
    const { unmount } = render(<BulkInventoryPreview action="TRIM" onClose={vi.fn()} onCommitted={vi.fn()} />);
    await screen.findByText("200 affected cards");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Confirm Remove Extras" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Close dialog" })).toHaveFocus();
    unmount(); expect(trigger).toHaveFocus(); trigger.remove();
  });

  it("does not claim inventory refresh succeeded when post-commit reload fails", async () => {
    setup("TRIM", vi.fn().mockRejectedValue(new Error("Stats offline")));
    await userEvent.click(await readyConfirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("Action completed, but refresh failed: Stats offline");
    expect(screen.queryByText(/Inventory and stats refreshed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry same preview" })).not.toBeInTheDocument();
  });
});
