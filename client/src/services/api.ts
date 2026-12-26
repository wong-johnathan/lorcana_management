import type { InventoryCountSet } from "../types";
import type {
  AuthResponse,
  AuthConfig,
  PaginatedCards,
  Card,
  InventoryEntry,
  FilterOptions,
  InventoryStats,
  UserSettings,
  PublicCollection,
  CardPriceHistory,
  PriceMoverField,
  PriceMoverType,
  PriceMoverWindow,
  PriceMoversResponse,
  MasterSetEstimate,
  SyncStatus,
  UserProfile,
  UserProfileUpdate,
  ProfileImageUpload,
  InventoryPolicy,
  CardRetentionOverride,
  CardRetentionOverrideListItem,
} from "../types";

import type {
  InventoryActivityFilters, InventoryActivityResponse, InventoryActivityDetail,
  InventoryOperation, InventoryBulkAction, InventoryPreview, InventoryPreviewCommit,
} from "../types/inventoryHistory";

import type { PlayableImportMode, PlayablePreview, PlayableSummary, SellingPriceSettings, SellingRuleSettings } from "../utils/sellingPrices";
import { readSessionRecord, readToken, type AuthSession } from "./authSession";

const API_BASE = "/api";

function inventoryQuery(params: object): string {
  return new URLSearchParams(Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => [key, String(value)])).toString();
}

async function request<T>(
  path: string,
  { responseType, ...options }: RequestInit & { responseType?: "blob" } = {},
  session?: AuthSession,
): Promise<T> {
  const ensureCurrent = () => {
    if (options.signal?.aborted || (session && !session.isCurrent())) {
      throw new DOMException("Session changed or request cancelled", "AbortError");
    }
  };
  const record = readSessionRecord();
  ensureCurrent();
  const token = session?.token ?? readToken(record);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const signal = session && options.signal ? AbortSignal.any([session.signal, options.signal]) : session?.signal ?? options.signal;
  const res = await fetch(`${API_BASE}${path}`, { ...options, signal, headers });
  ensureCurrent();

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    ensureCurrent();
    if (res.status === 401 && body.error === "Invalid or expired token" && record === readSessionRecord()) {
      window.dispatchEvent(new CustomEvent("auth:expired", { detail: record }));
    }
    const error = new Error(body.error || `Request failed: ${res.status}`) as Error & { status?: number; body?: unknown };
    error.status = res.status;
    error.body = body;
    throw error;
  }

  if (res.status === 204) return undefined as T;
  const body = responseType === "blob" ? await res.blob() : await res.json();
  ensureCurrent();
  if (responseType === "blob" && record !== readSessionRecord()) throw new Error("Session changed during export");
  return body;
}

export const auth = {
  register: (username: string, password: string) =>
    request<AuthResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    request<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  googleLogin: (credential: string) =>
    request<AuthResponse>("/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  linkGoogle: (credential: string) =>
    request<AuthResponse>("/auth/link-google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  deleteAccount: (confirmUsername: string, confirmText: string) =>
    request<void>("/auth/me", {
      method: "DELETE",
      body: JSON.stringify({ confirmUsername, confirmText }),
    }),
  config: () => request<AuthConfig>("/auth/config"),
};

export const sellingPrices = {
  get: (signal: AbortSignal, session: AuthSession) => request<SellingPriceSettings>("/selling-prices", { signal, cache: "no-store" }, session),
  setVisibility: (show: boolean, session: AuthSession, signal: AbortSignal) => request<{ show: boolean }>("/selling-prices/visibility", {
    method: "PUT", body: JSON.stringify({ show }), signal,
  }, session),
  saveRules: (settings: SellingRuleSettings, session: AuthSession, signal: AbortSignal) => request<SellingRuleSettings>("/selling-prices/rules", {
    method: "PUT", body: JSON.stringify(settings), signal,
  }, session),
  setPlayable: (cardIds: string[], playable: boolean, session: AuthSession, signal: AbortSignal) => request<PlayableSummary>("/selling-prices/playable", {
    method: "PUT", body: JSON.stringify({ cardIds, playable }), signal,
  }, session),
  previewPlayables: (text: string, mode: PlayableImportMode, session: AuthSession, signal: AbortSignal) =>
    request<PlayablePreview>("/selling-prices/playable/import", {
      method: "POST", body: JSON.stringify({ text, mode }), signal,
    }, session),
  importPlayables: (draft: { text: string; mode: PlayableImportMode; revision: string; confirmReplace: boolean },
    session: AuthSession, signal: AbortSignal) => request<PlayableSummary>("/selling-prices/playable/import", {
      method: "PUT", body: JSON.stringify(draft), signal,
    }, session),
  exportPlayables: (session: AuthSession, signal: AbortSignal) =>
    request<{ text: string }>("/selling-prices/playable/export", { signal, cache: "no-store" }, session),
  clearPlayables: (session: AuthSession, signal: AbortSignal) => request<PlayableSummary>("/selling-prices/playable", {
    method: "DELETE", signal,
  }, session),
};

export const binder = {
  access: (signal: AbortSignal) =>
    request<{ publicScans: boolean }>("/binder/access", { signal, cache: "no-store" }),
  scan: (image: Blob, signal: AbortSignal, session?: AuthSession) =>
    request<{ pockets: import("../types/binder").Pocket[] }>("/binder/scan", {
      method: "POST", body: image, headers: { "Content-Type": "image/jpeg" }, signal, cache: "no-store",
    }, session),
};

export const cards = {
  list: (params?: Record<string, string>, session?: AuthSession) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<PaginatedCards>(`/cards${query}`, {}, session);
  },
  get: (id: string) => request<Card>(`/cards/${id}`),
  priceMovers: (params?: { window?: PriceMoverWindow; type?: PriceMoverType; variant?: string; rarity?: string; set?: string; field?: PriceMoverField; limit?: number; minPrevPrice?: string; minCurrentPrice?: string; minChangePercent?: string }) => {
    const query = params ? "?" + new URLSearchParams(Object.fromEntries(
      Object.entries(params).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)])
    )).toString() : "";
    return request<PriceMoversResponse>(`/cards/price-movers${query}`);
  },
  priceHistory: (id: string, params?: { variant?: string; field?: string; days?: number }) => {
    const query = params ? "?" + new URLSearchParams(Object.fromEntries(
      Object.entries(params).filter(([, value]) => value != null).map(([key, value]) => [key, String(value)])
    )).toString() : "";
    return request<CardPriceHistory>(`/cards/${id}/price-history${query}`);
  },
  filters: () => request<FilterOptions>("/cards/filters"),
  masterSetEstimate: (params: Record<string, string>) =>
    request<MasterSetEstimate>(`/cards/master-set/estimate?${new URLSearchParams(params).toString()}`),
};

export const inventory = {
  exportCsv: (cardIds?: string[]) =>
    request<Blob>("/inventory/export/csv", {
      responseType: "blob",
      ...(cardIds !== undefined && { method: "POST", body: JSON.stringify({ cardIds }) }),
    }),
  activity: (filters: InventoryActivityFilters = {}) =>
    request<InventoryActivityResponse>(`/inventory/activity?${inventoryQuery(filters)}`),
  activityDetail: (id: string, page = 1, limit = 50) =>
    request<InventoryActivityDetail>(`/inventory/activity/${encodeURIComponent(id)}?${inventoryQuery({ page, limit })}`),
  undo: (id: string) => request<{ operation: InventoryOperation; replayed: boolean }>(
    `/inventory/activity/${encodeURIComponent(id)}/undo`, { method: "POST", body: "{}" }),
  createPreview: (action: InventoryBulkAction, edits?: { cardId: string; before: InventoryCountSet; after: InventoryCountSet }[]) => request<InventoryPreview>(
    "/inventory/previews", { method: "POST", body: JSON.stringify({ action, edits }) }),
  preview: (id: string, page = 1, limit = 50) => request<InventoryPreview>(
    `/inventory/previews/${encodeURIComponent(id)}?${inventoryQuery({ page, limit })}`),
  commitPreview: (id: string) => request<InventoryPreviewCommit>(
    `/inventory/previews/${encodeURIComponent(id)}/commit`, { method: "POST", body: "{}" }),
  list: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<InventoryEntry[]>(`/inventory${query}`);
  },
  add: (cardId: string, quantity: number, foilQuantity: number, holofoilQuantity = 0) =>
    request<InventoryEntry>("/inventory", {
      method: "POST",
      body: JSON.stringify({ cardId, quantity, foilQuantity, holofoilQuantity }),
    }),
  update: (id: string, data: { quantity?: number; foilQuantity?: number; holofoilQuantity?: number }) =>
    request<InventoryEntry>(`/inventory/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<void>(`/inventory/${id}`, { method: "DELETE" }),

  stats: () => request<InventoryStats>("/inventory/stats"),
  getPolicy: () => request<InventoryPolicy>("/inventory/policy"),
  updatePolicy: (data: Partial<InventoryPolicy>) =>
    request<InventoryPolicy>("/inventory/policy", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  listRetentionOverrides: () => request<{ overrides: CardRetentionOverrideListItem[] }>("/inventory/retention"),
  getRetentionOverride: (cardId: string) => request<{ override: CardRetentionOverride | null }>(`/inventory/retention/${cardId}`),
  updateRetentionOverride: (cardId: string, data: Partial<CardRetentionOverride>) =>
    request<{ override: CardRetentionOverride }>(`/inventory/retention/${cardId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteRetentionOverride: (cardId: string) => request<void>(`/inventory/retention/${cardId}`, { method: "DELETE" }),
};

export const sync = {
  refresh: () =>
    request<{ status: string; message: string; total: number }>("/sync/refresh", {
      method: "POST",
    }),
  refreshStatus: () => request<SyncStatus>("/sync/refresh/status"),
  prices: () =>
    request<{ status: string; message: string; total: number }>("/sync/prices", {
      method: "POST",
    }),
  pricesStatus: () => request<SyncStatus>("/sync/prices/status"),
};

export const settings = {
  get: () => request<UserSettings>("/settings/profile"),
  update: (data: { publicEnabled: boolean }) =>
    request<UserSettings>("/settings/profile", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
};

export const profile = {
  get: () => request<UserProfile & { hasPrivateReport?: boolean }>("/profile/me"),
  checkPrivateReport: (session: AuthSession, signal: AbortSignal) =>
    request<void>("/profile/me/private-report", { method: "HEAD", cache: "no-store", signal }, session),
  privateReport: (session: AuthSession, signal: AbortSignal) =>
    request<{ iv: string; ciphertext: string }>("/profile/me/private-report", { cache: "no-store", signal }, session),
  update: (data: UserProfileUpdate) =>
    request<UserProfile>("/profile/me", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  uploadPhoto: (data: ProfileImageUpload) =>
    request<UserProfile>("/profile/me/photo", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  deletePhoto: () => request<void>("/profile/me/photo", { method: "DELETE" }),
};

export const publicCollection = {
  get: (userId: string, params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<PublicCollection>(`/public/collection/${userId}${query}`);
  },
};

export const collector = {
  data: () => request<import("../types/collector").CollectorData>("/collector"),
  health: () => request<{ missingImages: number; uncachedImages: number; missingPrices: number; supplementalPromos: number }>("/collector/data-health"),
  history: () => request<import("../types/collector").CollectorHistory>("/collector/history"),
  rates: () => request<import("../types/collector").CollectorRates>("/collector/rates"),
  savePlan: (plan: import("../types/collector").CollectorPlan) => request<import("../types/collector").CollectorPlan>(
    `/collector/plans/${encodeURIComponent(plan.cardId)}/${plan.variant}`, { method: "PUT", body: JSON.stringify(plan) }),
  addLedger: (entry: Omit<import("../types/collector").CollectorLedger, "id">) => request<import("../types/collector").CollectorLedger>(
    "/collector/ledger", { method: "POST", body: JSON.stringify(entry) }),
  deleteLedger: (id: string) => request<void>(`/collector/ledger/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export const intelligence = {
  personalSettings: () => request<import("../types/intelligence").PersonalAiSettings>("/intelligence/personal-settings",{cache:"no-store"}),
  savePersonalSettings: (input:{settings?:import("../types/intelligence").AiSettings;key?:string|null}) => request<import("../types/intelligence").PersonalAiSettings>("/intelligence/personal-settings",{method:"POST",cache:"no-store",body:JSON.stringify(input)}),
  globalSettings: () => request<import("../types/intelligence").GlobalAiSettings>("/intelligence/global-settings",{cache:"no-store"}),
  saveGlobalSettings: (input:{mode:import("../types/intelligence").GlobalAiSettings["mode"];settings?:import("../types/intelligence").AiSettings;key?:string}) => request<import("../types/intelligence").GlobalAiSettings>("/intelligence/global-settings",{method:"POST",cache:"no-store",body:JSON.stringify(input)}),
  personalReport: (id:string,variant:string) => request<import("../types/intelligence").ReportView>(`/intelligence/cards/${encodeURIComponent(id)}/personal?${inventoryQuery({variant})}`,{cache:"no-store"}),
  personalResearch: (id:string,variant:string,overrides:import("../types/intelligence").AiOverrides) => request<import("../types/intelligence").ReportView>(`/intelligence/cards/${encodeURIComponent(id)}/personal`,{method:"POST",cache:"no-store",body:JSON.stringify({variant,overrides})}),
  overview: () => request<import("../types/intelligence").Overview>("/intelligence/overview"),
  bulkStatus: () => request<import("../types/intelligence").BulkResearchStatus>("/intelligence/bulk"),
  checkAiConnection: () => request<import("../types/intelligence").AiConnectionCheck>("/intelligence/bulk/check"),
  bulkStart: () => request<import("../types/intelligence").BulkResearchStatus>("/intelligence/bulk/start",{method:"POST",body:"{}"}),
  bulkControl: (action:import("../types/intelligence").BulkAction,generation:string) => request<import("../types/intelligence").BulkResearchStatus>(`/intelligence/bulk/${action}`,{method:"POST",body:JSON.stringify({generation})}),
  opportunities: (filters: Record<string,string|number>) => request<import("../types/intelligence").OpportunityPage>(`/intelligence/opportunities?${inventoryQuery(filters)}`),
  search: (search:string) => request<import("../types/intelligence").IntelCard[]>(`/intelligence/cards?${inventoryQuery({search})}`),
  card: (id:string,variant:string) => request<import("../types/intelligence").CardResearch>(`/intelligence/cards/${encodeURIComponent(id)}?${inventoryQuery({variant})}`),
  research: (id:string,variant:string) => request<import("../types/intelligence").ReportView>(`/intelligence/cards/${encodeURIComponent(id)}/research`,{method:"POST",body:JSON.stringify({variant})}),
  briefing: () => request<import("../types/intelligence").ReportView>("/intelligence/briefing/research",{method:"POST",body:"{}"}),
  advisor: (input:import("../types/intelligence").AdvisorRequest) => request<import("../types/intelligence").AdvisorResult>("/intelligence/advisor",{method:"POST",body:JSON.stringify(input)}),
};
