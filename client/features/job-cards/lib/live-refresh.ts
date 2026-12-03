import type { QueryClient } from "@tanstack/react-query";
import { jobCardKeys } from "../api/job-card.keys";

/** How often an open job-flow screen asks the server for changes, matching the notification bell. */
export const JOB_FLOW_REFRESH_MS = 10_000;

/**
 * Every job-flow query (the job page and its steps, the board, the job card list, My jobs, parts to
 * issue) follows other people's work without a browser refresh: it reloads on every visit, when the
 * tab comes back into view, and every few seconds while the screen is open and visible.
 */
export function followJobFlow(client: QueryClient) {
  client.setQueryDefaults(jobCardKeys.all, {
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: JOB_FLOW_REFRESH_MS,
  });
}
