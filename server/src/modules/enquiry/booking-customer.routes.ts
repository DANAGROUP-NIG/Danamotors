import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { validateRequest } from "../../middleware/requestValidator";
import prisma from "../../prisma/client";

const credentials = z.object({
  customerId: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[a-z\d][a-z\d._/-]*$/i, "Enter a valid customer ID")
    .transform((code) => code.toUpperCase()),
  email: z
    .string()
    .trim()
    .max(254)
    .email()
    .transform((email) => email.toLowerCase()),
});

const searchSchema = z.object({ body: credentials });
const detailSchema = searchSchema.extend({
  params: z.object({ id: z.string().uuid() }),
});

function matchingCustomer({
  customerId,
  email,
}: z.infer<typeof credentials>): Prisma.CustomerWhereInput {
  return {
    mergedIntoId: null,
    partyStatus: "CUSTOMER",
    OR: [{ account: null }, { account: { isActive: true } }],
    code: { equals: customerId, mode: "insensitive" },
    email,
  };
}

const router = Router();
const limit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: "error",
    statusCode: 429,
    message: "Too many customer ID lookups. Please try again later.",
  },
});

router.use("/booking-customers", limit, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.post(
  "/booking-customers/search",
  validateRequest(searchSchema),
  async (req, res, next) => {
    try {
      const customer = await prisma.customer.findFirst({
        where: matchingCustomer(credentials.parse(req.body)),
        select: { id: true, code: true, firstName: true, lastName: true },
      });
      const data = customer?.code
        ? [
            {
              id: customer.id,
              customerId: customer.code,
              firstName: customer.firstName,
              lastName: customer.lastName,
            },
          ]
        : [];
      res.json({ status: "success", statusCode: 200, data });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/booking-customers/:id",
  validateRequest(detailSchema),
  async (req, res, next) => {
    try {
      const data = await prisma.customer.findFirst({
        where: {
          id: req.params.id,
          ...matchingCustomer(credentials.parse(req.body)),
        },
        select: {
          firstName: true,
          lastName: true,
          email: true,
          phoneNumber: true,
          vehicles: {
            where: { registrationNumber: { not: null, notIn: [""] } },
            orderBy: { registrationNumber: "asc" },
            select: {
              registrationNumber: true,
              make: true,
              model: true,
              year: true,
              vin: true,
              customMake: true,
              customModel: true,
              manufactureYear: true,
            },
          },
        },
      });
      const contact = data && {
        ...data,
        vehicles: data.vehicles.flatMap((vehicle) => {
          const registrationNumber = vehicle.registrationNumber?.trim();
          return registrationNumber
            ? [
                {
                  registrationNumber,
                  make: vehicle.make || vehicle.customMake,
                  model: vehicle.model || vehicle.customModel,
                  year: vehicle.year ?? vehicle.manufactureYear,
                  vin: vehicle.vin,
                },
              ]
            : [];
        }),
      };
      res.json({ status: "success", statusCode: 200, data: contact });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
