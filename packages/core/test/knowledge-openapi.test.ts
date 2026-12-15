import { afterEach, expect, it, vi } from "vitest";
import { PASSAGE_CHARS } from "../src/knowledge/passages.js";
import { docxOf } from "./docx-fixture.js";
import { built, fixture, needs, part, textOf, type Built, type SmePassage } from "./sme/planned.js";

/**
 * Reading API documents (3.3.0, R-08 to R-16).
 *
 * The API is made up (a shop with products). `hunter2` is an example value
 * that must never reach a passage.
 */
const API = (version: string, rest = ""): string =>
  [
    `openapi: ${version}`,
    "info:",
    "  title: Shop API",
    "  version: 1.0.0",
    "paths:",
    "  /products:",
    "    get:",
    "      operationId: listProducts",
    "      summary: List the products",
    "      parameters:",
    "        - name: page",
    "          in: query",
    "          description: The number of the page, from 1.",
    "          schema:",
    "            type: integer",
    "      responses:",
    '        "200":',
    "          description: One page of products.",
    "    post:",
    "      operationId: createProduct",
    "      summary: Create a product",
    "      description: Only an administrator may create a product.",
    "      requestBody:",
    "        required: true",
    "        content:",
    "          application/json:",
    "            schema:",
    '              $ref: "#/components/schemas/Product"',
    "            example:",
    "              name: hunter2 hammer",
    "            examples:",
    "              one:",
    "                value:",
    "                  name: hunter2 pliers",
    "      responses:",
    '        "201":',
    "          description: The product was created.",
    '        "404":',
    '          $ref: "#/components/responses/NotFound"',
    "  /products/{productId}:",
    "    parameters:",
    "      - name: productId",
    "        in: path",
    "        required: true",
    "        description: The id of the product, a ULID.",
    "        schema:",
    "          type: string",
    "    get:",
    "      summary: Read one product",
    "      responses:",
    '        "200":',
    "          description: The product.",
    "          content:",
    "            application/json:",
    "              schema:",
    '                $ref: "#/components/schemas/Product"',
    '        "404":',
    '          $ref: "#/components/responses/NotFound"',
    "components:",
    "  responses:",
    "    NotFound:",
    "      description: Nothing has that id.",
    "      content:",
    "        application/json:",
    "          schema:",
    '            $ref: "#/components/schemas/Error"',
    "  schemas:",
    "    Product:",
    "      type: object",
    "      required: [name, price]",
    "      properties:",
    "        name:",
    "          type: string",
    "          maxLength: 120",
    "          example: hunter2 saw",
    "        price:",
    "          type: number",
    "          minimum: 0",
    "    Error:",
    "      type: object",
    "      properties:",
    "        message:",
    "          type: string",
    "          description: What went wrong, in a sentence.",
    "    Category:",
    "      type: object",
    "      properties:",
    "        name:",
    "          type: string",
    "        sub_categories:",
    "          type: array",
    "          items:",
    '            $ref: "#/components/schemas/Category"',
    "    Remote:",
    "      type: object",
    "      properties:",
    "        elsewhere:",
    '          $ref: "./other.yaml#/X"',
    "        online:",
    '          $ref: "https://example.test/schemas.yaml#/Y"',
    rest,
    "",
  ].join("\n");

const op = (b: Built, name: string): SmePassage => {
  const p = b.passages.find((x) => x.heading[x.heading.length - 1]?.startsWith(name));
  if (!p)
    throw new Error(
      `no passage for ${name}: ${b.passages.map((x) => x.heading.join(">")).join(", ")}`,
    );
  return p;
};

afterEach(() => vi.restoreAllMocks());

part("openapi")("which files are API documents", () => {
  it("T-R-08a: a .yaml with openapi 3.0.3 is read as an API document", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const f = b.files.find((x) => x.file === "docs/api.yaml");
    expect(f?.kind).toBe("api");
    expect(f?.operations).toBe(3);
    expect(f?.schemas).toBe(4);
  });

  it("T-R-08b: a .json with openapi 3.1.0 is read as an API document", async () => {
    const json = JSON.stringify({
      openapi: "3.1.0",
      info: { title: "Shop API", version: "1.0.0" },
      paths: {
        "/products": {
          get: { summary: "List the products", responses: { 200: { description: "One page." } } },
        },
      },
    });
    const b = await built({ "api.json": json });
    expect(b.files.find((x) => x.file === "docs/api.json")?.kind).toBe("api");
    expect(op(b, "GET /products").text).toContain("List the products");
  });

  it("T-R-08e: openapi 3.2.0 is read as an API document", async () => {
    const b = await built({ "api.yml": API("3.2.0") });
    expect(b.files.find((x) => x.file === "docs/api.yml")?.kind).toBe("api");
  });

  it("T-R-08f: openapi 4.0.0 is left out with a reason that names the version", async () => {
    const b = await built({ "api.yaml": API("4.0.0"), "rules.md": "# Rules\n\nOne rule.\n" });
    expect(b.files.some((x) => x.file === "docs/api.yaml")).toBe(false);
    expect(b.skipped.find((s) => s.file === "docs/api.yaml")?.why).toContain("4.0.0");
  });

  it("T-R-08c: another YAML or JSON file is not read and not listed as left out", async () => {
    const b = await built({
      "api.yaml": API("3.0.3"),
      "docker-compose.yml": "services:\n  web:\n    image: nginx\n",
      "package.json": '{ "name": "shop", "version": "1.0.0" }',
    });
    expect(b.files.map((f) => f.file)).toEqual(["docs/api.yaml"]);
    expect(b.skipped).toEqual([]);
    expect(textOf(b)).not.toContain("nginx");
  });

  it("T-R-08d: a YAML file that does not parse is not read, not listed, and nothing is thrown", async () => {
    const b = await built({
      "api.yaml": API("3.0.3"),
      "broken.yaml": "openapi: 3.0.3\npaths:\n  /x: [unclosed\n    - {\n",
    });
    expect(b.files.map((f) => f.file)).toEqual(["docs/api.yaml"]);
    expect(b.skipped).toEqual([]);
  });

  it("T-R-09a: Swagger 2.0 is left out with its reason", async () => {
    const b = await built({
      "old.yaml": 'swagger: "2.0"\ninfo:\n  title: Old\n  version: "1"\npaths: {}\n',
      "rules.md": "# Rules\n\nOne rule.\n",
    });
    expect(b.skipped).toEqual([
      { file: "docs/old.yaml", why: "Swagger 2.0: convert it to OpenAPI 3" },
    ]);
  });
});

part("openapi")("an operation and a schema are each a passage", () => {
  it("T-R-10a: three operations give three passages with their parts", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const ops = b.passages.filter((p) =>
      /^(GET|POST) \//.test(p.heading[p.heading.length - 1] ?? ""),
    );
    expect(ops).toHaveLength(3);
    const create = op(b, "POST /products").text;
    expect(create).toContain("Create a product");
    expect(create).toContain("Only an administrator may create a product.");
    expect(create).toContain("201");
    expect(create).toContain("The product was created.");
    const list = op(b, "GET /products ").text;
    expect(list).toContain("page");
    expect(list).toContain("The number of the page, from 1.");
  });

  it("T-R-10b: a response shared under components.responses is written out, with the schema it names", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const text = op(b, "GET /products/{productId}").text;
    expect(text).toContain("404");
    expect(text).toContain("Nothing has that id.");
    expect(text).toContain("What went wrong, in a sentence.");
    expect(text).not.toContain("#/components/responses/NotFound");
    expect(text).not.toContain("#/components/schemas/Error");
    // The request body of POST holds Product's fields, not the reference.
    const create = op(b, "POST /products").text;
    expect(create).toContain("maxLength");
    expect(create).toContain("120");
    expect(create).not.toContain("#/components/schemas/Product");
  });

  it("T-R-10c: a schema that refers to itself is built, and the inner reference is kept as written", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const text = op(b, "schema Category").text;
    expect(text).toContain("sub_categories");
    expect(text).toContain("#/components/schemas/Category");
    expect(text.length).toBeLessThanOrEqual(PASSAGE_CHARS);
  });

  it("T-R-10d: a parameter declared on the path is in each of its operations", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const text = op(b, "GET /products/{productId}").text;
    expect(text).toContain("productId");
    expect(text).toContain("The id of the product, a ULID.");
  });

  it("T-R-10e: `query` and a method under additionalOperations are operations", async () => {
    const extra = [
      "openapi: 3.2.0",
      "info:",
      "  title: Shop API",
      "  version: 1.0.0",
      "paths:",
      "  /products:",
      "    query:",
      "      summary: Search the products with a body",
      "      responses:",
      '        "200":',
      "          description: The products found.",
      "    additionalOperations:",
      "      COPY:",
      "        summary: Copy the catalogue",
      "        responses:",
      '          "202":',
      "            description: The copy was started.",
      "",
    ].join("\n");
    const b = await built({ "api.yaml": extra });
    expect(b.files[0]?.operations).toBe(2);
    expect(op(b, "QUERY /products").text).toContain("Search the products with a body");
    expect(op(b, "COPY /products").text).toContain("The copy was started.");
  });

  it("T-R-11a: four schemas give four schema passages", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const names = b.passages
      .map((p) => p.heading[p.heading.length - 1] ?? "")
      .filter((h) => h.startsWith("schema "));
    expect(names.sort()).toEqual([
      "schema Category",
      "schema Error",
      "schema Product",
      "schema Remote",
    ]);
  });

  it("T-R-12a: a reference to another file or to an address is kept as written and never opened", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("a network request was made while reading documents");
    });
    const b = await built({
      "api.yaml": API("3.0.3"),
      "other.yaml": "X:\n  type: string\n  description: OTHERFILEWORD\n",
    });
    const text = op(b, "schema Remote").text;
    expect(text).toContain("./other.yaml#/X");
    expect(text).toContain("https://example.test/schemas.yaml#/Y");
    expect(textOf(b)).not.toContain("OTHERFILEWORD");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("T-R-13a: values under example and examples are in no passage", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    expect(textOf(b)).not.toContain("hunter2");
  });

  it("T-R-14a: an operation shows as its method and path with its operationId, and its id leaves that out", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const p = op(b, "POST /products");
    expect(p.heading[p.heading.length - 1]).toBe("POST /products (createProduct)");
    expect(p.id.startsWith("docs/api.yaml#post-products@")).toBe(true);
    // No operationId: the method and path alone.
    const read = op(b, "GET /products/{productId}");
    expect(read.heading[read.heading.length - 1]).toBe("GET /products/{productId}");
    expect(read.id.startsWith("docs/api.yaml#get-products-productid@")).toBe(true);
  });

  it("T-R-14b: a schema shows as `schema Product`", async () => {
    const b = await built({ "api.yaml": API("3.0.3") });
    const p = op(b, "schema Product");
    expect(p.heading[p.heading.length - 1]).toBe("schema Product");
    expect(p.id.startsWith("docs/api.yaml#schema-product@")).toBe(true);
  });

  it("T-R-15a: an operation over the limit is cut between its responses, and each piece names it", async () => {
    const responses = Array.from({ length: 30 }, (_, i) =>
      [
        `        "${400 + i}":`,
        `          description: Refusal number ${i + 1}, given when rule ${i + 1} of the long list of rules is broken by the request.`,
      ].join("\n"),
    ).join("\n");
    const big = [
      "openapi: 3.0.3",
      "info:",
      "  title: Shop API",
      "  version: 1.0.0",
      "paths:",
      "  /orders:",
      "    post:",
      "      operationId: createOrder",
      "      summary: Create an order",
      "      responses:",
      responses,
      "",
    ].join("\n");
    const b = await built({ "api.yaml": big });
    const pieces = b.passages.filter((p) => p.text.includes("Refusal number"));
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) {
      expect(p.text.length).toBeLessThanOrEqual(PASSAGE_CHARS);
      expect(p.heading[p.heading.length - 1]).toBe("POST /orders (createOrder)");
      expect(p.text).toContain("POST /orders");
      // Cut between responses: no response is in two pieces.
      expect(p.text).not.toMatch(/Refusal number \d+, given when rule \d+ of the long list$/);
    }
    const all = pieces.map((p) => p.text).join("\n");
    for (const n of [1, 15, 30]) expect(all).toContain(`Refusal number ${n},`);
    expect(b.files[0]?.operations).toBe(1);
  });

  needs("pdf")("T-R-16a: every passage of every format has the class `specified`", async () => {
    const b = await built({
      "api.yaml": API("3.0.3"),
      "rules.md": "# Rules\n\nPhone must be between 11 and 21 characters.\n",
      "notes.txt": "A note in a text file about the checkout.\n",
      "guide.docx": docxOf(["# Guide", "The guide says how a customer registers."]),
      "claims.pdf": fixture("text.pdf"),
    });
    expect(new Set(b.files.map((f) => f.kind))).toEqual(new Set(["api", "text", "word", "pdf"]));
    expect(b.passages.length).toBeGreaterThan(8);
    for (const p of b.passages) expect(p.class).toBe("specified");
  });
});
