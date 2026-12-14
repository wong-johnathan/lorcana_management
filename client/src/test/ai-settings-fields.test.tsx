import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AiSettingsFields, aiDefault } from "../components/AiSettingsFields";
import type { AiSettings, AiSettingsMetadata } from "../types/intelligence";

const metadata: AiSettingsMetadata = {
  hasKey: true, storageAvailable: true, searxngConfigured: false,
  models: {
    deepseek: { "deepseek-v4-pro": ["off", "high"], "deepseek-flash": ["off", "high"] },
    openai: { "gpt-4.1-mini": ["none"], "gpt-5.4-mini": ["none", "medium"] },
  },
};
function Controlled({ initial, personal = true }: { initial: AiSettings; personal?: boolean }) {
  const [settings, onChange] = useState(initial);
  return <AiSettingsFields settings={settings} metadata={metadata} onChange={onChange} personal={personal} chooseProvider />;
}

describe("AI settings controls", () => {
  it("disables personal SearXNG without deployment opt-in and clears DeepSeek Search when switching to OpenAI", async () => {
    const user = userEvent.setup();
    render(<Controlled initial={{ ...aiDefault, effort: "high", search: "deepseek" }} />);
    const search = screen.getByLabelText("Evidence search");
    expect(within(search).getByRole("option", { name: "SearXNG (not configured)" })).toBeDisabled();
    expect(within(search).getByRole("option", { name: "DeepSeek Search (uses your DeepSeek key)", selected: true })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Provider"), "openai");
    expect(screen.getByLabelText("Model")).toHaveValue("gpt-4.1-mini");
    expect(screen.getByLabelText("Reasoning effort")).toHaveValue("none");
    expect(search).toHaveValue("cached");
    expect(within(search).queryByRole("option", { name: /DeepSeek Search/ })).not.toBeInTheDocument();
  });

  it("keeps shared SearXNG independent of the personal gate and retains compatible reasoning across model changes", async () => {
    const user = userEvent.setup();
    render(<Controlled initial={{ ...aiDefault, effort: "high" }} personal={false} />);
    const search = screen.getByLabelText("Evidence search");
    const model = screen.getByLabelText("Model");
    expect(within(search).getByRole("option", { name: "DeepSeek Search (uses the shared DeepSeek key)" })).toBeEnabled();
    await user.selectOptions(search, within(search).getByRole("option", { name: "SearXNG (no model key)" }));
    await user.selectOptions(model, within(model).getByRole("option", { name: "DeepSeek V4 Pro" }));
    expect(screen.getByLabelText("Reasoning effort")).toHaveValue("high");
    await user.selectOptions(screen.getByLabelText("Provider"), "openai");
    expect(search).toHaveValue("searxng");
  });

  it("resets an incompatible reasoning effort on a model change", async () => {
    const user = userEvent.setup();
    render(<Controlled initial={{ ...aiDefault, provider: "openai", model: "gpt-5.4-mini", effort: "medium" }} />);
    await user.selectOptions(screen.getByLabelText("Model"), "gpt-4.1-mini");
    expect(screen.getByLabelText("Reasoning effort")).toHaveValue("none");
    expect(screen.queryByRole("option", { name: "medium" })).not.toBeInTheDocument();
  });
});
