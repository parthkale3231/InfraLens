import type { SafeUserDto } from "../models/user.model.js";

declare module "express-serve-static-core" {
  interface Request {
    user?: SafeUserDto;
  }
}

export {};
