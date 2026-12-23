import { z } from "zod";
import { CustomerOrderStatus, SaleTaxForm, TransportMode } from "@prisma/client";
import { qtyNumber } from "../../shared/quantity";

const uuid = (label: string) => z.string().uuid(`Invalid ${label}`);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const quantity = qtyNumber().positive("Quantity must be above zero");

export const idParamSchema = z.object({ params: z.object({ id: uuid("ID") }) });

export const customerSearchSchema = z.object({
  query: z.object({ search: z.string().trim().min(1).max(60) }),
});

export const partSearchSchema = z.object({
  query: z.object({ search: z.string().trim().min(2).max(50), branchId: uuid("branch ID") }),
});

/** Legacy Counter Sale "Sales Executive" dropdown. */
export const salesExecutivesSchema = z.object({
  query: z.object({ branchId: uuid("branch ID") }),
});

// ── Customer purchase orders ────────────────────────────────────────────────

export const createOrderSchema = z.object({
  body: z.object({
    branchId: uuid("selling branch ID"),
    customerId: uuid("customer ID"),
    customerRefNo: optionalText(60),
    customerRefDate: z.coerce.date().optional(),
    validTill: z.coerce.date().optional(),
    remarks: optionalText(500),
    // Pick available stock straight away (legacy HHDC CPO download).
    pick: z.boolean().optional(),
    lines: z
      .array(z.object({ partId: uuid("part ID"), quantity }))
      .min(1, "Add at least one part")
      .max(500, "An order can have at most 500 lines")
      .refine((lines) => new Set(lines.map((l) => l.partId)).size === lines.length, "Each part can appear only once"),
  }),
});

export const listOrdersSchema = z.object({
  query: z.object({
    status: z.nativeEnum(CustomerOrderStatus).optional(),
    customerId: uuid("customer ID").optional(),
    billable: z.enum(["true", "false"]).optional(),
    search: z.string().trim().max(50).optional(),
    branchId: uuid("branch ID").optional(),
  }),
});

export const pickOrderSchema = z.object({
  params: z.object({ id: uuid("CPO ID") }),
  body: z
    .object({
      lines: z.array(z.object({ lineId: uuid("CPO line ID"), quantity: qtyNumber().nonnegative() })).optional(),
    })
    .default({}),
});

export const cancelSchema = z.object({
  params: z.object({ id: uuid("ID") }),
  body: z.object({ remark: z.string().trim().min(1, "A cancellation remark is required").max(500) }),
});

const day = z.string().date("Use a YYYY-MM-DD date");

/** Legacy Customer Purchase Order Cancellation. */
export const pendingOrderLinesSchema = z.object({
  query: z.object({
    branchId: uuid("branch ID"),
    customerId: uuid("customer ID").optional(),
    from: day.optional(),
    to: day.optional(),
    search: z.string().trim().max(40).optional(),
  }),
});

export const cancelOrderLinesSchema = z.object({
  body: z.object({
    lineIds: z.array(uuid("CPO line ID")).min(1, "Select at least one line to cancel").max(2000),
    remark: z.string().trim().min(1, "A cancellation remark is required").max(500),
  }),
});

// ── Counter sales ───────────────────────────────────────────────────────────

const percent = (label: string) => z.number().min(0, `${label} cannot be negative`).max(100, `${label} cannot exceed 100%`).optional();
/** Legacy line trade discount % (csissue.discountper) and handling % (csissue.handlingper). */
const lineCharges = { tradeDiscountPercent: percent("Trade discount"), handlingPercent: percent("Handling") };

export const createCounterSaleSchema = z.object({
  body: z
    .object({
      branchId: uuid("selling branch ID"),
      customerId: uuid("customer ID"),
      cashDiscountPercent: z.number().min(0).max(100).optional(),
      cashDiscountAmount: z.number().nonnegative().optional(),
      salesExecutiveId: uuid("sales executive ID").optional(),
      transportMode: z.nativeEnum(TransportMode).optional(),
      transporter: optionalText(100),
      grNumber: optionalText(40),
      grDate: z.coerce.date().optional(),
      numberOfCases: z.number().int().nonnegative().optional(),
      notes: optionalText(500),
      // Legacy tax form: L (VAT sale, the default) or X (transfer without VAT).
      taxForm: z.nativeEnum(SaleTaxForm).optional(),
      // Lines from the customer's open CPOs.
      lines: z
        .array(z.object({ orderLineId: uuid("CPO line ID"), quantity, ...lineCharges }))
        .max(500)
        .refine((lines) => new Set(lines.map((l) => l.orderLineId)).size === lines.length, "Each order line can appear only once")
        .default([]),
      // Parts billed without a CPO (legacy counter sale with no customer order, as Lagos billed).
      parts: z
        .array(z.object({ partId: uuid("part ID"), quantity, ...lineCharges }))
        .max(500)
        .refine((parts) => new Set(parts.map((p) => p.partId)).size === parts.length, "Each part can appear only once")
        .default([]),
    })
    .refine((b) => b.lines.length + b.parts.length > 0, { message: "Add at least one order line or part to bill", path: ["lines"] })
    .refine((b) => b.lines.length + b.parts.length <= 500, { message: "A bill can have at most 500 lines", path: ["lines"] })
    .refine((b) => b.cashDiscountPercent === undefined || b.cashDiscountAmount === undefined, {
      message: "Enter the cash discount as a percentage or an amount, not both",
      path: ["cashDiscountAmount"],
    }),
});

export const listCounterSalesSchema = z.object({
  query: z.object({
    customerId: uuid("customer ID").optional(),
    search: z.string().trim().max(50).optional(),
    branchId: uuid("branch ID").optional(),
  }),
});

// ── Sale returns ────────────────────────────────────────────────────────────

export const createReturnSchema = z.object({
  params: z.object({ id: uuid("counter sale ID") }),
  body: z.object({
    reason: optionalText(500),
    lines: z
      .array(z.object({ invoiceLineId: uuid("bill line ID"), quantity }))
      .min(1, "Select at least one line to return")
      .refine((lines) => new Set(lines.map((l) => l.invoiceLineId)).size === lines.length, "Each bill line can appear only once"),
  }),
});

// ── Cases and packing list (legacy Case Creation / Packing List Cum Gate Pass for Counter Sale) ──

export const packCounterSaleSchema = z.object({
  params: z.object({ id: uuid("counter sale ID") }),
  body: z
    .object({
      transportMode: z.nativeEnum(TransportMode).optional(),
      waybillNumber: optionalText(30),
      courierName: optionalText(60),
      consignmentWeight: z.number().nonnegative().optional(),
      /** Legacy Courier Date; defaults to the packing date. */
      courierDate: z.coerce.date().optional(),
      packerName: optionalText(60),
      remarks: optionalText(500),
      /** Several cases; each bill line's case quantities add up to what is left of it after returns. One case when left out. */
      cases: z
        .array(
          z.object({
            packerName: optionalText(60),
            weight: z.number().nonnegative().optional(),
            lines: z
              .array(z.object({ invoiceLineId: uuid("bill line ID"), quantity }))
              .min(1, "A case must contain at least one part"),
          }),
        )
        .max(100)
        .optional(),
    })
    .default({}),
});

export type PackCounterSaleInput = z.infer<typeof packCounterSaleSchema>["body"];
