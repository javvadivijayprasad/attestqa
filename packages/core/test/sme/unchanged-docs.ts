import { docxOf } from "../docx-fixture.js";

/**
 * Documents of the kinds 3.2.0 reads, and the searches a run made over them.
 * What 3.2.0 gave for them is recorded in `test/fixtures/sme/recorded-3.2.0.json`
 * (written by `test/sme/record-3.2.0.ts` with the 3.2.0 code, on 14 Dec 2026).
 * 3.3.0 must give the same (R-01, N-02, S-10).
 *
 * The Word file has a table and no numbered list: a numbered list is the one
 * thing 3.3.0 reads differently (R-22).
 */
const section = (n: number): string =>
  [
    `## Rule ${n}`,
    "",
    `Rule ${n} of the booking form says that field ${n} is required, holds at most ${n * 10} characters, ` +
      `and is refused with the message "Field ${n} is not valid" when it is longer.`,
    "",
  ].join("\n");

export const UNCHANGED_DOCS: Record<string, string | Buffer> = {
  "rules.md": [
    "# Contact form",
    "",
    "Rules for the form on the home page.",
    "",
    "## Phone",
    "",
    "Phone must be between 11 and 21 characters.",
    "",
    "## Email",
    "",
    "Email must be a well-formed address.",
    "",
    "## Subject",
    "",
    "Subject must be between 5 and 100 characters.",
    "",
    "## Sending",
    "",
    "To send a message:",
    "",
    "1. Open the home page.",
    "2. Fill in the name, the email address, the phone, the subject and the message.",
    "3. Choose Submit.",
    "",
    "> Thanks for getting in touch",
    "",
  ].join("\n"),
  "booking.md": [
    "# Booking form",
    "",
    ...Array.from({ length: 12 }, (_, i) => section(i + 1)),
  ].join("\n"),
  "notes.txt": [
    "Notes on the booking dates.",
    "",
    "A booking needs a check-in date and a check-out date. The check-out date must be after the",
    "check-in date. A room that is taken on those dates is refused.",
    "",
  ].join("\n"),
  "checkout.docx": docxOf([
    "# Checkout rules",
    "Rules for the checkout of the shop.",
    "## Postal code",
    "The postal code must be 5 digits and nothing else.",
    "Field | Rule",
    "First name | required, at most 40 characters",
    "Last name | required, at most 20 characters",
    "## Cart",
    "The badge shows the number of items in the cart.",
  ]),
};

export const UNCHANGED_QUERIES = [
  "phone length",
  "subject characters",
  "check-out date after check-in",
  "postal code digits",
  "first name at most characters",
  "field required message not valid",
  "send a message steps",
  "badge items cart",
  "refund policy",
];
