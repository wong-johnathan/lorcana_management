import type { User } from "../types";

export type Credentials = { token: string; user: User };
export type AuthSession = Credentials & {
  id: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
};

export const sessionStorageKey = "authSession";

// The canonical record supplies credentials; legacy keys only confirm it is
// still current. An old tab can remove or replace either key without updating
// the canonical record. Never fall back to a split pair once it exists.
export function readSessionRecord(): string {
  const record = localStorage.getItem(sessionStorageKey);
  const token = localStorage.getItem("token");
  const user = localStorage.getItem("user");
  if (record === null) return JSON.stringify({ token, user: readJson(user) });

  const credentials = readCredentials(record);
  return credentials && token === credentials.token && user === JSON.stringify(credentials.user)
    ? record : "null";
}

function readJson(value: string | null): unknown {
  try { return value === null ? null : JSON.parse(value); }
  catch { return null; }
}

export function readCredentials(record: string): Credentials | null {
  const value = readJson(record) as Partial<Credentials> | null;
  return typeof value?.token === "string" && typeof value.user?.id === "string" && typeof value.user.username === "string"
    ? { token: value.token, user: value.user } : null;
}

export function readToken(record = readSessionRecord()): string | null {
  const token = (readJson(record) as Partial<Credentials> | null)?.token;
  return typeof token === "string" ? token : null;
}

export function storeCredentials(credentials: Credentials | null) {
  // A distinct record also invalidates same-account logins with identical JWTs.
  localStorage.setItem(sessionStorageKey, credentials ? JSON.stringify({
    ...credentials, generation: crypto.getRandomValues(new Uint32Array(4)).join("-"),
  }) : "null");
  // Retain compatibility with existing consumers of the legacy keys.
  if (credentials) {
    localStorage.setItem("token", credentials.token);
    localStorage.setItem("user", JSON.stringify(credentials.user));
  } else {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
  }
}
