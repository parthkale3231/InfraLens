import mongoose, { type HydratedDocument, type Model } from "mongoose";

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  tokenVersion: number;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

export interface SafeUserDto {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeSerializedUser(ret: Record<string, unknown>): Record<string, unknown> {
  delete ret["passwordHash"];
  delete ret["tokenVersion"];
  delete ret["__v"];
  return ret;
}

const userSchema = new mongoose.Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [EMAIL_PATTERN, "Invalid email address"],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "tokenVersion must be an integer",
      },
    },
    lastLoginAt: {
      type: Date,
      default: undefined,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        return sanitizeSerializedUser(ret as unknown as Record<string, unknown>);
      },
    },
    toObject: {
      transform(_doc, ret) {
        return sanitizeSerializedUser(ret as unknown as Record<string, unknown>);
      },
    },
  },
);

export const UserModel: Model<IUser> =
  (mongoose.models["User"] as Model<IUser> | undefined) ??
  mongoose.model<IUser>("User", userSchema);
