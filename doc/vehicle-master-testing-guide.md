# One vehicle master: testing guide

What changed: a vehicle is now always a workshop **variant** and **colour**. The workshop model links to its Kia
catalogue model and warranty policy, the variant links to a catalogue generation and engine, and vehicles take
all of these from the links. Background and rules: [vehicle-catalog.md](vehicle-catalog.md#one-vehicle-master).

## Before you start

- Apply migration `20261129100000_vehicle_master_links` (`npx prisma migrate deploy` in `server/`). It only adds
  columns, indexes and checks.
- Sign in as an admin (Settings) and as a service advisor (vehicles and bookings).
- The base seed links workshop models named like a warranty policy (Rio, Sportage and so on) to that policy and
  to the Kia catalogue model of the same name. The demo seed does the same for its three models. Links someone
  already set are kept.

## 1. Link a model (Settings, Workshop masters)

1. Choose **Model** in the master type list, find Sportage and click **Edit**.
2. Under **Vehicle master links**, search the **Kia catalogue model** (type "Sportage") and pick it.
3. Pick the **Warranty policy** (Kia Sportage, KIA-SPG). Inactive policies only show when already chosen.
4. Click **Save model**.

Expected: the toast says "Model SPORTAGE saved. N vehicles were updated to match." Every vehicle of that model now
has the catalogue model and warranty policy. **Remove link** under the search clears the catalogue link.

## 2. Link a variant

1. Choose **Variant**, edit the Sportage variant.
2. Under **Kia catalogue specifications**, pick a **Generation**, then an **Engine** (the engine list is empty until
   a generation is chosen).
3. Click **Save variant**. The toast reports how many vehicles were updated.

Checks:
- A variant whose model has no catalogue link shows "Choose a model linked to the Kia catalogue..." instead of the
  selects.
- Changing the model's catalogue model while a variant still has a generation is refused with
  "1 variant of this model uses a generation of its current catalogue model. Clear the generation on it first".

## 3. Add a vehicle

1. **Vehicles, Add vehicle**. Enter the VIN and click **Save vehicle** without a variant: "Choose the vehicle
   variant" shows beside the Variant field.
2. Pick the variant (search "Sportage"), then the colour. The **Specifications** panel shows the catalogue model,
   generation, engine, fuel, transmission, drivetrain, power, engine size and warranty policy, read-only.
3. Pick a variant of a model with no catalogue link: the panel says the model is not linked yet.
4. Repeat at phone width (390 px): the form stacks in one column with no sideways scrolling.

The inline **Add New Vehicle** form (bookings, New Walk-in, "Add new vehicle for this customer") uses the same
picker. There is no longer a "Vehicle catalogue source" choice or a free-text model.

## 4. Older vehicles

Open a vehicle saved before this change without a variant (for example the seeded LSD-482-KJ) and click **Edit**.
A note says it was saved as "Kia / Sportage / 2.0 EX, without a workshop variant". Other fields can be saved
without choosing one; choosing a variant and colour moves it onto the master (needs the vehicle identity
permission and a reason, as before).

## 5. Warranty

- On a vehicle whose model has a warranty policy, open the warranty details dialog: the policy is read-only with
  "Set by the vehicle's model. Change it in Settings, Workshop masters."
- On an older vehicle without a variant the dialog still offers the policy list.
- **Warranty settings, Models**: the **Workshop models** column lists the models linked to each policy.

## API checks (optional)

- `POST /api/vehicles` with `customModel` or `modelId`: 400 "Choose the vehicle variant. Its model, generation and
  engine come from the variant".
- `POST /api/vehicles` with a `vehicleModelId` different from the variant's policy: 400 "The warranty model comes
  from the vehicle variant...".
- `GET /api/vehicle-catalog/workshop-variants/:id` returns `catalogue` and `warrantyModel`.

## Automated checks

- Server: `npx jest src/modules/vehicle-catalog src/modules/workshop/workshop-master.service.test.ts`.
- Client logic: `node --test test/vehicle-master.test.mjs`.
- Screens: `E2E_TEMPLATE_DB=<a migrated demo template> npx playwright test e2e/vehicle-master.spec.ts` from
  `client/` (the template must have the new migration). Screenshots are saved to `e2e/.results/screens/`.
