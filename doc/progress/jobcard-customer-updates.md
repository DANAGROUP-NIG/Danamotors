# JobCard and customer updates

- Enquiry search copy now names the registration number. The existing search fields are unchanged.
- Customer forms reuse the existing fields and validation feedback. Postal code is removed from booking completion, customer records and consumers. The separate migration drops only the customer postal-code column.
- JobCard opening and check-in reuse the customer request editor with a full-width description field. Booking details retain the optional picker. The add-request action focuses the first editable field.
- The parts queue and JobCard panel reuse the current loading, empty, error, quantity validation, pending and success states. The queue uses the existing permission-denied message layout. The server checks the issuer role before either service-job issue action.
- The migration ran on disposable localhost PostgreSQL and preserved synthetic customer rows with populated and empty postal codes. The seeded browser environment was unavailable, so desktop, mobile and print layouts were not visually verified.
