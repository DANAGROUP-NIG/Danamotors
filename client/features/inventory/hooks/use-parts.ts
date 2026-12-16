import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { inventoryKeys } from "../api/inventory.keys";
import {
  getAlternatesRequest,
  getCatalogueSummaryRequest,
  getPartRequest,
  getPartSourcesRequest,
  getPartStockRequest,
  getPartsRequest,
  getPriceCategoriesRequest,
  getSimilarPartsRequest,
  partQueryRequest,
} from "../api/inventory.api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { PartListParams } from "../types/inventory.types";

export function useParts(params: PartListParams = {}) {
  return useQuery({
    queryKey: inventoryKeys.list(params as Record<string, unknown>),
    queryFn: () => getPartsRequest(params),
    placeholderData: keepPreviousData,
  });
}

export function usePart(id: string) {
  return useQuery({
    queryKey: inventoryKeys.detail(id),
    queryFn: () => getPartRequest(id),
    enabled: !!id,
  });
}

export function usePartAlternates(mainPartId: string | null | undefined) {
  return useQuery({
    queryKey: inventoryKeys.alternates(mainPartId ?? ""),
    queryFn: () => getAlternatesRequest(mainPartId!),
    enabled: !!mainPartId,
  });
}

/** The part's main part and source records (local, used, repaired…), with stock at `branchId`. */
export function usePartSources(partId: string | null | undefined, branchId?: string | null) {
  return useQuery({
    queryKey: inventoryKeys.sources(partId ?? "", branchId),
    queryFn: () => getPartSourcesRequest(partId!, branchId),
    enabled: !!partId,
    staleTime: 30_000,
  });
}

export function usePartStock(partId: string, enabled = true) {
  return useQuery({
    queryKey: inventoryKeys.partStock(partId),
    queryFn: () => getPartStockRequest(partId),
    enabled: !!partId && enabled,
  });
}

/** Runs only once a part number has been submitted. */
export function usePartQuery(partNumber: string, branchId?: string, source?: string) {
  return useQuery({
    queryKey: inventoryKeys.partQuery(partNumber, branchId, source),
    queryFn: () => partQueryRequest(partNumber, branchId, source),
    enabled: partNumber.trim().length > 0,
    retry: false,
  });
}

/**
 * Parts whose number differs from the one being typed only by spaces, hyphens, case or hidden characters
 * (legacy had "0K566 12121" beside "0K56612121"). Waits for the typing to pause.
 */
export function useSimilarParts(partNumber: string, excludeId?: string | null, enabled = true) {
  const typed = useDebouncedValue(partNumber.trim(), 400);
  return useQuery({
    queryKey: inventoryKeys.similar(typed, excludeId),
    queryFn: () => getSimilarPartsRequest(typed, excludeId),
    enabled: enabled && typed.length >= 3,
    staleTime: 30_000,
  });
}

export function useCatalogueSummary() {
  return useQuery({
    queryKey: inventoryKeys.catalogueSummary(),
    queryFn: getCatalogueSummaryRequest,
  });
}

/** Legacy price categories; they rarely change, so cache them for the session. */
export function usePriceCategories() {
  return useQuery({
    queryKey: inventoryKeys.priceCategories(),
    queryFn: getPriceCategoriesRequest,
    staleTime: Infinity,
  });
}
