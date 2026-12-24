import { z } from 'zod';

export const branchIdParamSchema = z.object({
  params: z.object({
    id: z.string().uuid('Invalid branch ID'),
  }),
});

export const createBranchSchema = z.object({
  body: z.object({
    name: z.string().min(1, 'Branch name is required'),
    address: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    country: z.string().optional(),
    phoneNumber: z.string().optional(),
    phone2: z.string().trim().max(40).optional(),
    fax: z.string().trim().max(40).optional(),
    email: z.string().email('Invalid email address').optional(),
    code: z.string().trim().min(1, 'Code cannot be empty').max(10, 'Code must be 10 characters or less').transform((v) => v.toUpperCase()).optional(),
    shortName: z.string().trim().max(20, 'Short name must be 20 characters or less').optional(),
    parentBranchId: z.string().uuid('Invalid parent branch ID').optional(),
  }),
});

/** Optional text that an empty value (or null) clears. */
const clearable = (max = 500) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

export const updateBranchSchema = z.object({
  body: z.object({
    name: z.string().min(1, 'Branch name is required').optional(),
    // Contact fields: an empty value clears the field.
    address: clearable(),
    city: clearable(),
    state: clearable(),
    country: clearable(),
    phoneNumber: clearable(),
    phone2: clearable(40),
    fax: clearable(40),
    email: z.union([z.string().trim().email('Invalid email address'), z.literal('')]).transform((v) => v || null).nullable().optional(),
    code: z.string().trim().max(10, 'Code must be 10 characters or less').transform((v) => (v ? v.toUpperCase() : null)).nullable().optional(),
    shortName: z.string().trim().max(20, 'Short name must be 20 characters or less').transform((v) => v || null).nullable().optional(),
    parentBranchId: z.string().uuid('Invalid parent branch ID').nullable().optional(),
    // Legacy control1.roundmrn: round vendor MRN and MRN return totals to the naira.
    roundMrnTotal: z.boolean().optional(),
    // Legacy Control4.RoundSRN: round SRN (transfer receipt) totals to the naira.
    roundSrnTotal: z.boolean().optional(),
    // The Central Parts Department; only one branch can be marked.
    isCentralStore: z.boolean().optional(),
    // Listed in the sidebar branch switcher (off for store locations inside a branch).
    showInSwitcher: z.boolean().optional(),
    // Activate / Deactivate on the Branches page. An inactive branch leaves every dropdown and the switcher.
    isActive: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().uuid('Invalid branch ID'),
  }),
});
