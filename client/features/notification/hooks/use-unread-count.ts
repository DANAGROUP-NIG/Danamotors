import { useQuery } from "@tanstack/react-query";
import { notificationKeys } from "../api/notification.keys";
import { getUnreadCountRequest } from "../api/notification.api";

export function useUnreadCount(branchId?: string) {
  return useQuery({
    queryKey: notificationKeys.unreadCount(branchId),
    queryFn: () => getUnreadCountRequest({ branchId }),
    // New notices show on the bell within seconds (the server delivers them as each action finishes).
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });
}

