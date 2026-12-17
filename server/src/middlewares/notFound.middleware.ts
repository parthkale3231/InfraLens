import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/AppError.js";

/**
 * Forwards a structured 404 AppError when no route matches the incoming request.
 */
export function notFoundMiddleware(
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  next(new AppError("Requested API endpoint does not exist", 404, "ROUTE_NOT_FOUND"));
}
