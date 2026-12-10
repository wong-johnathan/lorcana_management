import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PriceMoversPage from "../pages/PriceMoversPage";

const { priceMoversMock, priceHistoryMock, filtersMock } = vi.hoisted(() => ({
  priceMoversMock: vi.fn(),
  priceHistoryMock: vi.fn(),
  filtersMock: vi.fn(),
}));

vi.mock("../services/api", () => ({
  cards: {
    priceMovers: priceMoversMock,
    priceHistory: priceHistoryMock,
    filters: filtersMock,
  },
}));

const card = {
  id: "card_gain",
  externalId: 1,
  tcgPlayerId: 100,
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
  prices: [],
};

const response = {
  window: "24h",
  type: "gainers",
  variant: "all",
  rarity: "all",
  field: "marketPrice",
  currency: "USD",
  currentSourceUpdatedAt: "2026-09-30T20:05:42.000Z",
  previousSourceUpdatedAt: "2026-09-29T20:05:42.000Z",
  filters: { minPrevPrice: null, minCurrentPrice: null, minChangePercent: null },
  items: [
    {
      card,
      variant: "Normal",
      currentPrice: 10,
      previousPrice: 5,
      changeAmount: 5,
      changePercent: 100,
    },
  ],
};

function LocationProbe() {
  const location = useLocation();
  return <><span data-testid="location">{location.search}</span><span data-testid="pathname">{location.pathname}</span></>;
}

function renderPage(initialEntry = "/market-movers") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <PriceMoversPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("PriceMoversPage", () => {
  beforeEach(() => {
    filtersMock.mockReset();
    filtersMock.mockResolvedValue({ sets: ["Wilds Unknown", "Hyperia City", "Attack of the Vine"] });
    priceMoversMock.mockReset();
    priceMoversMock.mockResolvedValue(response);
    priceHistoryMock.mockReset();
    priceHistoryMock.mockResolvedValue({
      cardId: card.id,
      variant: "Normal",
      field: "marketPrice",
      currency: "USD",
      rangeDays: 90,
      points: [],
      summary: { current: null, previous: null, low: null, high: null, changeAmount: null, changePercent: null },
      emptyReason: "NO_HISTORY",
    });
  });

  it("loads catalog sets and preserves filters when selecting or clearing a set", async () => {
    renderPage("/market-movers?rarity=Enchanted");
    const option = await screen.findByRole("option", { name: "Wilds Unknown" });
    expect(option).toBeInTheDocument();
    const select = screen.getByLabelText("Set");
    expect(select).toHaveValue("all");
    expect(screen.getByRole("option", { name: "Hyperia City" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Attack of the Vine" })).toBeInTheDocument();
    await userEvent.selectOptions(select, "Wilds Unknown");
    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith(expect.objectContaining({ set: "Wilds Unknown", rarity: "Enchanted" })));
    expect(new URLSearchParams(screen.getByTestId("location").textContent ?? "").get("set")).toBe("Wilds Unknown");
    await userEvent.selectOptions(select, "all");
    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith(expect.not.objectContaining({ set: expect.anything() })));
    expect(screen.getByTestId("location")).toHaveTextContent("?rarity=Enchanted");
  });

  it("renders phase-one global price movers and reloads when controls change", async () => {
    render(<PriceMoversPage />, { wrapper: MemoryRouter });

    expect(await screen.findByRole("heading", { name: "Price Movers" })).toBeInTheDocument();
    await waitFor(() => expect(priceMoversMock).toHaveBeenCalledWith({ window: "24h", type: "gainers", variant: "all", rarity: "all", field: "marketPrice", limit: 50 }));
    expect(screen.getByText("Mickey Mouse")).toBeInTheDocument();
    expect(screen.getByText("+$5.00 / +100.00%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^view mickey mouse$/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /view mickey mouse/i })).not.toBeInTheDocument();

    priceMoversMock.mockResolvedValueOnce({ ...response, variant: "all", rarity: "Enchanted" });
    await userEvent.selectOptions(screen.getByLabelText("Rarity"), "Enchanted");
    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith({ window: "24h", type: "gainers", variant: "all", rarity: "Enchanted", field: "marketPrice", limit: 50 }));

    priceMoversMock.mockResolvedValueOnce({ ...response, type: "losers", rarity: "Enchanted", items: [] });
    await userEvent.click(screen.getByRole("button", { name: "Top losers" }));
    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith({ window: "24h", type: "losers", variant: "all", rarity: "Enchanted", field: "marketPrice", limit: 50 }));
    expect(await screen.findByText("No price movers match these filters. Try lowering the minimum price, widening the variant, or using a longer window.")).toBeInTheDocument();
  });

  it("opens the shared database popup without changing the Iconic losers URL or reloading the list", async () => {
    const url = "/market-movers?window=7d&type=losers&rarity=Iconic";
    priceMoversMock.mockResolvedValue({
      ...response, window: "7d", type: "losers", rarity: "Iconic",
      items: [{ ...response.items[0], card: { ...card, rarity: "Iconic", foilTypes: ["Satin"] }, variant: "Holofoil" }],
    });
    renderPage(url);
    await userEvent.click(await screen.findByRole("button", { name: "View Mickey Mouse" }));

    expect(await screen.findByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Price history", level: 3 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sold/i })).toHaveAttribute("href", expect.stringContaining("ebay.com"));
    expect(screen.getByTestId("pathname")).toHaveTextContent("/market-movers");
    expect(screen.getByTestId("location")).toHaveTextContent("?window=7d&type=losers&rarity=Iconic");
    await waitFor(() => expect(priceHistoryMock).toHaveBeenCalledWith(card.id, expect.anything()));

    await userEvent.click(screen.getByRole("button", { name: "×" }));
    expect(screen.queryByRole("heading", { name: "Mickey Mouse", level: 2 })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View Mickey Mouse" })).toBeInTheDocument();
    expect(screen.getByLabelText("Window")).toHaveValue("7d");
    expect(screen.getByLabelText("Rarity")).toHaveValue("Iconic");
    expect(screen.getByRole("button", { name: "Top losers" })).toHaveClass("bg-amber-500");
    expect(screen.getByTestId("location")).toHaveTextContent("?window=7d&type=losers&rarity=Iconic");
    expect(priceMoversMock).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("opens the shared popup from the card thumbnail (artwork available: %s)", async (hasArtwork) => {
    priceMoversMock.mockResolvedValue({ ...response, items: [{ ...response.items[0], card: { ...card, imageUrl: hasArtwork ? card.imageUrl : "" } }] });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "View Mickey Mouse artwork and details" }));
    expect(await screen.findByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeInTheDocument();
    expect(screen.getByTestId("pathname")).toHaveTextContent("/market-movers");
  });

  it("opens card details using the keyboard without navigating", async () => {
    const user = userEvent.setup();
    renderPage();
    const trigger = await screen.findByRole("button", { name: "View Mickey Mouse" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { name: "Mickey Mouse", level: 2 })).toBeInTheDocument();
    expect(screen.getByTestId("pathname")).toHaveTextContent("/market-movers");
  });

  it("sends minimum price and minimum percent filters", async () => {
    render(<PriceMoversPage />, { wrapper: MemoryRouter });
    await waitFor(() => expect(priceMoversMock).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByLabelText("Min previous $"), "5");
    await userEvent.type(screen.getByLabelText("Min current $"), "7.5");
    await userEvent.type(screen.getByLabelText("Min % move"), "25");

    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith({
      window: "24h", type: "gainers", variant: "all", rarity: "all", field: "marketPrice", limit: 50,
      minPrevPrice: "5", minCurrentPrice: "7.5", minChangePercent: "25",
    }));

    await userEvent.clear(screen.getByLabelText("Min previous $"));
    await waitFor(() => expect(priceMoversMock).toHaveBeenLastCalledWith(expect.not.objectContaining({ minPrevPrice: expect.anything() })));
  });

  it("explains premium rarities and limited history in empty states", async () => {
    priceMoversMock.mockResolvedValue({
      ...response,
      rarity: "Enchanted",
      items: [],
      emptyReason: "NO_MOVERS",
    });
    const { container, unmount } = render(<PriceMoversPage />, { wrapper: MemoryRouter });
    await userEvent.selectOptions(await screen.findByLabelText("Rarity"), "Enchanted");
    await waitFor(() => expect(container.textContent).toContain("Holofoil-only"));
    unmount();

    priceMoversMock.mockResolvedValue({
      ...response,
      window: "30d",
      items: [],
      previousSourceUpdatedAt: null,
      earliestSourceUpdatedAt: "2026-09-30T20:05:12.000Z",
      emptyReason: "NO_COMPARISON_RUN",
    });
    const second = render(<PriceMoversPage />, { wrapper: MemoryRouter });
    await waitFor(() => expect(second.container.textContent).toContain("Price history only goes back to"));
    expect(second.container.textContent).toContain("9/30/2026, 8:05:12 PM");
  });

  it("hydrates the whole view from a shared url", async () => {
    renderPage("/market-movers?window=7d&type=losers&variant=Holofoil&rarity=Enchanted&set=Hyperia+City&field=lowPrice&minPrevPrice=5&minCurrentPrice=7.5&minChangePercent=25");

    await waitFor(() => expect(priceMoversMock).toHaveBeenCalledWith({
      window: "7d",
      type: "losers",
      variant: "Holofoil",
      rarity: "Enchanted",
      set: "Hyperia City",
      field: "lowPrice",
      limit: 50,
      minPrevPrice: "5",
      minCurrentPrice: "7.5",
      minChangePercent: "25",
    }));

    expect(screen.getByLabelText("Window")).toHaveValue("7d");
    expect(screen.getByLabelText("Variant")).toHaveValue("Holofoil");
    expect(screen.getByLabelText("Rarity")).toHaveValue("Enchanted");
    expect(screen.getByLabelText("Set")).toHaveValue("Hyperia City");
    expect(screen.getByLabelText("Price field")).toHaveValue("lowPrice");
    expect(screen.getByLabelText("Min previous $")).toHaveValue(5);
    expect(screen.getByLabelText("Min current $")).toHaveValue(7.5);
    expect(screen.getByLabelText("Min % move")).toHaveValue(25);
    expect(screen.getByRole("button", { name: "Top losers" })).toHaveClass("bg-amber-500");
  });

  it("writes control changes back to the url and drops defaults again", async () => {
    const { getByTestId } = renderPage();
    await waitFor(() => expect(priceMoversMock).toHaveBeenCalledTimes(1));
    expect(getByTestId("location").textContent).toBe("");

    await userEvent.selectOptions(screen.getByLabelText("Window"), "30d");
    await waitFor(() => expect(getByTestId("location").textContent).toBe("?window=30d"));

    await userEvent.click(screen.getByRole("button", { name: "Most volatile" }));
    await waitFor(() => expect(getByTestId("location").textContent).toBe("?window=30d&type=volatile"));

    await userEvent.type(screen.getByLabelText("Min previous $"), "5");
    await waitFor(() => expect(getByTestId("location").textContent).toBe("?window=30d&type=volatile&minPrevPrice=5"));

    await userEvent.selectOptions(screen.getByLabelText("Window"), "24h");
    await waitFor(() => expect(getByTestId("location").textContent).toBe("?type=volatile&minPrevPrice=5"));

    await userEvent.clear(screen.getByLabelText("Min previous $"));
    await waitFor(() => expect(getByTestId("location").textContent).toBe("?type=volatile"));
  });

  it("ignores junk url values and loads the default view", async () => {
    renderPage("/market-movers?window=999d&type=sideways&rarity=Bogus&field=nope&minPrevPrice=abc");

    await waitFor(() => expect(priceMoversMock).toHaveBeenCalledWith({
      window: "24h",
      type: "gainers",
      variant: "all",
      rarity: "all",
      field: "marketPrice",
      limit: 50,
    }));
    expect(screen.getByLabelText("Window")).toHaveValue("24h");
    expect(screen.getByLabelText("Min previous $")).toHaveValue(null);
  });

  it("explains how many comparable cards rose, fell, and stayed unchanged", async () => {
    priceMoversMock.mockResolvedValue({ ...response, comparedCount: 10, unchangedCount: 6, movedCount: 4, gainersCount: 1, losersCount: 3 });
    renderPage();

    expect(await screen.findByText("1 of 10 comparable cards rose · 3 fell · 6 unchanged")).toBeInTheDocument();
  });

  it("says so when every comparable card was unchanged", async () => {
    priceMoversMock.mockResolvedValue({
      ...response,
      items: [],
      emptyReason: "NO_MOVERS",
      comparedCount: 10,
      unchangedCount: 10,
      movedCount: 0,
      gainersCount: 0,
      losersCount: 0,
    });
    const { container } = renderPage();

    await waitFor(() => expect(container.textContent).toContain("All 10 comparable cards were unchanged in this window."));
  });

  it("points at the opposite mode when nothing moved the way you asked", async () => {
    priceMoversMock.mockResolvedValue({
      ...response,
      items: [],
      emptyReason: "NO_MOVERS",
      comparedCount: 10,
      unchangedCount: 6,
      movedCount: 4,
      gainersCount: 0,
      losersCount: 4,
    });
    const { container } = renderPage();

    await waitFor(() => expect(container.textContent).toContain("No comparable cards rose in this window — 4 fell. Try Top losers."));
  });

  it("blames the minimum filters, not the market, when a threshold emptied the list", async () => {
    priceMoversMock.mockResolvedValue({
      ...response,
      filters: { minPrevPrice: 500, minCurrentPrice: null, minChangePercent: null },
      items: [],
      emptyReason: "NO_MOVERS",
      comparedCount: 0,
      unchangedCount: 0,
      movedCount: 0,
      gainersCount: 0,
      losersCount: 0,
    });
    const { container } = renderPage();

    await waitFor(() => expect(container.textContent).toContain("Try lowering the minimum price"));
  });
});
