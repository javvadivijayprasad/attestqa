import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject, parseConfigText } from "../src/config.js";
import { configWithSetup, currentSetup } from "../src/setup/existing.js";
import { readValues, saveSetup, SetupError } from "../src/setup/web.js";
import { startServer, type Serving } from "../src/serve/server.js";

/**
 * The set-up screen on a project that is already set up (9 Dec 2026, the
 * SauceDemo recording with Jira and OpenAI): the form opened empty, and a model
 * name changed on it was not saved — "Nothing needed to change" — so the next
 * run used the old model. The secrets below are made up.
 */
const folder = (): { dir: string; config: string } => {
  const dir = mkdtempSync(join(tmpdir(), "aqa-setup-existing-"));
  return { dir, config: join(dir, "ai-quality.config.yaml") };
};
const TYPED = {
  tracker: "jira",
  trackerUrl: "https://acme.atlassian.net",
  email: "tester@acme.example",
  trackerToken: "jira-SECRET-1",
  scope: "SCRUM",
  model: "openai",
  modelName: "gpt-4o",
  modelKey: "sk-SECRET-2",
  tokens: 1500000,
  appUrl: "https://www.saucedemo.com",
  appUser: "standard_user",
  appPass: "secret sauce #1",
  browsers: ["chromium"],
};
/** What the page sends back when nothing is retyped: the shown values, and no secret. */
const SHOWN = { ...TYPED, trackerToken: "", modelKey: "", appPass: "" };

function setUp(): { dir: string; config: string } {
  const f = folder();
  saveSetup(f.dir, f.config, readValues(TYPED));
  // What a person adds by hand, or under Settings and Documents, after the first set-up.
  writeFileSync(
    f.config,
    readFileSync(f.config, "utf8") + '  knowledge:\n    paths: ["docs/requirements"] # ours\n',
  );
  return f;
}
const load = async (config: string) =>
  agentConfigFromObject(await parseConfigText(readFileSync(config, "utf8"), ".yaml"), config);

describe("set-up on a project that is set up: what the form shows", () => {
  it("there is nothing to show before the first save", async () => {
    const { dir, config } = folder();
    expect(await currentSetup(dir, config)).toBeUndefined();
  });

  it("shows the tracker, the model, the scope, the address and the spend limit, and no secret", async () => {
    const { dir, config } = setUp();
    const cur = await currentSetup(dir, config);
    expect(cur).toEqual({
      tracker: "jira",
      trackerUrl: "https://acme.atlassian.net",
      project: "",
      email: "tester@acme.example",
      scope: "SCRUM",
      model: "openai",
      modelName: "gpt-4o",
      modelEndpoint: "",
      tokens: 1500000,
      appUrl: "https://www.saucedemo.com",
      appUser: "standard_user",
    });
    expect(JSON.stringify(cur)).not.toMatch(/SECRET|secret sauce/);
  });

  it("reads an Azure DevOps project with Claude the same way", async () => {
    const { dir, config } = folder();
    saveSetup(
      dir,
      config,
      readValues({
        tracker: "ado",
        trackerUrl: "https://dev.azure.com/acme",
        project: "shop",
        trackerToken: "pat-SECRET-1",
        scope: "100-400",
        model: "anthropic",
        modelKey: "sk-ant-SECRET-2",
        tokens: 900000,
        appUrl: "http://localhost:3000",
        browsers: ["chromium"],
      }),
    );
    expect(await currentSetup(dir, config)).toMatchObject({
      tracker: "ado",
      trackerUrl: "https://dev.azure.com/acme",
      project: "shop",
      scope: "100-400",
      model: "anthropic",
      modelName: "claude-sonnet-4-6",
      tokens: 900000,
      appUrl: "http://localhost:3000",
    });
  });
});

describe("set-up on a project that is set up: what a save changes", () => {
  it("nothing, when the form is sent back as it was shown", async () => {
    const { dir, config } = setUp();
    expect(await configWithSetup(dir, config, readValues(SHOWN))).toBeUndefined();
  });

  it("the model name alone: gpt-4o becomes gpt-5.5 and every other line stays", async () => {
    const { dir, config } = setUp();
    const before = readFileSync(config, "utf8");
    const change = await configWithSetup(
      dir,
      config,
      readValues({ ...SHOWN, modelName: "gpt-5.5" }),
    );
    expect(change?.changed).toEqual(["the model (gpt-4o → gpt-5.5)"]);
    const lines = (t: string) => t.split(/\r?\n/);
    const differing = lines(change?.text ?? "").filter((l, i) => l !== lines(before)[i]);
    expect(differing).toEqual(["    name: gpt-5.5"]);
    // Written by the save, and a run loads it.
    const saved = saveSetup(dir, config, readValues({ ...SHOWN, modelName: "gpt-5.5" }), {
      ...(change ? { configChange: change } : {}),
    });
    expect(saved.written).toEqual(["ai-quality.config.yaml"]);
    expect(saved.notes.join(" ")).toContain("changed the model (gpt-4o → gpt-5.5)");
    const cfg = await load(config);
    expect(cfg.model).toMatchObject({ provider: "openai", name: "gpt-5.5" });
    expect(cfg.knowledge?.paths).toEqual(["docs/requirements"]);
    expect(readFileSync(config, "utf8")).toContain('paths: ["docs/requirements"] # ours');
  });

  it("the project key, the application's address and the spend limit", async () => {
    const { dir, config } = setUp();
    const change = await configWithSetup(
      dir,
      config,
      readValues({ ...SHOWN, scope: "shop", appUrl: "https://shop.example.test/", tokens: 800000 }),
    );
    expect(change?.changed).toEqual([
      "the stories it may work on (SHOP-*)",
      "the application's address (https://shop.example.test)",
      "the spend limit (800000 tokens)",
    ]);
    writeFileSync(config, change?.text ?? "");
    const cfg = await load(config);
    expect(cfg.scope.work_items).toEqual(["SHOP-*"]);
    expect(cfg.scope.urls).toEqual(["https://shop.example.test"]);
    expect(cfg.budgets.tokens).toBe(800000);
    expect(cfg.model).toMatchObject({ provider: "openai", name: "gpt-4o" });
  });

  it("another provider: the whole model entry is written for it", async () => {
    const { dir, config } = setUp();
    const change = await configWithSetup(
      dir,
      config,
      readValues({ ...SHOWN, model: "anthropic", modelName: "" }),
    );
    writeFileSync(config, change?.text ?? "");
    const cfg = await load(config);
    expect(cfg.model).toMatchObject({ provider: "anthropic", name: "claude-sonnet-4-6" });
    expect(cfg.scope.work_items).toEqual(["SCRUM-*"]);
  });

  it("an empty field is not a change, and a missing spend limit is not 1,500,000", async () => {
    const { dir, config } = setUp();
    writeFileSync(
      config,
      readFileSync(config, "utf8").replace("tokens: 1500000", "tokens: 700000"),
    );
    const blank = { tracker: "jira", model: "openai", browsers: ["chromium"] };
    expect(await configWithSetup(dir, config, readValues(blank), false)).toBeUndefined();
  });

  it("a value that will not do is refused at its field, and no file is written", async () => {
    const { dir, config } = setUp();
    const before = readFileSync(config, "utf8");
    const refused = async (values: Record<string, unknown>): Promise<SetupError> => {
      try {
        await configWithSetup(dir, config, readValues(values));
      } catch (e) {
        return e as SetupError;
      }
      throw new Error("was not refused");
    };
    expect((await refused({ ...SHOWN, scope: "every story" })).field).toBe("scope");
    expect((await refused({ ...SHOWN, model: "gateway", modelName: "m1" })).field).toBe(
      "modelEndpoint",
    );
    expect(readFileSync(config, "utf8")).toBe(before);
  });
});

describe("set-up on a project that is set up: through the server", () => {
  let serving: Serving | undefined;
  afterEach(async () => {
    await serving?.close();
    serving = undefined;
  });

  it("the screen gets the saved values, saves a changed model name, and never a secret back", async () => {
    const { dir, config } = setUp();
    serving = await startServer({
      ctx: { configFile: config, workspace: dir, ledgerRoot: join(dir, ".aqa") },
      version: "9.9.9",
      port: 0,
    });
    const s = serving;
    const call = async (path: string, body?: unknown) => {
      const r = await fetch(s.url + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "x-aqa-token": s.token,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, text: await r.text() };
    };
    const state = await call("api/setup");
    expect(JSON.parse(state.text).current).toMatchObject({ model: "openai", modelName: "gpt-4o" });

    const same = await call("api/setup/save", { values: SHOWN });
    expect(JSON.parse(same.text).written).toEqual([]);

    const saved = await call("api/setup/save", { values: { ...SHOWN, modelName: "gpt-5.5" } });
    expect(saved.status).toBe(200);
    expect(JSON.parse(saved.text).written).toEqual(["ai-quality.config.yaml"]);
    expect(JSON.parse((await call("api/setup")).text).current.modelName).toBe("gpt-5.5");
    expect((await load(config)).model).toMatchObject({ name: "gpt-5.5" });

    const bad = await call("api/setup/save", { values: { ...SHOWN, scope: "every story" } });
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.text).field).toBe("scope");
    for (const r of [state, same, saved, bad]) expect(r.text).not.toMatch(/SECRET|secret sauce/);
  });
});
