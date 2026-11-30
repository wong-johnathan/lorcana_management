import type { Card, InventoryCountSet } from "./index";

export type InventoryOperationType = "ADD" | "UPDATE" | "REMOVE" | "TRIM" | "WIPE" | "SALE" | "PURCHASE" | "UNDO";
export type InventoryOperationSource = "MANUAL" | "MARKETPLACE" | "SYSTEM";
export type InventoryBulkAction = "TRIM" | "WIPE" | "EDIT";
export interface InventoryPageInfo { page: number; limit: number; total: number; totalPages: number }
export interface InventoryOperation {
  id: string;
  type: InventoryOperationType;
  source: InventoryOperationSource;
  actorLabel: string;
  createdAt: string;
  transactionId: string | null;
  undoOfId: string | null;
  revision: number;
  changedCards: number;
  beforeTotals: InventoryCountSet;
  afterTotals: InventoryCountSet;
  deltaTotals: InventoryCountSet;
  undoable: boolean;
  undoBlockedReason: string | null;
}
export interface InventoryOperationItem {
  id: string;
  cardId: string;
  card: Pick<Card, "id" | "name" | "subtitle" | "setName" | "cardNumber" | "imageUrl">;
  before: InventoryCountSet;
  after: InventoryCountSet;
  delta: InventoryCountSet;
}
export interface InventoryActivityFilters {
  type?: InventoryOperationType;
  source?: InventoryOperationSource;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}
export interface InventoryActivityResponse {
  operations: InventoryOperation[];
  pagination: InventoryPageInfo;
  recordingStartedAt: string | null;
  currentRevision: number;
}
export interface InventoryActivityDetail {
  operation: InventoryOperation;
  items: InventoryOperationItem[];
  pagination: InventoryPageInfo;
}
export interface InventoryPreview {
  id: string;
  action: InventoryBulkAction;
  expiresAt: string;
  inventoryRevision: number;
  canExecute: boolean;
  blockedReason: string | null;
  changedCards: number;
  removedCounts: InventoryCountSet;
  beforeTotals: InventoryCountSet;
  afterTotals: InventoryCountSet;
  items: InventoryOperationItem[];
  pagination: InventoryPageInfo;
  committedOperationId: string | null;
  committed: boolean;
}
export interface InventoryPreviewCommit {
  operation: InventoryOperation | null;
  replayed: boolean;
  changedCards: number;
  removedCounts: InventoryCountSet;
}
