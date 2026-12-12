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
  CardAnalysis,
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

  MarketplaceListingsResponse,
  MarketplaceListingDetail,
  MarketplaceSellerProfile,
  MarketplaceReview,
  UserReference,
  MarketplaceReport,
  MarketplaceEnquiriesResponse,
  MarketplaceUnreadCountResponse,
  MarketplaceEnquiryDetailResponse,
  MarketplaceEnquireResponse,
  MarketplacePhotoUpload,
  MarketplacePhotoUploadResult,
  MarketplaceMarkSoldResult,
  MarketplaceAdjustQuantityResult,
  MarketplaceConfirmResult,
  MarketplaceCancelResult,
  MarketplaceTransaction,
  MarketplacePendingSalesResponse,
  MarketplaceTransactionsResponse,
  MarketplaceMyListingsResponse,
  EnquiryMessage,
  MarketplaceListing,
} from "../types";
import type { BulkCreateOutcome, BulkSkippedListingResponse } from "../utils/bulkListing";

import type {
  InventoryActivityFilters, InventoryActivityResponse, InventoryActivityDetail,
  InventoryOperation, InventoryBulkAction, InventoryPreview, InventoryPreviewCommit,
} from "../types/inventoryHistory";

import type { SellingPriceSettings, SellingRuleSettings } from "../utils/sellingPrices";
import { readSessionRecord, readToken, type AuthSession } from "./authSession";

const API_BASE = "/api";

function inventoryQuery(params: object): string {
  return new URLSearchParams(Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => [key, String(value)])).toString();
}

async function request<T>(
  path: string,
  options: RequestInit = {},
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
  const body = await res.json();
  ensureCurrent();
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
  setPlayable: (cardIds: string[], playable: boolean, session: AuthSession, signal: AbortSignal) => request<{ cardIds: string[]; playable: boolean }>("/selling-prices/playable", {
    method: "PUT", body: JSON.stringify({ cardIds, playable }), signal,
  }, session),
};

export const cards = {
  list: (params?: Record<string, string>) => {
    const query = params ? "?" + new URLSearchParams(params).toString() : "";
    return request<PaginatedCards>(`/cards${query}`);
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
  get: () => request<UserProfile>("/profile/me"),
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

export const analysis = {
  get: (cardId: string) => request<CardAnalysis>(`/cards/${cardId}/analysis`),
  analyze: (cardId: string) =>
    request<{ status: string; message: string }>(`/cards/${cardId}/analyze`, {
      method: "POST",
    }),
  batchAnalyze: () =>
    request<{ status: string; message: string; total: number }>("/cards/analyze-batch", {
      method: "POST",
    }),
  batchStatus: () =>
    request<{ status: string; total: number; completed: number; failed: number; currentCard: string | null; startedAt: string | null }>("/cards/analyze-batch/status"),
};

/**
 * Lorcana Marketplace (Lean V2).
 *
 * F1 owns the public/read surface plus the report write (REQ-22) and the vouch
 * write (REQ-20, see the F1 card + plan.md ownership matrix). F2 appends the
 * remaining authed write functions (enquire/messages/mark-sold/confirm/cancel/
 * adjust/review/photo-upload) onto this namespace without re-defining these.
 */
export const marketplace = {
  listings: (params?: {
    q?: string;
    variant?: string;
    condition?: string;
    priceMin?: string;
    priceMax?: string;
    currency?: string;
    costs?: string;
    inkable?: string;
    cardTypes?: string;
    subtypes?: string;
    colors?: string;
    sets?: string;
    rarities?: string;
    sellerId?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = params
      ? "?" +
        new URLSearchParams(
          Object.fromEntries(
            Object.entries(params)
              .filter(([, value]) => value != null && value !== "")
              .map(([key, value]) => [key, String(value)])
          )
        ).toString()
      : "";
    return request<MarketplaceListingsResponse>(`/marketplace/listings${query}`);
  },
  listing: (id: string) =>
    request<MarketplaceListingDetail>(`/marketplace/listings/${id}`),
  seller: (userId: string) =>
    request<MarketplaceSellerProfile>(`/marketplace/sellers/${userId}`),
  reviews: (userId: string) =>
    request<{ reviews: MarketplaceReview[] }>(`/marketplace/users/${userId}/reviews`),
  references: (userId: string) =>
    request<{ references: UserReference[] }>(`/marketplace/users/${userId}/references`),
  vouch: (userId: string, comment: string) =>
    request<UserReference>(`/marketplace/users/${userId}/references`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),
  report: (body: {
    targetType: "LISTING" | "USER";
    targetId: string;
    reason: string;
  }) =>
    request<MarketplaceReport>("/marketplace/reports", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ── F2: authed/transactional writes and reads (design §7) ────────────────

  /** POST /marketplace/listings/:id/enquire (REQ-11/12) → { enquiryId }. */
  enquire: (listingId: string, requestedQuantity: number) =>
    request<MarketplaceEnquireResponse>(`/marketplace/listings/${listingId}/enquire`, {
      method: "POST",
      body: JSON.stringify({ requestedQuantity }),
    }),

  /** GET /marketplace/enquiries — my threads (buyer or seller). */
  getEnquiries: () => request<MarketplaceEnquiriesResponse>("/marketplace/enquiries"),

  /** GET /marketplace/enquiries/unread-count — unread-thread count for the nav badge. */
  getUnreadCount: () =>
    request<MarketplaceUnreadCountResponse>("/marketplace/enquiries/unread-count"),

  /** GET /marketplace/enquiries/:id — thread + messages (buyer/seller only). */
  getEnquiry: (id: string) =>
    request<MarketplaceEnquiryDetailResponse>(`/marketplace/enquiries/${id}`),

  /** POST /marketplace/enquiries/:id/messages — plain text (REQ-13). */
  postMessage: (id: string, body: string) =>
    request<EnquiryMessage>(`/marketplace/enquiries/${id}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  /** POST /marketplace/enquiries/:id/mark-sold (seller; q defaults to requested). */
  markSold: (id: string, quantity?: number) =>
    request<MarketplaceMarkSoldResult>(`/marketplace/enquiries/${id}/mark-sold`, {
      method: "POST",
      body: JSON.stringify(quantity != null ? { quantity } : {}),
    }),

  /** PATCH /marketplace/transactions/:id/quantity (AC-14.5). */
  adjustQuantity: (transactionId: string, quantity: number) =>
    request<MarketplaceAdjustQuantityResult>(
      `/marketplace/transactions/${transactionId}/quantity`,
      {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
      }
    ),

  /** POST /marketplace/transactions/:id/confirm (buyer, REQ-16). */
  confirm: (transactionId: string) =>
    request<MarketplaceConfirmResult>(`/marketplace/transactions/${transactionId}/confirm`, {
      method: "POST",
    }),

  /** POST /marketplace/transactions/:id/cancel (buyer/seller, REQ-18). */
  cancel: (transactionId: string) =>
    request<MarketplaceCancelResult>(`/marketplace/transactions/${transactionId}/cancel`, {
      method: "POST",
    }),

  /** GET /marketplace/transactions/:id — status + parties + cause. */
  getTransaction: (transactionId: string) =>
    request<MarketplaceTransaction>(`/marketplace/transactions/${transactionId}`),

  /** GET /marketplace/transactions — my transactions (buyer OR seller, newest-first). */
  getTransactions: (status?: string) => {
    const query = status ? `?${new URLSearchParams({ status }).toString()}` : "";
    return request<MarketplaceTransactionsResponse>(`/marketplace/transactions${query}`);
  },

  /** GET /marketplace/listings/mine — my listings incl. CLOSED/hidden (D2). */
  getMyListings: () =>
    request<MarketplaceMyListingsResponse>("/marketplace/listings/mine"),

  /** GET /marketplace/me/pending — seller's pending-sale breakdown (REQ-15). */
  getMyPending: () => request<MarketplacePendingSalesResponse>("/marketplace/me/pending"),

  /** POST /marketplace/transactions/:id/review (REQ-19; COMPLETED only). */
  postReview: (transactionId: string, rating: number, comment?: string) =>
    request<MarketplaceReview>(`/marketplace/transactions/${transactionId}/review`, {
      method: "POST",
      body: JSON.stringify({ rating, ...(comment != null ? { comment } : {}) }),
    }),

  /** POST /marketplace/listings/:id/photos (REQ-23; dataUrl + contentType). */
  uploadPhoto: (listingId: string, photo: MarketplacePhotoUpload) =>
    request<MarketplacePhotoUploadResult>(`/marketplace/listings/${listingId}/photos`, {
      method: "POST",
      body: JSON.stringify(photo),
    }),

  /** DELETE /marketplace/listings/:id/photos/:photoId. */
  deletePhoto: (listingId: string, photoId: string) =>
    request<void>(`/marketplace/listings/${listingId}/photos/${photoId}`, {
      method: "DELETE",
    }),

  /** PATCH /marketplace/listings/:id/photos/:photoId (REQ-POL-15; { label }). */
  updatePhotoLabel: (listingId: string, photoId: string, label: string | null) =>
    request<MarketplacePhotoUploadResult>(
      `/marketplace/listings/${listingId}/photos/${photoId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ label }),
      }
    ),

  /** PUT /marketplace/listings/:id/photos/order — send the full ordered id list. */
  reorderPhotos: (listingId: string, photoIds: string[]) =>
    request<{ photos: MarketplacePhotoUploadResult[] }>(
      `/marketplace/listings/${listingId}/photos/order`,
      {
        method: "PUT",
        body: JSON.stringify({ photoIds }),
      }
    ),

  /** POST /marketplace/listings (REQ-3/4/5). */
  createListing: (body: {
    cardId: string;
    variant: string;
    quantity: number;
    priceMinor: number;
    currency: string;
    condition?: string | null;
    location?: string;
    note?: string | null;
  }) =>
    request<MarketplaceListing>("/marketplace/listings", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  /**
   * POST /marketplace/listings for the bulk run (design §5.3 / AD-1): one
   * normal-variant listing with the fixed bulk fields and the authoritative
   * `skipIfAlreadyListed` guard. Never throws per item — the run loop needs a
   * per-item outcome, including the verbatim server message on failure.
   */
  bulkCreateListing: async (body: {
    cardId: string;
    quantity: number;
    priceMinor: number;
    currency: string;
  }): Promise<BulkCreateOutcome> => {
    try {
      const raw = await request<MarketplaceListing | BulkSkippedListingResponse>(
        "/marketplace/listings",
        {
          method: "POST",
          body: JSON.stringify({
            cardId: body.cardId,
            variant: "normal",
            quantity: body.quantity,
            priceMinor: body.priceMinor,
            currency: body.currency,
            condition: null,
            location: "",
            note: null,
            skipIfAlreadyListed: true,
          }),
        }
      );
      if ((raw as BulkSkippedListingResponse).skipped === true) {
        return { status: "skipped", reason: "already listed" };
      }
      return { status: "created", listing: raw as MarketplaceListing };
    } catch (err) {
      const httpStatus = (err as { status?: number }).status;
      return {
        status: "failed",
        error: err instanceof Error ? err.message : "Failed to create listing",
        ...(httpStatus != null ? { httpStatus } : {}),
      };
    }
  },

  /** PATCH /marketplace/listings/:id (REQ-7/8). */
  updateListing: (
    id: string,
    body: {
      quantity?: number;
      priceMinor?: number;
      currency?: string;
      condition?: string | null;
      location?: string;
      note?: string | null;
    }
  ) =>
    request<MarketplaceListing>(`/marketplace/listings/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  /** DELETE /marketplace/listings/:id (AC-8.3 / D9). */
  deleteListing: (id: string) =>
    request<void>(`/marketplace/listings/${id}`, { method: "DELETE" }),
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
