import type { LoginInput } from "@infralens/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { advanceSessionEpoch } from "@/lib/api/client.ts";
import { clearPrivateQueryCache } from "@/lib/query/queryClient.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { loginUser } from "../api/authApi.ts";
import { useAuthSessionControls } from "./useAuthSessionControls.ts";

export function useLogin() {
  const queryClient = useQueryClient();
  const { clearLogoutBlockedError } = useAuthSessionControls();

  return useMutation({
    mutationFn: (input: LoginInput) => loginUser(input),
    onSuccess: async (user) => {
      advanceSessionEpoch();
      clearLogoutBlockedError();
      await queryClient.cancelQueries();
      await clearPrivateQueryCache(queryClient);
      queryClient.setQueryData(queryKeys.auth.me(), user);
    },
  });
}
