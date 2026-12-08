/**
 * Who can receive a vehicle as its service advisor: service advisors and service managers. The
 * person checking the vehicle in is the default when they hold one of these roles.
 */
export const RECEIVING_ROLES = ["ServiceAdviser", "ServiceManager"] as const;

export function defaultReceiverId(user: { id: string; role?: string | null } | null | undefined): string {
  return user?.role && (RECEIVING_ROLES as readonly string[]).includes(user.role) ? user.id : "";
}

/** "Ada Obi" for an advisor, "Ada Obi (Service manager)" for a service manager. */
export function receiverLabel(row: { firstName?: string; lastName?: string; roleName?: string | null }): string {
  const name = [row.firstName, row.lastName].filter(Boolean).join(" ");
  return row.roleName === "ServiceManager" ? `${name} (Service manager)` : name;
}
