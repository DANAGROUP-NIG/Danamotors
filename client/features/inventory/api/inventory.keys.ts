export const inventoryKeys = {
  all: ["inventory"] as const,
  lists: () => [...inventoryKeys.all, "list"] as const,
  list: (params?: Record<string, unknown>) =>
    [...inventoryKeys.lists(), params] as const,
  details: () => [...inventoryKeys.all, "detail"] as const,
  detail: (id: string) => [...inventoryKeys.details(), id] as const,
  alternates: (id: string) => [...inventoryKeys.all, "alternates", id] as const,
  sources: (id: string, branchId?: string | null) => [...inventoryKeys.all, "sources", id, branchId ?? ""] as const,
  partStock: (id: string) => [...inventoryKeys.all, "partStock", id] as const,
  priceCategories: () => [...inventoryKeys.all, "priceCategories"] as const,
  partQuery: (partNumber: string, branchId?: string, source?: string) =>
    [...inventoryKeys.all, "partQuery", partNumber, branchId ?? "", source ?? ""] as const,
  branchStock: (branchId: string) => [...inventoryKeys.all, "branchStock", branchId] as const,
  catalogueSummary: () => [...inventoryKeys.all, "catalogueSummary"] as const,
  similar: (partNumber: string, excludeId?: string | null) =>
    [...inventoryKeys.all, "similar", partNumber, excludeId ?? ""] as const,
};
