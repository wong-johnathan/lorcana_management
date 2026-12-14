import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilterBar from "../components/FilterBar";
import type { FilterOptions } from "../types";

const OPTIONS: FilterOptions = {
  sets: ["The First Chapter", "Rise of the Floodborn"],
  colors: ["Amber", "Amethyst"],
  rarities: ["Common", "Rare"],
  types: ["Song", "Item"],
  cardTypes: ["Character", "Action"],
  costs: [1, 2, 3],
  inkable: ["inkable", "non-inkable"],
};

/** Force `useMediaQuery` to report a desktop (`true`) or phone (`false`) viewport. */
function setViewport(isDesktop: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: isDesktop,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

afterEach(() => {
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  vi.restoreAllMocks();
});

describe("collection filters — mobile", () => {
  it("moves the filter controls into the sheet", async () => {
    setViewport(false);
    const user = userEvent.setup();
    render(<FilterBar filters={{}} onChange={() => {}} optionSource={OPTIONS} />);

    expect(screen.getByPlaceholderText("Search by name...")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "All Sets" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filters" }));

    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All Sets" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All Colors" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show results" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

});

describe("collection filters — desktop", () => {
  it("renders the inline bar unchanged", () => {
    setViewport(true);
    render(<FilterBar filters={{}} onChange={() => {}} optionSource={OPTIONS} />);

    expect(screen.getByRole("button", { name: "All Sets" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Filters/ })).not.toBeInTheDocument();
  });
});
