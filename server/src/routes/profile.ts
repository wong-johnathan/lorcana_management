import { createHash } from "node:crypto";
import privateReport from "../data/private-report.json";
import { Router, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { authenticateToken, AuthRequest } from "../middleware/auth.js";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  deleteProfileImage,
  MAX_PROFILE_IMAGE_BYTES,
  uploadProfileImage,
} from "../services/objectStorage.js";
import { requireVerifiedEmailForAction } from "../services/userVerification.js";

const prisma = new PrismaClient();
export const profileRouter = Router();

profileRouter.use(authenticateToken);

const PROFILE_FIELDS = [
  "displayName",
  "countryOfResidence",
  "instagram",
  "telegram",
  "facebook",
  "email",
  "phoneNumber",
] as const;

const VISIBILITY_FIELDS = [
  "instagramVisible",
  "telegramVisible",
  "facebookVisible",
  "emailVisible",
  "phoneNumberVisible",
] as const;

type ProfileField = (typeof PROFILE_FIELDS)[number];
type VisibilityField = (typeof VISIBILITY_FIELDS)[number];

function cleanOptionalString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 500) : null;
}

function cleanHandle(value: unknown): string | null | undefined {
  const cleaned = cleanOptionalString(value);
  if (!cleaned) return cleaned;
  return cleaned.replace(/^@+/, "").slice(0, 200);
}

function buildProfileData(body: Record<string, unknown>, userId: string) {
  const data: Record<string, unknown> = { userId };
  for (const field of PROFILE_FIELDS) {
    if (field in body) {
      data[field] = field === "instagram" || field === "telegram" ? cleanHandle(body[field]) : cleanOptionalString(body[field]);
    }
  }
  for (const field of VISIBILITY_FIELDS) {
    data[field] = typeof body[field] === "boolean" ? body[field] : false;
  }
  return data;
}

function emptyProfile() {
  return {
    displayName: null,
    profileImageUrl: null,
    profileImageObjectKey: null,
    countryOfResidence: null,
    instagram: null,
    instagramVisible: false,
    telegram: null,
    telegramVisible: false,
    facebook: null,
    facebookVisible: false,
    email: null,
    emailVisible: false,
    phoneNumber: null,
    phoneNumberVisible: false,
  };
}

function serializeOwnerProfile(profile: any) {
  return {
    ...emptyProfile(),
    ...(profile || {}),
  };
}

function parseDataUrl(dataUrl: unknown, contentType: unknown): { buffer: Buffer; contentType: string } | { error: string } {
  if (typeof dataUrl !== "string" || typeof contentType !== "string") {
    return { error: "dataUrl and contentType are required" };
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(contentType as any)) {
    return { error: "Unsupported image type" };
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return { error: "Invalid image payload" };
  if (match[1] !== contentType) return { error: "Image content type mismatch" };
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length === 0) return { error: "Invalid image payload" };
  if (buffer.length > MAX_PROFILE_IMAGE_BYTES) return { error: "Image is too large" };
  return { buffer, contentType };
}

function exposesContactFields(body: Record<string, unknown>): boolean {
  return VISIBILITY_FIELDS.some((field) => body[field] === true);
}

// Keep the login out of the UI and the report key out of both builds.
// This digest identifies an account, it is not a secret or a decryption key.
const reportOwner = "7f694982c3b7352f25c8cb34852ce625a35db68afc23e238c1da308c3164f4de";
const issuedAt = new Date("2026-12-20T11:34:02.000Z");

async function canReadReport(req: AuthRequest): Promise<boolean> {
  const user = req.user;
  if (!user?.userId || typeof user.username !== "string" ||
      createHash("sha256").update(user.username).digest("hex") !== reportOwner) return false;
  const account = await prisma.user.findUnique({
    where: { id: user.userId },
    select: { username: true, disabledAt: true, createdAt: true },
  });
  // A new registration after deletion cannot inherit the original account's report.
  return !!account && account.disabledAt === null && account.username === user.username &&
    account.createdAt <= issuedAt;
}

profileRouter.get("/me/private-report", async (req: AuthRequest, res: Response) => {
  res.set("Cache-Control", "private, no-store").vary("Authorization");
  if (!await canReadReport(req)) {
    res.status(404).json({ error: "Report unavailable" });
    return;
  }
  if (req.method === "HEAD") {
    res.status(204).end();
    return;
  }
  res.json(privateReport);
});

profileRouter.get("/me", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const profile = await prisma.userProfile.findUnique({ where: { userId } });
    res.set("Cache-Control", "private, no-store").vary("Authorization");
    const result = serializeOwnerProfile(profile);
    if (await canReadReport(req)) result.hasPrivateReport = true;
    res.json(result);
  } catch (error) {
    console.error("Profile get error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

profileRouter.put("/me", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    if (exposesContactFields(req.body || {}) && !(await requireVerifiedEmailForAction(prisma, userId, res))) return;
    const data = buildProfileData(req.body || {}, userId);
    const profile = await prisma.userProfile.upsert({
      where: { userId },
      create: data as any,
      update: data as any,
    });
    res.json(serializeOwnerProfile(profile));
  } catch (error) {
    console.error("Profile update error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

profileRouter.post("/me/photo", async (req: AuthRequest, res: Response) => {
  try {
    const parsed = parseDataUrl(req.body?.dataUrl, req.body?.contentType);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const userId = req.user!.userId;
    const existing = await prisma.userProfile.findUnique({ where: { userId } });
    const uploaded = await uploadProfileImage({ userId, buffer: parsed.buffer, contentType: parsed.contentType });
    const profile = await prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        profileImageUrl: uploaded.publicUrl,
        profileImageObjectKey: uploaded.objectKey,
      },
      update: {
        profileImageUrl: uploaded.publicUrl,
        profileImageObjectKey: uploaded.objectKey,
      },
    });
    await deleteProfileImage((existing as any)?.profileImageObjectKey);
    res.json(serializeOwnerProfile(profile));
  } catch (error) {
    console.error("Profile image upload error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

profileRouter.delete("/me/photo", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const existing = await prisma.userProfile.findUnique({ where: { userId } });
    if (!existing) {
      res.status(204).send();
      return;
    }
    await prisma.userProfile.update({
      where: { userId },
      data: { profileImageUrl: null, profileImageObjectKey: null },
    });
    await deleteProfileImage((existing as any).profileImageObjectKey);
    res.status(204).send();
  } catch (error) {
    console.error("Profile image delete error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
