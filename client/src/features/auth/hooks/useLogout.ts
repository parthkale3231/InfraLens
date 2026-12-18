import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { ApiClientError, advanceSessionEpoch } from "@/lib/api/client.ts";
import { clearPrivateQueryCache } from "@/lib/query/queryClient.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { logoutUser } from "../api/authApi.ts";
import { useAuthSessionControls } from "./useAuthSessionControls.ts";

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { setLogoutBlockedError, clearLogoutBlockedError, markExplicitLogout } =
    useAuthSessionControls();

  return useMutation({
    mutationFn: async () => {
      advanceSessionEpoch();
      await clearPrivateQueryCache(queryClient);
      await logoutUser();
    },
    onSuccess: async () => {
      advanceSessionEpoch();
      clearLogoutBlockedError();
      markExplicitLogout();
      await queryClient.cancelQueries({ queryKey: queryKeys.auth.me() });
      await clearPrivateQueryCache(queryClient);
      queryClient.setQueryData(queryKeys.auth.me(), null);
      toast.success("Signed out cleanly.");
      void navigate(APP_ROUTES.login, { replace: true, state: null });
    },
    onError: (error: unknown) => {
      const normalized =
        error instanceof ApiClientError
          ? error
          : new ApiClientError("Unable to complete sign out with the server", {
              statusCode: 0,
              code: "NETWORK_ERROR",
              isNetworkError: true,
            });
      setLogoutBlockedError(normalized);
      toast.error("Sign out incomplete. Please retry to revoke your server session.");
    },
  });
}
