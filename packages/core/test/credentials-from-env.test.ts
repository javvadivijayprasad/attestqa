import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bdd2PwTools, credentialsFromEnv } from "../src/mcp/adapters/bdd2pw.js";
import type { CommandRunner } from "../src/mcp/adapters/process.js";

/**
 * A generated step that types a credential's name types its value instead
 * (3.1.0). Run 20261207T231024Z-46030010 (story 211): the feature said
 * `enter "AQA_APP_PASS" into the Password field`, the generated spec typed
 * those letters, and the suite failed twice before the agent corrected it.
 */
// The two lines of that run's generated spec, and the step title above them.
const GENERATED = [
  'test("AC-3 Locked account is refused with a locked message", async ({ page }) => {',
  "  const loginPage = new LoginPage(page);",
  '  await test.step("When I enter \\"locked_out_user\\" into the Username field", async () => {',
  '    await loginPage.usernameInput.fill("locked_out_user");',
  "  });",
  '  await test.step("When I enter \\"AQA_APP_PASS\\" into the Password field", async () => {',
  "    // @bdd2pw lane=rule rule=rule-27",
  '    await loginPage.passwordInput.fill("AQA_APP_PASS");',
  "  });",
  "});",
].join("\n");

describe("a typed credential name becomes a read of the variable", () => {
  it("in the generated spec of the run: the value only, the step's title and other values kept", () => {
    const r = credentialsFromEnv(GENERATED);
    expect(r.replaced).toBe(1);
    expect(r.text).toContain(
      'await loginPage.passwordInput.fill(process.env["AQA_APP_PASS"] ?? "");',
    );
    expect(r.text).toContain('test.step("When I enter \\"AQA_APP_PASS\\" into the Password field"');
    expect(r.text).toContain('fill("locked_out_user")');
  });

  it("with or without brackets, for the user too, in fill, type and pressSequentially", () => {
    const r = credentialsFromEnv(
      [
        'await a.fill("[AQA_APP_USER]");',
        "await b.type('AQA_APP_PASS');",
        'await c.pressSequentially("[AQA_APP_PASS]", { delay: 10 });',
      ].join("\n"),
    );
    expect(r.replaced).toBe(3);
    expect(r.text).toBe(
      [
        'await a.fill(process.env["AQA_APP_USER"] ?? "");',
        'await b.type(process.env["AQA_APP_PASS"] ?? "");',
        'await c.pressSequentially(process.env["AQA_APP_PASS"] ?? "", { delay: 10 });',
      ].join("\n"),
    );
  });

  it("leaves everything else: a longer value, another name, a check, an existing read", () => {
    const same = [
      'await a.fill("AQA_APP_PASS and more");',
      'await a.fill("MY_PASSWORD");',
      'await expect(page.getByText("AQA_APP_PASS")).toBeVisible();',
      'await a.fill(process.env["AQA_APP_PASS"] ?? "");',
    ].join("\n");
    expect(credentialsFromEnv(same)).toEqual({ text: same, replaced: 0 });
  });
});

describe("bdd2pw.scaffold applies it to what the generator wrote", () => {
  const scaffold = async (spec: string) => {
    const ws = mkdtempSync(join(tmpdir(), "aqa-cred-"));
    mkdirSync(join(ws, "features"));
    writeFileSync(join(ws, "features", "signing-in.feature"), "Feature: Signing in\n");
    const fn: CommandRunner = async () => {
      mkdirSync(join(ws, "tests"), { recursive: true });
      writeFileSync(join(ws, "tests", "signing-in.spec.ts"), spec);
      return { code: 0, stdout: "wrote 1 spec", stderr: "" };
    };
    const out = await new Bdd2PwTools(ws, { runner: fn }).call("bdd2pw", "scaffold", {
      feature: "features/signing-in.feature",
      url: "https://shop.example/",
    });
    return {
      result: out.result as { credentials?: string; wrote?: string[] },
      onDisk: readFileSync(join(ws, "tests", "signing-in.spec.ts"), "utf8"),
    };
  };

  it("the spec on disk reads the variable, and the result says so", async () => {
    const { result, onDisk } = await scaffold(GENERATED);
    expect(onDisk).toContain('fill(process.env["AQA_APP_PASS"] ?? "")');
    expect(onDisk).not.toContain('fill("AQA_APP_PASS")');
    expect(result.credentials).toMatch(/^1 step\(s\) that typed the name/);
    expect(result.wrote?.some((f) => f.endsWith("signing-in.spec.ts"))).toBe(true);
  });

  it("a spec with no such step is left byte for byte, and nothing is said", async () => {
    const plain = GENERATED.replace('"AQA_APP_PASS");', '"secret";').replace(
      '\\"AQA_APP_PASS\\"',
      '\\"x\\"',
    );
    const { result, onDisk } = await scaffold(plain);
    expect(onDisk).toBe(plain);
    expect(result.credentials).toBeUndefined();
  });
});
