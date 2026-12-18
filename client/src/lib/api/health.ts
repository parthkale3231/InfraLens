import { apiRequestRaw } from "./client.ts";

export interface ApiHealthResponse {
  success: boolean;
  message: string;
  environment: string;
  timestamp: string;
  uptime: number;
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<ApiHealthResponse> {
  return apiRequestRaw<ApiHealthResponse>("/health", { signal });
}
