import type { RegisterInput } from "@infralens/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { advanceSessionEpoch } from "@/lib/api/client.ts";
import { clearPrivateQueryCache } from "@/lib/query/queryClient.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { registerUser } from "../api/authApi.ts";
import { useAuthSessionControls } from "./useAuthSessionControls.ts";

export function useRegister() {
  const queryClient = useQueryClient();
  const { clearLogoutBlockedError } = useAuthSessionControls();

  return useMutation({
    mutationFn: (input: RegisterInput) => registerUser(input),
    onSuccess: async (user) => {
      advanceSessionEpoch();
      clearLogoutBlockedError();
      await queryClient.cancelQueries();
      await clearPrivateQueryCache(queryClient);
      queryClient.setQueryData(queryKeys.auth.me(), user);
    },
  });
}
