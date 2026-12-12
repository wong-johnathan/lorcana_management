import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import type { User } from "../types";
import { auth as authApi } from "../services/api";
import { readCredentials, readSessionRecord, sessionStorageKey, storeCredentials, type AuthSession } from "../services/authSession";

interface AuthContextType {
  user: User | null;
  token: string | null;
  session: AuthSession | null;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  loginWithGoogle: (credential: string) => Promise<void>;
  linkGoogleAccount: (credential: string) => Promise<void>;
  deleteAccount: (confirmUsername: string, confirmText: string) => Promise<void>;
  logout: () => void;
  isLoading: boolean;
  registrationEnabled: boolean;
  googleClientId: string | null;
}

const AuthContext = createContext<AuthContextType | null>(null);

function tokenClaims(token: string): { exp?: number; userId?: string } | null {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

function isTokenExpired(claims: ReturnType<typeof tokenClaims>): boolean {
  return typeof claims?.exp !== "number" || claims.exp * 1000 <= Date.now();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const current = useRef<{ record: string; controller: AbortController } | null>(null);
  const generation = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);

  const syncSession = useCallback((validateToken: boolean) => {
    const record = readSessionRecord();
    if (current.current?.record === record) return;
    current.current?.controller.abort();
    const controller = new AbortController();
    current.current = { record, controller };
    const credentials = readCredentials(record);
    const claims = credentials && tokenClaims(credentials.token);
    // A legacy split record can be inconsistent during a write by an old tab.
    const valid = credentials && (!claims?.userId || claims.userId === credentials.user.id) &&
      (!validateToken || !isTokenExpired(claims));
    setSession(valid ? {
      ...credentials, id: ++generation.current, signal: controller.signal,
      isCurrent: () => !controller.signal.aborted && readSessionRecord() === record,
    } : null);
  }, []);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      // The notification may arrive after later writes. Read current storage,
      // not the event payload, and let the record check reject partial writes.
      if (event.storageArea === localStorage && (event.key === null || event.key === sessionStorageKey ||
          event.key === "token" || event.key === "user")) {
        syncSession(true);
      }
    };
    const handleExpired = (event: Event) => {
      const record = (event as CustomEvent<string>).detail;
      if (record && record !== readSessionRecord()) return;
      storeCredentials(null);
      syncSession(false);
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("auth:expired", handleExpired);
    const initialRecord = readSessionRecord();
    const initial = readCredentials(initialRecord);
    if (initial && isTokenExpired(tokenClaims(initial.token)) && readSessionRecord() === initialRecord) storeCredentials(null);
    syncSession(true);
    setIsLoading(false);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("auth:expired", handleExpired);
    };
  }, [syncSession]);

  useEffect(() => {
    authApi
      .config()
      .then((res) => {
        setRegistrationEnabled(res.registrationEnabled);
        setGoogleClientId(res.googleClientId ?? null);
      })
      .catch(() => {
        setRegistrationEnabled(true);
        setGoogleClientId(null);
      });
  }, []);

  const persistSession = useCallback((authResult: { token: string; user: User }) => {
    storeCredentials(authResult);
    syncSession(false);
  }, [syncSession]);

  const login = useCallback(async (username: string, password: string) => {
    const res = await authApi.login(username, password);
    persistSession(res);
  }, [persistSession]);

  const register = useCallback(async (username: string, password: string) => {
    const res = await authApi.register(username, password);
    persistSession(res);
  }, [persistSession]);

  const loginWithGoogle = useCallback(async (credential: string) => {
    const res = await authApi.googleLogin(credential);
    persistSession(res);
  }, [persistSession]);

  const linkGoogleAccount = useCallback(async (credential: string) => {
    const record = readSessionRecord();
    const res = await authApi.linkGoogle(credential);
    if (readSessionRecord() === record) persistSession(res);
  }, [persistSession]);

  const clearSession = useCallback(() => {
    storeCredentials(null);
    syncSession(false);
  }, [syncSession]);

  const deleteAccount = useCallback(async (confirmUsername: string, confirmText: string) => {
    const record = readSessionRecord();
    await authApi.deleteAccount(confirmUsername, confirmText);
    if (readSessionRecord() === record) clearSession();
  }, [clearSession]);

  const logout = useCallback(() => {
    clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{ user: session?.user ?? null, token: session?.token ?? null, session, login, register, loginWithGoogle, linkGoogleAccount, deleteAccount, logout, isLoading, registrationEnabled, googleClientId }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
