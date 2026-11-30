import { STAFF_GUIDES, type GuideKey, type StaffGuide } from "./staff-guides";

const ROLE_GUIDES: Record<string, GuideKey> = {
  serviceadviser: "advisor",
  serviceadvisor: "advisor",
  workshopmanager: "supervisor",
  generalworkshopmanager: "supervisor",
  technician: "technician",
  // There is no separate service engineer: anyone still holding that role sees the technician guide.
  engineer: "technician",
  warrantyofficer: "warranty",
  storeofficer: "store",
  branchstoremanager: "store",
  generalstoremanager: "store",
  billingofficer: "cashier",
  billingmanager: "cashier",
  generalbillingmanager: "cashier",
};

/** The guide a person sees first: their own role's, or the overview for managers, admins and everyone else. */
export function defaultGuideFor(role: string | null | undefined): GuideKey {
  const normalised = (role ?? "").toLowerCase().replace(/[\s_-]/g, "");
  return ROLE_GUIDES[normalised] ?? "overview";
}

/** The guide named in the address bar (?guide=cashier), or null when it is missing or unknown. */
export function guideFromParam(value: string | null | undefined): GuideKey | null {
  return STAFF_GUIDES.some((guide) => guide.key === value) ? (value as GuideKey) : null;
}

export function guideByKey(key: GuideKey): StaffGuide {
  return STAFF_GUIDES.find((guide) => guide.key === key) ?? STAFF_GUIDES[0];
}

export interface TextPart {
  text: string;
  strong: boolean;
}

/** Splits "Press **Save receipt** now" into plain and bold parts; an unpaired ** stays as text. */
export function textParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /\*\*([^*]+)\*\*/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index), strong: false });
    parts.push({ text: match[1], strong: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), strong: false });
  return parts;
}
