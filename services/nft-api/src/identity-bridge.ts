import type { Request, Response, NextFunction, RequestHandler } from "express";

declare global {
  namespace Express {
    interface Request {
      novaUserId?: string;
      novaUserRole?: "member" | "admin";
    }
  }
}

const AUTH_URL =
  process.env.NOVA_COMMAND_AUTH_URL ||
  "https://api.novacode.win/api/v1/auth/me";

function sessionCookie(req: Request): string {
  const raw = req.headers.cookie || "";
  const item = raw.split(";").map(v => v.trim())
    .find(v => v.startsWith("nova_session="));
  return item || "";
}

export const requireNovaSession: RequestHandler =
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cookie = sessionCookie(req);
      if (!cookie) {
        return res.status(401).json({
          error: "authentication_required"
        });
      }

      const response = await fetch(AUTH_URL, {
        method: "GET",
        headers: {
          Cookie: cookie,
          Accept: "application/json"
        },
        signal: AbortSignal.timeout(6000)
      });

      if (!response.ok) {
        return res.status(401).json({
          error: "authentication_required"
        });
      }

      const body = await response.json() as {
        user?: {
          user_id?: string;
          role?: string;
        };
      };

      const user = body.user;
      if (!user?.user_id) {
        return res.status(401).json({
          error: "authentication_required"
        });
      }

      req.novaUserId = user.user_id;
      req.novaUserRole =
        user.role === "admin" ? "admin" : "member";

      next();
    } catch {
      res.status(503).json({
        error: "identity_service_unavailable"
      });
    }
  };

const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS ||
    "https://starcoin.trade")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean)
);

export const requireTrustedOrigin: RequestHandler =
  (req, res, next) => {
    const origin = req.headers.origin;

    if (!origin || !allowedOrigins.has(origin)) {
      return res.status(403).json({
        error: "untrusted_origin"
      });
    }

    next();
  };
