import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PrivateReportPage from "../pages/PrivateReportPage";
import { profile } from "../services/api";
import { useAuth } from "../context/AuthContext";

vi.mock("../context/AuthContext", () => ({ useAuth: vi.fn() }));
vi.mock("../services/api", () => ({ profile: { checkPrivateReport: vi.fn(), privateReport: vi.fn() } }));

let session: AbortController;
beforeEach(() => {
  session = new AbortController();
  vi.mocked(useAuth).mockReturnValue({
    session: { id: 1, signal: session.signal, isCurrent: () => !session.signal.aborted },
  } as ReturnType<typeof useAuth>);
  vi.mocked(profile.checkPrivateReport).mockResolvedValue(undefined);
  vi.mocked(profile.privateReport).mockResolvedValue({ iv: "AA==", ciphertext: "AQ==" });
});
afterEach(() => vi.unstubAllGlobals());

function mount() {
  render(<MemoryRouter><PrivateReportPage /></MemoryRouter>);
}

describe("private report", () => {
  it("does not offer a file picker after denied access", async () => {
    vi.mocked(profile.checkPrivateReport).mockRejectedValueOnce(new Error("unavailable"));
    mount();
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("Report key file")).toBeNull();
    expect(profile.privateReport).not.toHaveBeenCalled();
  });

  it("locks on session changes and isolates the document from app storage", async () => {
    const decrypt = vi.fn().mockResolvedValue(new TextEncoder().encode("<p>Sample</p>").buffer);
    vi.stubGlobal("crypto", { subtle: { importKey: vi.fn().mockResolvedValue({}), decrypt } });
    mount();
    const picker = await screen.findByLabelText("Report key file");
    fireEvent.change(picker, { target: { files: [{ size: 4, text: async () => "AA==" }] } });
    const frame = await screen.findByTitle("Private report");
    expect(frame.getAttribute("srcdoc")).toBe("<p>Sample</p>");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-popups");
    expect(profile.privateReport).toHaveBeenCalledTimes(1);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    act(() => session.abort());
    expect(screen.queryByTitle("Private report")).toBeNull();
  });

  it("keeps the report locked if the key does not verify", async () => {
    vi.stubGlobal("crypto", { subtle: {
      importKey: vi.fn().mockResolvedValue({}), decrypt: vi.fn().mockRejectedValue(new Error("invalid")),
    } });
    mount();
    const picker = await screen.findByLabelText("Report key file");
    fireEvent.change(picker, { target: { files: [{ size: 4, text: async () => "AA==" }] } });
    await screen.findByRole("alert");
    expect(screen.queryByTitle("Private report")).toBeNull();
  });
});
