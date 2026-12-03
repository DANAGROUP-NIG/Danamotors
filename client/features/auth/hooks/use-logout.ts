"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { clearSession, getRefreshToken } from "@/lib/auth/session";
import { useAuthStore } from "@/store/auth.store";
import { logoutRequest } from "../api/auth.api";

export function useLogout() {
  const router = useRouter();
  const reset = useAuthStore((s) => s.reset);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const refreshToken = getRefreshToken();
      if (refreshToken) {
        await logoutRequest(refreshToken);
      }
    },
    onSettled: () => {
      clearSession();
      reset();
      // The next person to sign in on this browser starts with nothing cached from this one.
      queryClient.clear();
      toast.success("Logged out");
      router.push("/login");
    },
  });
}
