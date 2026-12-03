"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { setSession } from "@/lib/auth/session";
import { useAuthStore } from "@/store/auth.store";
import { loginRequest } from "../api/auth.api";
import type { LoginPayload } from "../types/auth.types";

export function useLogin() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setUser = useAuthStore((s) => s.setUser);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: LoginPayload) => loginRequest(payload),
    onSuccess: (data) => {
      // Screens are built for the signed-in person: never show a new login what the last one saw.
      queryClient.clear();
      setSession(data.accessToken, data.refreshToken, data.user);
      setUser(data.user);
      toast.success("Login successful");

      const redirect = searchParams.get("redirect");
      const role = data.user.role?.toLowerCase();
      const defaultPath = role === "customer" ? "/portal" : "/dashboard";
      router.push(redirect && redirect.startsWith("/") ? redirect : defaultPath);
    },
    onError: (error: unknown) => {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response
          ?.data?.message ?? "Login failed";
      toast.error(message);
    },
  });
}
