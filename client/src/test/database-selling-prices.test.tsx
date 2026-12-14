import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DatabasePage from "../pages/DatabasePage";
import type { SellingPriceSettings } from "../utils/sellingPrices";

const api = vi.hoisted(() => ({
  user: null as { id: string; username: string } | null,
  previewPlayables: vi.fn(), importPlayables: vi.fn(), exportPlayables: vi.fn(),
  get: vi.fn(), setVisibility: vi.fn(), saveRules: vi.fn(), setPlayable: vi.fn(), clearPlayables: vi.fn(),
}));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: api.user, session: api.user ? session : null }) }));
vi.mock("../components/FilterBar", () => ({ default: () => null }));
vi.mock("../services/api", () => ({
  sellingPrices: api,
  cards: { list: async () => ({ cards: [
    { id: "one", name: "Mickey", color: "Amber", cardNumber: "1", rarity: "Common", foilTypes: ["None", "Silver"], prices: [{ variant: "Normal", marketPrice: 0.12 }] },
    { id: "two", name: "Minnie", color: "Amber", cardNumber: "2", rarity: "Common", foilTypes: ["None"], prices: [{ variant: "Normal", marketPrice: 2 }, { variant: "Other Foil", marketPrice: 3 }] },
  ], pagination: { totalPages: 1 } }) },
  inventory: { list: async () => [] },
  sync: { refreshStatus: async () => ({ status: "idle" }), pricesStatus: async () => ({ status: "idle" }) },
}));
const account = (id: string) => ({ id, username: id });
const newSession = (user: ReturnType<typeof account>, id: number) => ({ user, id, token: `fixture-${id}`, signal: new AbortController().signal, isCurrent: () => true });
let session: ReturnType<typeof newSession>;
const base: SellingPriceSettings = { show: false, currencyMode: "direct", fxRate: null, rules: [], playableCardIds: [], playableFamilyCount: 0 };
const toggle = () => screen.getByRole("checkbox", { name: "Show my selling prices" });
const page = () => <MemoryRouter><DatabasePage /></MemoryRouter>;
beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  api.user = account("alice");
  session = newSession(api.user, 1);
  api.get.mockResolvedValue(base);
  api.setVisibility.mockImplementation(async show => ({ show }));
  api.saveRules.mockImplementation(async settings => settings);
  api.setPlayable.mockImplementation(async (_, playable) => ({
    playableCardIds: playable ? ["one", "two"] : [], playableFamilyCount: playable ? 1 : 0,
  }));
  api.clearPlayables.mockResolvedValue({ playableCardIds: [], playableFamilyCount: 0 });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps guest browsing unchanged, including not calling private APIs", async () => {
  api.user = null;
  render(page());
  expect(await screen.findByText("$0.12")).toBeInTheDocument();
  expect(screen.queryByLabelText("Show my selling prices")).not.toBeInTheDocument();
  expect(api.get).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Playability")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Import Playables|Export Playables/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Star all printings/ })).not.toBeInTheDocument();
});

it("persists the toggle and never shows another account's previous state", async () => {
  const user = userEvent.setup();
  const view = render(page());
  await screen.findByRole("checkbox", { name: "Show my selling prices" });
  expect(toggle()).not.toBeChecked();
  await user.click(toggle());
  expect(api.setVisibility).toHaveBeenCalledWith(true, session, expect.any(AbortSignal));
  expect(toggle()).toBeChecked();
  expect(screen.getByText("US$0.12")).toBeInTheDocument();
  expect(screen.getByText("Other Foil: US$3.00 (not used for suggestions)")).toBeInTheDocument();
  expect(screen.getAllByText("No matching rule")).toHaveLength(2);
  expect(screen.getByText("Missing market quote")).toBeInTheDocument();
  api.get.mockResolvedValueOnce({ ...base, show: true });
  view.unmount();
  const remount = render(page());
  await screen.findByText("US$0.12");
  expect(toggle()).toBeChecked();
  let resolve: (value: SellingPriceSettings) => void = () => {};
  api.get.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  api.user = account("bob");
  session = newSession(api.user, 2);
  remount.rerender(page());
  expect(screen.queryByLabelText("Show my selling prices")).not.toBeInTheDocument();
  expect(screen.queryByText("No matching rule")).not.toBeInTheDocument();
  await act(async () => resolve(base));
  expect(toggle()).not.toBeChecked();
});

it("previews a draft preset, saves edited currency mode and reprices all related printings", async () => {
  api.get.mockResolvedValue({ ...base, show: true });
  localStorage.setItem("collectorRateQuote", JSON.stringify({ currency: "EUR", usdRate: 2, date: new Date().toISOString() }));
  const user = userEvent.setup();
  render(page());
  await user.click(await screen.findByRole("button", { name: "Edit selling price rules" }));
  await user.click(screen.getByRole("button", { name: "Load optional preset" }));
  const editor = screen.getByRole("form", { name: "Selling price rules" });
  expect(within(editor).getByText("S$0.50")).toBeInTheDocument();
  expect(api.saveRules).not.toHaveBeenCalled();
  await user.selectOptions(within(editor).getByLabelText("Currency mode"), "fx");
  await user.type(within(editor).getByLabelText("SGD per USD"), "1.25");
  await user.click(within(editor).getByRole("button", { name: "Save rules" }));
  expect(api.saveRules).toHaveBeenCalledWith(expect.objectContaining({ currencyMode: "fx", fxRate: 1.25, rules: expect.any(Array) }), session, expect.any(AbortSignal));
  expect(screen.getByText("US$0.12")).toBeInTheDocument();
  expect(screen.getByText("S$0.50")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Star all printings of Mickey/ }));
  expect(api.setPlayable).toHaveBeenCalledWith(["one"], true, session, expect.any(AbortSignal));
  expect(screen.getByText("S$3.50")).toBeInTheDocument();
  expect(screen.getByText(/1 Playable · 2 printings/)).toBeVisible();
  expect(screen.getAllByRole("button", { pressed: true, name: /Unstar all printings/ })).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: /Unstar all printings of Minnie/ }));
  expect(api.setPlayable).toHaveBeenLastCalledWith(["two"], false, session, expect.any(AbortSignal));
  expect(screen.queryByText("S$3.50")).not.toBeInTheDocument();
});

it("reorders and edits draft rules without changing the live grid until save", async () => {
  const general = { name: "General", rarity: null, finish: null, playable: null, multiplier: 3, minimumSgd: 0 };
  const common = { ...general, name: "Common only", rarity: "Common", multiplier: 4 };
  api.get.mockResolvedValue({ ...base, show: true, rules: [general, common] });
  const user = userEvent.setup();
  render(page());
  expect(await screen.findByText("S$0.36")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit selling price rules" }));
  const editor = within(screen.getByRole("form", { name: "Selling price rules" }));
  await user.click(editor.getByRole("button", { name: "Move rule 2 up" }));
  const first = within(editor.getByRole("group", { name: "Rule 1" }));
  expect(first.queryByLabelText("Name")).not.toBeInTheDocument();
  expect(first.queryByLabelText("Finish")).not.toBeInTheDocument();
  expect(first.getByLabelText("Rarity")).toHaveValue("Common");
  expect(editor.getByText("S$0.48")).toBeInTheDocument();
  expect(screen.getByText("S$0.36")).toBeInTheDocument();
  await user.click(editor.getByRole("button", { name: "Save rules" }));
  expect(api.saveRules).toHaveBeenCalledWith({ currencyMode: "direct", currencyCode: null, fxRate: null, rules: [{ rarity: "Common", playable: null, multiplier: 4, minimumSgd: 0 }, { rarity: null, playable: null, multiplier: 3, minimumSgd: 0 }] }, session, expect.any(AbortSignal));
  expect(screen.getByText("S$0.48")).toBeInTheDocument();
  expect(screen.queryByText("S$0.36")).not.toBeInTheDocument();
});

it("clears private state and cancels a pending write when the same account gets a new session", async () => {
  api.get.mockResolvedValueOnce({ ...base, show: true });
  let resolve!: (value: { show: boolean }) => void;
  api.setVisibility.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const user = userEvent.setup();
  const view = render(page());
  await user.click(await screen.findByRole("button", { name: "Edit selling price rules" }));
  await user.click(screen.getByRole("button", { name: "Load optional preset" }));
  await user.click(toggle());
  session = newSession(api.user!, 2);
  view.rerender(page());
  expect(screen.queryByRole("form", { name: "Selling price rules" })).not.toBeInTheDocument();
  expect(api.setVisibility.mock.calls[0][2].aborted).toBe(true);
  await act(async () => resolve({ show: true }));
  await screen.findByRole("checkbox", { name: "Show my selling prices" });
  expect(toggle()).not.toBeChecked();
});

it("rejects a fractional floor in the editor and renders a half-up preview", async () => {
  const user = userEvent.setup();
  render(page());
  await user.click(await screen.findByRole("button", { name: "Edit selling price rules" }));
  await user.click(screen.getByRole("button", { name: "Add rule" }));
  const editor = screen.getByRole("form", { name: "Selling price rules" });
  fireEvent.change(within(editor).getByLabelText("Multiplier"), { target: { value: "4.375" } });
  expect(within(editor).getByText("S$0.53")).toBeInTheDocument();
  fireEvent.change(within(editor).getByLabelText("Minimum cost"), { target: { value: "1.005" } });
  fireEvent.submit(editor);
  expect(within(editor).getByRole("alert")).toHaveTextContent(/whole cents/i);
  expect(api.saveRules).not.toHaveBeenCalled();
  expect(within(editor).queryByText("S$1.00")).not.toBeInTheDocument();
  fireEvent.change(within(editor).getByLabelText(/Minimum cost/), { target: { value: "1.010" } });
  await act(async () => { fireEvent.submit(editor); });
  expect(api.saveRules.mock.calls[0][0].rules[0].minimumSgd).toBe(1.01);
});

it("keeps the preferred currency as a secondary quote while selling prices are off", async () => {
  localStorage.setItem("collectorRateQuote", JSON.stringify({ currency: "EUR", usdRate: 2, date: new Date().toISOString() }));
  render(page());
  expect(await screen.findByText("US$0.12")).toBeInTheDocument();
  expect(screen.getByText(/EUR\s*0\.24/)).toBeInTheDocument();
  expect(screen.queryByText("Suggested SGD")).not.toBeInTheDocument();
});

it("keeps failed edits in the modal, then saves a converted suggestion", async () => {
  api.get.mockResolvedValue({ ...base, show: true });
  api.saveRules.mockRejectedValueOnce(new Error("Please retry"));
  const user = userEvent.setup();
  render(page());
  await user.click(await screen.findByRole("button", { name: "Edit selling price rules" }));
  const modal = within(screen.getByRole("dialog", { name: "Selling price rules" }));
  await user.click(modal.getByText("Add rule"));
  await user.selectOptions(modal.getByLabelText("Currency mode"), "custom");
  const minimum = modal.getByLabelText("Minimum cost");
  await user.type(modal.getByLabelText("Currency code"), "my");
  expect(minimum).toHaveAccessibleName("Minimum cost");
  await user.type(modal.getByLabelText("Currency code"), "r");
  expect(minimum).toHaveAccessibleName("Minimum MYR");
  await user.selectOptions(modal.getByLabelText("Currency mode"), "direct");
  expect(minimum).toHaveAccessibleName("Minimum cost");
  await user.selectOptions(modal.getByLabelText("Currency mode"), "custom");
  expect(minimum).toHaveAccessibleName("Minimum MYR");
  await user.click(modal.getByText("Save rules"));
  expect(api.saveRules).not.toHaveBeenCalled();
  await user.type(modal.getByLabelText("Conversion rate"), "4.5");
  expect(modal.getByText("MYR 0.54")).toBeVisible();
  await user.click(modal.getByText("Save rules"));
  expect(modal.getByRole("alert")).toHaveTextContent("Please retry");
  await user.click(modal.getByText("Save rules"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("MYR 0.54")).toBeVisible();
  expect(screen.getByText("US$0.12")).toBeVisible();
  expect(api.saveRules.mock.calls[1][0]).toMatchObject({currencyMode:"custom", currencyCode:"MYR", fxRate:4.5});
});

it("keeps legacy finish pricing intact when the draft is cancelled", async () => {
  api.get.mockResolvedValue({ ...base, show: true, rules: [
    { name: "Old foil rule", rarity: null, finish: "coldFoil", playable: null, multiplier: 2, minimumSgd: 0 },
  ] });
  const user = userEvent.setup();
  render(page());
  await user.click(await screen.findByRole("button", { name: "Edit selling price rules" }));
  const modal = within(screen.getByRole("dialog"));
  expect(modal.getByText(/previously finish-specific rules/)).toBeVisible();
  expect(modal.getByText("S$0.24")).toBeVisible();
  await user.click(modal.getByText("Cancel"));
  expect(api.saveRules).not.toHaveBeenCalled();
  expect(screen.queryByText("S$0.24")).not.toBeInTheDocument();
  expect(screen.queryByText("Old foil rule")).not.toBeInTheDocument();
});

it("confirms account-wide clearing with prices hidden and retains stars after failed writes", async () => {
  const user = userEvent.setup();
  api.get.mockResolvedValue({ ...base, playableCardIds: ["one", "two"], playableFamilyCount: 1 });
  render(page());
  const clear = await screen.findByRole("button", { name: "Clear all Playables" });
  expect(toggle()).not.toBeChecked();
  await user.selectOptions(screen.getByLabelText("Playability"), "yes");
  await user.click(clear);
  await user.click(screen.getByText("Cancel"));
  expect(api.clearPlayables).not.toHaveBeenCalled();
  api.clearPlayables.mockRejectedValueOnce(new Error("Try again"));
  await user.click(clear);
  const dialog = within(screen.getByRole("dialog", { name: "Clear all Playables?" }));
  expect(dialog.getByText("1 Playable · 2 printings")).toBeVisible();
  await user.click(dialog.getByText("Clear all stars"));
  expect(dialog.getByRole("alert")).toHaveTextContent("Try again");
  expect(screen.getAllByRole("button", { name: /Unstar all/ })).toHaveLength(2);
  await user.click(dialog.getByText("Clear all stars"));
  expect(api.clearPlayables).toHaveBeenCalledWith(session, expect.any(AbortSignal));
  expect(clear).toBeDisabled();
  expect(screen.getByLabelText("Playability")).toHaveValue("");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getAllByRole("button", { name: /Star all/ })).toHaveLength(2);
  expect(api.saveRules).not.toHaveBeenCalled();
});

const snow = { title: "Elsa - Snow Queen", printings: 2, starred: false };
const song = { title: "Let It Go", printings: 1, starred: true };
const plan = { matches: [snow, song], removed: [], duplicates: 1, issues: [], revision: "reviewed" };
const withStar = { ...base, playableCardIds: ["one"], playableFamilyCount: 1 };

async function openImport(text: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Import Playables" }));
  const modal = within(screen.getByRole("dialog", { name: "Import Playables" }));
  expect(modal.getByText("Preview list")).toBeDisabled();
  fireEvent.change(modal.getByLabelText("Decklist"), { target: { value: text } });
  return { user, modal };
}

it("reviews suggestions and skips unmatched lines before adding a family", async () => {
  api.get.mockResolvedValue(withStar);
  const typo = { line: 1, input: "4 Elsa", reason: "ambiguous", suggestions: [snow.title] };
  const unknown = { line: 2, input: "Deck", reason: "unknown", suggestions: [] };
  api.previewPlayables.mockResolvedValueOnce({ ...plan, matches: [song], issues: [typo, unknown] })
    .mockResolvedValueOnce({ ...plan, issues: [unknown] }).mockResolvedValueOnce(plan);
  api.importPlayables.mockResolvedValue({ playableFamilyCount: 2, playableCardIds: ["one", "two", "three"] });
  render(page());
  const { user, modal } = await openImport("4 Elsa\nDeck\n2x Let It Go\nLet It Go");
  expect(modal.getByLabelText("Import mode")).toHaveValue("add");
  await user.click(modal.getByText("Preview list"));
  expect(modal.getByText(/Multiple versions/)).toBeVisible();
  expect(modal.getByText("Already starred")).toBeVisible();
  await user.click(modal.getByRole("button", { name: snow.title }));
  expect(modal.getByRole("button", { name: "Add 1 Playable" })).toBeDisabled();
  await user.click(modal.getByRole("button", { name: "Skip line 2" }));
  expect(modal.getByText(/1 duplicate ignored/)).toBeVisible();
  expect(api.importPlayables).not.toHaveBeenCalled();
  await user.click(modal.getByRole("button", { name: "Add 1 Playable" }));
  expect(api.importPlayables).toHaveBeenCalledWith({
    text: "Elsa - Snow Queen\n\n2x Let It Go\nLet It Go", mode: "add", revision: "reviewed", confirmReplace: false,
  }, session, expect.any(AbortSignal));
  expect(screen.getByText("Added 1 Playable · 2 printings.")).toBeVisible();
  expect(screen.getByText(/2 Playables · 3 printings/)).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("only counts existing stars for removal and supports editing a preview", async () => {
  api.get.mockResolvedValue(withStar);
  api.previewPlayables.mockResolvedValueOnce({ ...plan, matches: [snow] }).mockResolvedValueOnce(plan);
  api.importPlayables.mockResolvedValue({ playableFamilyCount: 0, playableCardIds: [] });
  render(page());
  const { user, modal } = await openImport(snow.title);
  await user.selectOptions(modal.getByLabelText("Import mode"), "remove");
  await user.click(modal.getByText("Preview list"));
  expect(modal.getByText("No changes needed.")).toBeVisible();
  expect(modal.getByText("Remove 0 Playables")).toBeDisabled();
  await user.click(modal.getByText("Edit list"));
  expect(modal.getByLabelText("Decklist")).toHaveValue(snow.title);
  fireEvent.change(modal.getByLabelText("Decklist"), { target: { value: snow.title + "\nLet It Go" } });
  await user.click(modal.getByText("Preview list"));
  expect(modal.getByText("Not starred")).toBeVisible();
  await user.click(modal.getByRole("button", { name: "Remove 1 Playable" }));
  expect(api.importPlayables.mock.calls[0][0].mode).toBe("remove");
  expect(screen.getByText("Removed 1 Playable · 1 printing.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Export Playables" })).toBeDisabled();
});

it("requires confirmation to replace and preserves the draft when the preview expires", async () => {
  api.get.mockResolvedValue(withStar);
  api.previewPlayables.mockResolvedValue({ ...plan, matches: [snow], removed: [song] });
  api.importPlayables.mockRejectedValueOnce(new Error("Preview the list again."))
    .mockResolvedValueOnce({ playableFamilyCount: 1, playableCardIds: ["one", "two"] });
  render(page());
  const { user, modal } = await openImport(snow.title);
  await user.selectOptions(modal.getByLabelText("Import mode"), "replace");
  await user.click(modal.getByText("Preview list"));
  await user.click(modal.getByText("1 Playable to remove"));
  expect(modal.getByText(/Let It Go/)).toBeVisible();
  await user.click(modal.getByRole("button", { name: "Replace all" }));
  await user.click(modal.getByText("Back"));
  expect(api.importPlayables).not.toHaveBeenCalled();
  await user.click(modal.getByRole("button", { name: "Replace all" }));
  await user.click(modal.getByText("Confirm replacement"));
  expect(modal.getByRole("alert")).toHaveTextContent("Preview the list again.");
  expect(modal.getByLabelText("Decklist")).toHaveValue(snow.title);
  expect(api.clearPlayables).not.toHaveBeenCalled();
  await user.click(modal.getByText("Preview list"));
  await user.click(modal.getByRole("button", { name: "Replace all" }));
  await user.click(modal.getByText("Confirm replacement"));
  expect(api.importPlayables.mock.calls[1][0].confirmReplace).toBe(true);
  expect(screen.getByText(/Replaced Playables/)).toBeVisible();
});

it("handles invalid uploads and cancels a pending preview on account switch", async () => {
  api.previewPlayables.mockImplementation(() => new Promise(() => {}));
  const view = render(page());
  const { user, modal } = await openImport("");
  const file = modal.getByLabelText("Upload .txt");
  await user.upload(file, new File(["x".repeat(256 * 1024 + 1)], "too-big.txt"));
  expect(modal.getByRole("alert")).toHaveTextContent("256 KB");
  const deck = Object.assign(new File(["list"], "list.txt"), { text: async () => "4x Let It Go" });
  await user.upload(file, deck);
  expect(modal.getByLabelText("Decklist")).toHaveValue("4x Let It Go");
  await user.click(modal.getByText("Preview list"));
  const signal = api.previewPlayables.mock.calls[0][3];
  expect(modal.getByLabelText("Close dialog")).toBeDisabled();
  api.user = account("bob");
  session = newSession(api.user, 2);
  view.rerender(page());
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(api.importPlayables).not.toHaveBeenCalled();
});

it("discards a cancelled list and handles an empty export after other stars change", async () => {
  api.get.mockResolvedValue(withStar);
  api.exportPlayables.mockResolvedValue({ text: "" });
  render(page());
  const { user, modal } = await openImport(snow.title);
  await user.click(modal.getByText("Cancel"));
  await user.click(screen.getByText("Import Playables"));
  expect(screen.getByLabelText("Decklist")).toHaveValue("");
  await user.click(screen.getByLabelText("Close dialog"));
  expect(api.importPlayables).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Export Playables" }));
  expect(screen.getByRole("alert")).toHaveTextContent("There are no Playables to export.");
});
