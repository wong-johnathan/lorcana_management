import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { PrismaClient } from "@prisma/client";

/* v8 ignore next -- CI always sets JWT_SECRET; fallback is local/dev convenience only. */
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-production";

const prisma = new PrismaClient();

export interface AuthPayload {
  userId: string;
  username: string;
}

export interface AuthRequest extends Request {
  user?: AuthPayload;
}

function tokenFromRequest(req: AuthRequest): string | null {
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;
}

export function verifyAuthToken(token: string): AuthPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET) as AuthPayload;
  } catch {
    return null;
  }
}

export function authenticateToken(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  const token = tokenFromRequest(req);

  if (!token) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  try {
    const payload = verifyAuthToken(token);
    if (!payload) throw new Error("invalid token");
    req.user = payload;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function authenticateOptional(
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): void {
  const token = tokenFromRequest(req);
  if (!token) {
    next();
    return;
  }

  try {
    const payload = verifyAuthToken(token);
    if (payload) req.user = payload;
  } catch {
    // Public database browsing stays open; an invalid optional token simply means anonymous browsing.
  }
  next();
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
}

/** Account usernames are canonical lowercase. Match complete names, never
 * substrings or unverified JWT display names. Empty entries grant nothing. */
export function isConfiguredOperatorUsername(username: string): boolean {
  return (process.env.OPERATOR_USERNAMES ?? "").split(",")
    .some(name => name.trim() !== "" && name.trim().toLowerCase() === username);
}

/** Resolve the effective role on every request using the current database row.
 * Environment grants are independent of existing manually assigned DB roles. */
export async function getOperatorAccess(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, isOperator: true, disabledAt: true },
  });
  return Boolean(user && !user.disabledAt &&
    (user.isOperator === true || isConfiguredOperatorUsername(user.username)));
}

/** Operator endpoints always re-check the effective server-side role. */
export function authenticateOperator(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  authenticateToken(req, res, async () => {
    try {
      if (!await getOperatorAccess(req.user!.userId)) {
        res.status(403).json({ error: "Operator access required" });
        return;
      }
      next();
    } catch (error) {
      console.error("Operator auth error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });
}
