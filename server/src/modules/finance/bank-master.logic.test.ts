import { bankCodeLetter, bankNameKey, findBankClash, nextBankCode, normaliseAccountNumber } from "./bank-master.logic";

const bank = (id: string, code: string, name: string, accountNumber: string | null = null, active = true) => ({ id, code, name, accountNumber, active });

describe("bank master rules", () => {
  it("treats the legacy spellings of one bank as the same bank", () => {
    // Real Kia Plaza BankMast rows that were all one bank.
    expect(new Set(["ACCESS", "ACCESS BANK PLC.", "Access Bank", "ACCESS BANK NIG. LTD"].map(bankNameKey))).toEqual(new Set(["ACCESS"]));
    expect(bankNameKey("ZENITH BANK PLC")).toBe(bankNameKey("ZENITH"));
    expect(bankNameKey("ECOBANK NIG. PLC")).toBe(bankNameKey("ECO"));
    expect(bankNameKey("FIRST BANK OF NIG PLC")).toBe(bankNameKey("FIRSTBANK"));
    expect(bankNameKey("UNION BANK OF NG. PLC")).toBe(bankNameKey("Union Bank"));
    expect(bankNameKey("Sterling Bank")).not.toBe(bankNameKey("Stanbic IBTC Bank"));
    expect(bankNameKey("Bank PLC")).toBe("");
  });

  it("builds legacy codes from the first letter and the next free number", () => {
    expect(bankCodeLetter("  zenith bank")).toBe("Z");
    expect(bankCodeLetter("9mobile bank")).toBe("M");
    expect(nextBankCode("A", ["A0004", "A0007", "AB123", "00013"])).toBe("A0008");
    expect(nextBankCode("Z", [])).toBe("Z0001");
    expect(() => nextBankCode("Q", ["Q9999"])).toThrow("No free bank code");
  });

  it("strips spaces from account numbers and treats blank as not recorded", () => {
    expect(normaliseAccountNumber(" 0123 456 789 ")).toBe("0123456789");
    expect(normaliseAccountNumber("  ")).toBeNull();
    expect(normaliseAccountNumber(undefined)).toBeNull();
  });

  it("blocks the same bank and account, and flags another account at the same bank", () => {
    const banks = [bank("1", "A0004", "Access Bank", "0123456789"), bank("2", "Z0001", "Zenith Bank", null, false)];
    expect(findBankClash({ name: "ACCESS BANK PLC.", accountNumber: "0123456789" }, banks).duplicate?.code).toBe("A0004");
    expect(findBankClash({ name: "ZENITH", accountNumber: null }, banks).duplicate?.code).toBe("Z0001");
    const second = findBankClash({ name: "Access", accountNumber: "9999999999" }, banks);
    expect(second.duplicate).toBeNull();
    expect(second.similar.map((row) => row.code)).toEqual(["A0004"]);
    expect(findBankClash({ name: "Wema Bank", accountNumber: null }, banks)).toEqual({ duplicate: null, similar: [] });
    // Editing a bank does not clash with itself.
    expect(findBankClash({ id: "1", name: "Access Bank PLC", accountNumber: "0123456789" }, banks)).toEqual({ duplicate: null, similar: [] });
  });
});
