/**
 * Rules for Finance → Banks (legacy Bank Master, `BankMast`, which lived in the vehicle-sales menu).
 *
 * Legacy let staff add a bank whenever they could not find one, so Kia Plaza ended up with 218 rows for
 * about 20 banks (ACCESS 15+ times, ZENITH about 20 times, junk such as "545" and "Z"). These helpers
 * keep the legacy code style and stop those duplicates. See doc/banks.md.
 */

/** Words that do not tell two banks apart: "ACCESS", "Access Bank PLC." and "ACCESS BANK NIG. LTD" are one bank. */
const NOISE_WORDS = new Set(["PLC", "LTD", "LIMITED", "NIG", "NIGERIA", "NG", "OF", "THE", "AND", "CO", "COMPANY", "INTERNATIONAL"]);

/** Comparison key for a bank name: "Access Bank PLC." → "ACCESS", "ECOBANK NIG. PLC" → "ECO", "GTBank" → "GT". */
export function bankNameKey(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word && !NOISE_WORDS.has(word));
  return words.join("").replace(/BANK/g, "");
}

/** Code letter: the first letter of the name, as legacy did (A0004 ACCESS, Z0017 ZENITH). */
export function bankCodeLetter(name: string): string {
  return name.trim().toUpperCase().match(/[A-Z]/)?.[0] ?? "X";
}

/** Next legacy-style code for the letter, e.g. A0004 and A0007 taken → A0008. Codes of any other shape are ignored. */
export function nextBankCode(letter: string, existingCodes: string[]): string {
  const pattern = new RegExp(`^${letter}(\\d{4})$`);
  const highest = existingCodes.reduce((max, code) => {
    const match = code.match(pattern);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  if (highest >= 9999) throw new Error(`No free bank code left for ${letter}`);
  return `${letter}${String(highest + 1).padStart(4, "0")}`;
}

/** Nigerian NUBAN account numbers are 10 digits. Blank means "not recorded". */
export function normaliseAccountNumber(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").replace(/\s+/g, "");
  return trimmed ? trimmed : null;
}

export type BankLike = { id: string; code: string; name: string; accountNumber: string | null; active: boolean };

/**
 * Same bank and same account = a duplicate (never allowed). Same bank, different account = a look-alike:
 * a second account at that bank is allowed, but only once the user confirms it.
 */
export function findBankClash(candidate: { id?: string; name: string; accountNumber: string | null }, banks: BankLike[]) {
  const key = bankNameKey(candidate.name);
  const sameBank = banks.filter((bank) => bank.id !== candidate.id && key !== "" && bankNameKey(bank.name) === key);
  const duplicate = sameBank.find((bank) => (bank.accountNumber ?? null) === candidate.accountNumber) ?? null;
  return { duplicate, similar: duplicate ? [] : sameBank };
}
