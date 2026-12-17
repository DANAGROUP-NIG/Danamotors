# Banks (Finance → Banks)

Replaces the legacy **Bank Master** (`BankMast`). In legacy it sat in the vehicle-sales masters menu (`MSSL`),
but workshop receipts used it: `rechead.bank` holds the bank picked on every transfer, cheque and draft receipt.

## What it does

- Lists every receiving bank with its code, account number, receipts (not cancelled) and the date it was last used.
- **Add bank**: name and an optional 10-digit NUBAN account number. The code is generated the legacy way, first
  letter of the name plus a running number (`A0004` Access, `Z0001` Zenith). The code never changes.
- **Edit**: rename or change the account number. Old receipts follow the bank, so a typo fix shows everywhere.
- **Deactivate / Reactivate**: an inactive bank is no longer offered on receipts but stays on old receipts and in
  the Receipt Register's bank filter (marked "inactive"). Banks are never deleted. The last active bank cannot be
  deactivated, because POS, transfer and cheque receipts need one.
- Permission `bank:manage` (Accountant, Account Officer / Manager / General Account Manager, SuperAdmin). Changes go
  to the change log (`Bank_change_log` trigger), so Settings → Audit log shows who changed what.

## Upgrades on legacy

Kia Plaza's `BankMast` has 218 rows for about 20 banks (ACCESS 15+ times, ZENITH about 20, junk such as `545`,
`0`, `Z`): staff added a row whenever they could not find a bank. Here:

- **Duplicate guard.** Names are compared without case, punctuation, "Bank", "PLC", "Ltd", "Nig." and similar
  words, so "ACCESS", "Access Bank PLC." and "ACCESS BANK NIG. LTD" are one bank. Same bank and same account is
  refused (reactivate the existing one instead). Same bank with a different account (a second Dana account at that
  bank) is allowed after the user confirms the warning.
- Names need at least two letters; account numbers must be 10 digits.
- Receipt pickers show the account number next to the name, so two accounts at one bank can be told apart.
- Legacy's address, phone, contact person and `OwnBank` fields are not carried over: none hold real data
  (`OwnBank` is 0 on every row).

Tally is unchanged: every non-cash receipt posts to the one `BANK` account mapping (see doc/billing.md).

## API

`GET /api/finance/banks` (active; `?includeInactive=true` for all), `GET /api/finance/banks/master` (with usage),
`POST /api/finance/banks`, `PUT /api/finance/banks/:id`. Errors: 409 `BANK_DUPLICATE`, 409 `BANK_SIMILAR` (send
`confirmSimilar: true` to add anyway), 400 when deactivating the last active bank.
