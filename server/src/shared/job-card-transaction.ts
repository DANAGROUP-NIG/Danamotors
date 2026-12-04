// JobCard actions hold row locks while checking gates and recording workflow history.
// Use one budget for both the action and its workspace read.
export const JOB_CARD_TRANSACTION = { maxWait: 10000, timeout: 30000 } as const;
