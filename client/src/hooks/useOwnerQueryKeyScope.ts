import { useCurrentUser } from "@/features/auth/hooks/useCurrentUser.ts";
import type { QueryUserScope } from "@/lib/query/queryKeys.ts";

export function useOwnerQueryKeyScope(): QueryUserScope {
  const { data: user } = useCurrentUser();
  return user?.id ?? null;
}
