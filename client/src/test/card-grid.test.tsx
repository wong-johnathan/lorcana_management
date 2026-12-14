import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CardGrid from "../components/CardGrid";
import type { Card } from "../types";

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
    cardNumber: "1/204",
    foilTypes: ["None", "Silver"],
    imageUrl: "https://img.example/card.jpg",
    prices: [],
    ...overrides,
  };
}

describe("CardGrid", () => {
  it("applies quantity steps to the draft without submitting an intermediate change", async () => {
    const user = userEvent.setup();
    const set = vi.fn();
    const step = vi.fn();
    const card = makeCard({ imageUrl: "", cardNumber: "" });
    render(<CardGrid cards={[card]} onSelect={vi.fn()} ownedQuantities={new Map()}
      onQuantitySet={set} onQuantityChange={step} />);
    expect(screen.getByText("—")).toBeVisible();
    const input = screen.getByRole("textbox", { name: "Normal quantity" });
    await user.clear(input);
    await user.type(input, "4");
    await user.click(screen.getByRole("button", { name: "Add normal card" }));
    expect(set).toHaveBeenCalledWith(card, "normal", 5);
    await user.clear(input);
    await user.type(input, "1");
    await user.click(screen.getByRole("button", { name: "Remove normal card" }));
    expect(set).toHaveBeenCalledTimes(1);
    expect(step).not.toHaveBeenCalled();
  });

  it("renders ownership and card number", () => {
    render(
      <CardGrid
        cards={[makeCard()]}
        onSelect={vi.fn()}
        ownedCardIds={new Set(["card_1"])}
        ownedQuantities={new Map([["card_1", { quantity: 1, foilQuantity: 2, holofoilQuantity: 0 }]])}
      />
    );
    expect(screen.getByText("Mickey Mouse")).toBeInTheDocument();
    expect(screen.getByText("3x")).toBeInTheDocument();
    expect(screen.getByText("1/204")).toBeInTheDocument();
    expect(screen.queryByText("The First Chapter")).not.toBeInTheDocument();
    expect(screen.queryByText(/surplus/)).not.toBeInTheDocument();
  });
});
