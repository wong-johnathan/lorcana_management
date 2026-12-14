import { vi } from "vitest";

export const prismaMock = {
  $transaction: vi.fn(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock)),
  $queryRaw: vi.fn(),
  globalAiSettings: {findUnique:vi.fn(),upsert:vi.fn()},
  personalAiSettings: {findUnique:vi.fn(),upsert:vi.fn()},
  aiSettingsAudit: {create:vi.fn()},
  personalAiReport: {findUnique:vi.fn(),findMany:vi.fn(),upsert:vi.fn(),updateMany:vi.fn()},
  marketIntelligenceBulkJob: { findUnique: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() },
  marketIntelligenceReport: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), update: vi.fn() },
  userSellingPriceSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  userPlayableCard: { findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
  collectorPlan: { findMany: vi.fn(), upsert: vi.fn() },
  collectorLedger: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  inventoryOperation: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  inventoryOperationItem: { findMany: vi.fn(), count: vi.fn() },
  inventoryPreview: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  user: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  userProfile: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
  },
  userInventoryPolicy: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
  },
  cardRetentionOverride: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  },
  card: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    groupBy: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  cardPrice: {
    upsert: vi.fn(),
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
  tcgcsvPriceSnapshotRun: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  tcgcsvPriceSnapshot: {
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
  },
  inventoryEntry: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
};

vi.mock("@prisma/client", () => ({
  Prisma:{DbNull:null},
  PrismaClient: vi.fn(function PrismaClient() {
    return prismaMock;
  }),
}));

export function resetPrismaMock() {
  for (const [key, model] of Object.entries(prismaMock)) {
    if (typeof model === "function" && "mockReset" in model) {
      model.mockReset();
      // Only $transaction has a default passthrough implementation; $queryRaw
      // is a bare vi.fn() that each test stubs as needed.
      if (key === "$transaction") {
        model.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
      }
      continue;
    }
    for (const fn of Object.values(model)) {
      if (typeof fn === "function" && "mockReset" in fn) fn.mockReset();
    }
  }
}
