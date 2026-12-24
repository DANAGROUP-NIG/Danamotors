import {
  createPartMasterSchema,
  updatePartMasterSchema,
  listPartsQuerySchema,
  stockQuerySchema,
  updateStockLocationSchema,
} from "./inventory.validation";

const validCreateInput = {
  partNumber: "ENG-OIL-5W30",
  name: "Toyota 5W-30 Engine Oil (4L)",
  uom: "Litre",
  unitRate: 4500,
};

describe("stockQuerySchema", () => {
  it("accepts and coerces a bounded search result limit", () => {
    expect(
      stockQuerySchema.parse({ query: { search: "oil", limit: "20" } }).query
        .limit,
    ).toBe(20);
  });

  it("rejects stock search limits above 100", () => {
    expect(() =>
      stockQuerySchema.parse({ query: { search: "oil", limit: "101" } }),
    ).toThrow();
  });
});

describe("createPartMasterSchema", () => {
  it("should accept valid input with all required fields", async () => {
    const result = await createPartMasterSchema.parseAsync({
      body: validCreateInput,
      query: {},
      params: {},
    });
    expect(result.body).toMatchObject(validCreateInput);
  });

  it("should reject invalid partStatus values", async () => {
    await expect(
      createPartMasterSchema.parseAsync({
        body: { ...validCreateInput, partStatus: "INVALID" },
        query: {},
        params: {},
      }),
    ).rejects.toThrow();
  });

  it("should reject negative unitRate", async () => {
    await expect(
      createPartMasterSchema.parseAsync({
        body: { ...validCreateInput, unitRate: -1 },
        query: {},
        params: {},
      }),
    ).rejects.toThrow("Unit rate must be greater than zero");
  });

  it('should reject missing required fields', async () => {
    const { partNumber, ...missingNumber } = validCreateInput;
    await expect(
      createPartMasterSchema.parseAsync({
        body: missingNumber,
        query: {},
        params: {},
      }),
    ).rejects.toThrow();
  });

  it('should drop a client-supplied part code, which the server generates', async () => {
    const result = await createPartMasterSchema.parseAsync({
      body: { ...validCreateInput, partCode: 'CLIENT-CODE' },
      query: {},
      params: {},
    });
    expect(result.body).not.toHaveProperty('partCode');
  });

  it('should reject maxLevel less than minLevel', async () => {
    await expect(
      createPartMasterSchema.parseAsync({
        body: { ...validCreateInput, minLevel: 10, maxLevel: 5 },
        query: {},
        params: {},
      }),
    ).rejects.toThrow(
      "Maximum level must be greater than or equal to minimum level",
    );
  });

  it("should accept optional fields", async () => {
    const input = {
      ...validCreateInput,
      taxCategory: "VAT",
      minLevel: 10,
      maxLevel: 100,
      reorderQty: 50,
      partStatus: "ACTIVE" as const,
    };
    const result = await createPartMasterSchema.parseAsync({
      body: input,
      query: {},
      params: {},
    });
    expect(result.body).toMatchObject(input);
  });
});

describe("updatePartMasterSchema", () => {
  it("should accept partial updates", async () => {
    const result = await updatePartMasterSchema.parseAsync({
      body: { name: "Updated name" },
      query: {},
      params: { id: "550e8400-e29b-41d4-a716-446655440000" },
    });
    expect(result.body).toEqual({ name: "Updated name" });
  });

  it("should enforce min/max level cross-field rule on update", async () => {
    await expect(
      updatePartMasterSchema.parseAsync({
        body: { minLevel: 10, maxLevel: 5 },
        query: {},
        params: { id: "550e8400-e29b-41d4-a716-446655440000" },
      }),
    ).rejects.toThrow(
      "Maximum level must be greater than or equal to minimum level",
    );
  });
});

describe("listPartsQuerySchema", () => {
  it("should accept valid query parameters", async () => {
    const result = await listPartsQuerySchema.parseAsync({
      body: {},
      query: {
        partStatus: "ACTIVE",
        page: "2",
        limit: "50",
      },
      params: {},
    });
    expect(result.query).toMatchObject({
      partStatus: "ACTIVE",
      page: 2,
      limit: 50,
    });
  });

  it("should reject invalid partStatus query", async () => {
    await expect(
      listPartsQuerySchema.parseAsync({
        body: {},
        query: { partStatus: "UNKNOWN" },
        params: {},
      }),
    ).rejects.toThrow();
  });
});

describe("legacy part master fields", () => {
  const base = { partNumber: "0001217203", name: "RING-SNAP", uom: "NOS", unitRate: 1021.14 };

  it("accepts the legacy classification and ordering fields", async () => {
    const result = await createPartMasterSchema.parseAsync({
      body: { ...base, vehicleSystem: "GEN", vehicleGroup: "SER", applicableModels: ["X5", "X3"], moq: 2000, conversionFactor: 1,
        basicRate: 51.33, nspDate: "2023-11-14", nlaDate: null, blockReserve: true, topMover: true },
    });
    expect(result.body.applicableModels).toEqual(["X5", "X3"]);
    expect(result.body.nspDate).toEqual(new Date("2023-11-14"));
  });

  it("rejects a zero MOQ or conversion factor", async () => {
    await expect(createPartMasterSchema.parseAsync({ body: { ...base, moq: 0 } })).rejects.toThrow();
    await expect(createPartMasterSchema.parseAsync({ body: { ...base, conversionFactor: 0 } })).rejects.toThrow();
  });
});

describe("updateStockLocationSchema", () => {
  const params = { branchId: "c92ccb46-d083-5ec1-8e86-ebdd56060439", partId: "c92ccb46-d083-5ec1-8e86-ebdd56060440" };
  it("takes a 40-character bin card, as legacy PARTBAL.bincard (CPD keeps several bins in it)", () => {
    const binCard = "8C2/20A4/16D1/8C2/16D1/WH-4-KP1/WH-5-KP2"; // 40
    expect(updateStockLocationSchema.safeParse({ params, body: { binCard } }).success).toBe(true);
    expect(updateStockLocationSchema.safeParse({ params, body: { binCard: binCard + "X" } }).success).toBe(false);
  });
});
