import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { auth as authApi } from "../services/api";
import { readToken, sessionStorageKey, storeCredentials, type AuthSession } from "../services/authSession";

vi.mock("../services/api", () => ({
  auth: {
    config: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    googleLogin: vi.fn(),
    linkGoogle: vi.fn(),
    deleteAccount: vi.fn(),
  },
}));

function makeJwt(expSeconds: number, userId?: string) {
  const payload = btoa(JSON.stringify({ exp: expSeconds, userId }));
  return `header.${payload}.sig`;
}

function notifyStorage(key: string, newValue = localStorage.getItem(key)) {
  const event = new StorageEvent("storage", { key, newValue });
  // The shared test setup replaces localStorage with an in-memory object.
  Object.defineProperty(event, "storageArea", { value: localStorage });
  act(() => window.dispatchEvent(event));
}

function Harness() {
  const auth = useAuth();
  return (
    <div>
      <div data-testid="loading">{String(auth.isLoading)}</div>
      <div data-testid="user">{auth.user?.username ?? "none"}</div>
      <div data-testid="token">{auth.token ?? "none"}</div>
      <div data-testid="registration">{String(auth.registrationEnabled)}</div>
      <div data-testid="google-client-id">{auth.googleClientId ?? "none"}</div>
      <button onClick={() => auth.login("jw", "secret")}>login</button>
      <button onClick={() => auth.register("alice", "secret")}>register</button>
      <button onClick={() => auth.loginWithGoogle("google-id-token")}>google</button>
      <button onClick={() => auth.linkGoogleAccount("google-link-token")}>link google</button>
      <button onClick={() => auth.deleteAccount("jw", "DELETE")}>delete account</button>
      <button onClick={auth.logout}>logout</button>
    </div>
  );
}

describe("AuthContext", () => {
  beforeEach(() => {
    vi.mocked(authApi.config).mockResolvedValue({ registrationEnabled: false, googleClientId: "google-client-id" });
    vi.mocked(authApi.login).mockResolvedValue({ token: "login-token", user: { id: "u1", username: "jw" } });
    vi.mocked(authApi.register).mockResolvedValue({ token: "register-token", user: { id: "u2", username: "alice" } });
    vi.mocked(authApi.googleLogin).mockResolvedValue({ token: "google-token", user: { id: "u3", username: "google", emailVerifiedAt: "2026-08-28T00:00:00.000Z" } });
    vi.mocked(authApi.linkGoogle).mockResolvedValue({ token: "linked-token", user: { id: "u1", username: "jw", email: "jw@example.com", emailVerifiedAt: "2026-08-28T00:00:00.000Z", googleLinked: true } });
    vi.mocked(authApi.deleteAccount).mockResolvedValue(undefined);
  });

  it("loads saved non-expired sessions and registration config", async () => {
    localStorage.setItem("token", makeJwt(Math.floor(Date.now() / 1000) + 60));
    localStorage.setItem("user", JSON.stringify({ id: "u0", username: "saved" }));
    render(<AuthProvider><Harness /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("user")).toHaveTextContent("saved");
    expect(screen.getByTestId("registration")).toHaveTextContent("false");
    expect(screen.getByTestId("google-client-id")).toHaveTextContent("google-client-id");
  });

  it("clears expired or malformed saved sessions", async () => {
    localStorage.setItem("token", makeJwt(Math.floor(Date.now() / 1000) - 60));
    localStorage.setItem("user", JSON.stringify({ id: "u0", username: "saved" }));
    render(<AuthProvider><Harness /></AuthProvider>);

    await waitFor(() => expect(screen.getByTestId("loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("does not restore mismatched legacy identity and token records", async () => {
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60, userId: "bob" }));
    localStorage.setItem("token", `header.${payload}.fixture`);
    localStorage.setItem("user", JSON.stringify({ id: "alice", username: "alice" }));
    render(<AuthProvider><Harness /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("user")).toHaveTextContent("none");
  });

  it.each([
    ["token", "user"],
    ["user", "token"],
  ] as const)("rejects legacy login drift when %s changes first", async (first, second) => {
    const expiry = Math.floor(Date.now() / 1000) + 60;
    const alice = { token: makeJwt(expiry, "alice"), user: { id: "alice", username: "alice" } };
    const bob = { token: makeJwt(expiry, "bob"), user: { id: "bob", username: "bob" } };
    const mirrors = { token: bob.token, user: JSON.stringify(bob.user) };
    storeCredentials(alice);
    const canonical = localStorage.getItem(sessionStorageKey);
    const sessions: (AuthSession | null)[] = [];
    function SessionProbe() {
      sessions.push(useAuth().session);
      return <Harness />;
    }
    const view = render(<AuthProvider><SessionProbe /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("alice"));
    const old = sessions.at(-1)!;
    localStorage.setItem(first, mirrors[first]);
    expect(readToken()).toBeNull();
    expect(old.isCurrent()).toBe(false);
    expect(old.signal.aborted).toBe(false);
    notifyStorage(first);
    expect(old.signal.aborted).toBe(true);
    expect(screen.getByTestId("user")).toHaveTextContent("none");

    localStorage.setItem(second, mirrors[second]);
    notifyStorage(second);
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem(sessionStorageKey)).toBe(canonical);
    view.unmount();
    render(<AuthProvider><Harness /></AuthProvider>);
    await waitFor(() => expect(screen.getByTestId("loading")).toHaveTextContent("false"));
    expect(screen.getByTestId("user")).toHaveTextContent("none");

    storeCredentials(bob);
    notifyStorage(first, null); // A delayed removal event must not erase Bob's new login.
    expect(screen.getByTestId("user")).toHaveTextContent("bob");
    expect(readToken()).toBe(bob.token);
  });

  it("logs in, registers, logs out, and reacts to auth:expired", async () => {
    render(<AuthProvider><Harness /></AuthProvider>);
    await userEvent.click(screen.getByRole("button", { name: "login" }));
    expect(screen.getByTestId("user")).toHaveTextContent("jw");
    expect(localStorage.getItem("token")).toBe("login-token");

    await userEvent.click(screen.getByRole("button", { name: "register" }));
    expect(screen.getByTestId("user")).toHaveTextContent("alice");

    await userEvent.click(screen.getByRole("button", { name: "google" }));
    expect(screen.getByTestId("user")).toHaveTextContent("google");
    expect(localStorage.getItem("token")).toBe("google-token");

    await userEvent.click(screen.getByRole("button", { name: "link google" }));
    expect(authApi.linkGoogle).toHaveBeenCalledWith("google-link-token");
    expect(screen.getByTestId("user")).toHaveTextContent("jw");
    expect(localStorage.getItem("token")).toBe("linked-token");

    await userEvent.click(screen.getByRole("button", { name: "delete account" }));
    expect(authApi.deleteAccount).toHaveBeenCalledWith("jw", "DELETE");
    expect(screen.getByTestId("user")).toHaveTextContent("none");
    expect(localStorage.getItem("token")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "login" }));
    act(() => window.dispatchEvent(new CustomEvent("auth:expired")));
    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("none"));

    await userEvent.click(screen.getByRole("button", { name: "logout" }));
    expect(screen.getByTestId("token")).toHaveTextContent("none");
  });

  it("throws when useAuth is used outside provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Harness />)).toThrow("useAuth must be used within AuthProvider");
  });
});
