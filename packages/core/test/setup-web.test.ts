import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject, loadDotEnv, parseConfigText } from "../src/config.js";
import { modelRoute, renderConfig, renderEnv } from "../src/setup/init.js";
import {
  envValue,
  envValuesOf,
  mergeEnv,
  readValues,
  renderPlaywrightConfig,
  saveSetup,
  SetupError,
  setupState,
  testConnection,
  type Fetcher,
} from "../src/setup/web.js";
import { startServer, type Serving } from "../src/serve/server.js";

const folder = (): { dir: string; config: string } => {
  const dir = mkdtempSync(join(tmpdir(), "aqa-setup-"));
  return { dir, config: join(dir, "ai-quality.config.yaml") };
};

// The values a person types for the shop of the 7 Dec 2026 user test (SauceDemo,
// Azure DevOps, OpenAI). The secrets are made up.
const TYPED = {
  tracker: "ado",
  trackerUrl: "https://dev.azure.com/acme/",
  project: "shop",
  trackerToken: "pat-SECRET-1",
  scope: "100-400",
  model: "openai",
  modelName: "gpt-5.5",
  modelKey: "sk-SECRET-2",
  tokens: 1200000,
  appUrl: "https://www.saucedemo.com",
  appUser: "standard_user",
  appPass: "secret sauce #1",
  browsers: ["chromium", "firefox", "webkit"],
};

describe("set-up from the page: what is written", () => {
  it("an empty folder gets the four files, and a run can load them", async () => {
    const { dir, config } = folder();
    expect(setupState(dir, config)).toMatchObject({
      needed: true,
      hasEnv: false,
      envSet: [],
      writable: true,
    });
    const r = saveSetup(dir, config, readValues(TYPED));
    expect(r.written).toEqual([
      ".gitignore",
      ".env",
      "ai-quality.config.yaml",
      "playwright.config.ts",
    ]);
    expect(r.missing).toEqual([]);
    // .gitignore covers .env.
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^\.env$/m);
    // The config is one a run loads: OpenAI, the range, the address, the budget.
    const c = agentConfigFromObject(await parseConfigText(readFileSync(config, "utf8"), ".yaml"));
    expect(c.model).toEqual({ provider: "openai", name: "gpt-5.5" });
    expect(c.scope.work_items).toEqual(["100-400"]);
    expect(c.scope.urls).toEqual(["https://www.saucedemo.com"]);
    expect(c.budgets.tokens).toBe(1200000);
    // .env is read back by the run's own loader, value for value.
    const env: NodeJS.ProcessEnv = {};
    loadDotEnv(join(dir, ".env"), env);
    expect(env).toMatchObject({
      AZURE_DEVOPS_ORG_URL: "https://dev.azure.com/acme",
      AZURE_DEVOPS_PROJECT: "shop",
      AZURE_DEVOPS_PAT: "pat-SECRET-1",
      OPENAI_API_KEY: "sk-SECRET-2",
      AQA_APP_URL: "https://www.saucedemo.com",
      AQA_APP_USER: "standard_user",
      AQA_APP_PASS: "secret sauce #1",
    });
    // No secret is in the config or the Playwright config.
    for (const f of ["ai-quality.config.yaml", "playwright.config.ts"])
      expect(readFileSync(join(dir, f), "utf8")).not.toMatch(/SECRET|secret sauce/);
    const pw = readFileSync(join(dir, "playwright.config.ts"), "utf8");
    for (const want of [
      'name: "webkit"',
      'video: "retain-on-failure"',
      'trace: "retain-on-failure"',
    ])
      expect(pw).toContain(want);
    // Afterwards the state names what is set, and never a value.
    const after = setupState(dir, config);
    expect(after.needed).toBe(false);
    expect(after.envSet).toContain("AZURE_DEVOPS_PAT");
    expect(JSON.stringify(after)).not.toMatch(/SECRET|secret sauce/);
  });

  it("a second save changes only what was typed, and keeps the old .env beside the new", () => {
    const { dir, config } = folder();
    saveSetup(dir, config, readValues(TYPED));
    writeFileSync(join(dir, ".env"), readFileSync(join(dir, ".env"), "utf8") + "MY_OWN=kept\n");
    // Nothing typed but the tracker and model choice: nothing changes.
    const blank = { tracker: "ado", model: "openai", browsers: ["chromium"] };
    const same = saveSetup(dir, config, readValues(blank));
    expect(same.written).toEqual([]);
    expect(same.kept).toEqual([".env", "ai-quality.config.yaml", "playwright.config"]);
    // A new token replaces the old one; the config and the Playwright config stay.
    const again = saveSetup(dir, config, readValues({ ...blank, trackerToken: "pat-NEW" }), {
      now: () => new Date("2026-12-07T18:00:00Z"),
    });
    expect(again.written).toEqual([".env"]);
    expect(again.notes.join(" ")).toContain(".env.before_setup_20261207T180000Z.bak");
    const env = envValuesOf(readFileSync(join(dir, ".env"), "utf8"));
    expect(env["AZURE_DEVOPS_PAT"]).toBe("pat-NEW");
    expect(env["OPENAI_API_KEY"]).toBe("sk-SECRET-2");
    expect(env["MY_OWN"]).toBe("kept");
    expect(
      envValuesOf(readFileSync(join(dir, ".env.before_setup_20261207T180000Z.bak"), "utf8"))[
        "AZURE_DEVOPS_PAT"
      ],
    ).toBe("pat-SECRET-1");
    // The config is replaced only when asked.
    const before = readFileSync(config, "utf8");
    saveSetup(dir, config, readValues({ ...TYPED, scope: "1-5" }));
    expect(readFileSync(config, "utf8")).toBe(before);
    saveSetup(dir, config, readValues({ ...TYPED, scope: "1-5" }), { replaceConfig: true });
    expect(readFileSync(config, "utf8")).toContain('work_items: ["1-5"]');
  });

  it("writes nothing when a value will not do", () => {
    const { dir, config } = folder();
    for (const bad of [
      { ...TYPED, scope: "all of them" },
      { ...TYPED, appUrl: "" },
      { ...TYPED, modelName: "" },
    ])
      expect(() => saveSetup(dir, config, readValues(bad))).toThrow(SetupError);
    expect(readdirSync(dir)).toEqual([]);
    for (const bad of [
      { ...TYPED, appUrl: 'http://x/"\n  destructive: execute' },
      { ...TYPED, appUrl: "http://x/ #" },
      { ...TYPED, modelName: "gpt\n  provider: local" },
      { ...TYPED, modelName: "a b" },
      { ...TYPED, tracker: "trello" },
      { ...TYPED, model: "bard" },
      { ...TYPED, browsers: [] },
      { ...TYPED, browsers: ["netscape"] },
      { ...TYPED, tokens: 5 },
      { ...TYPED, trackerToken: "a\nB=1" },
      { ...TYPED, tracker: "jira", trackerUrl: "http://jira.example.com" },
      { ...TYPED, appPass: 12 },
    ])
      expect(() => readValues(bad)).toThrow(SetupError);
  });

  it("writes a value so every reader of .env gets it back", () => {
    expect(envValue("plain-Value_1")).toBe("plain-Value_1");
    expect(envValue("two words")).toBe('"two words"');
    expect(envValue("a#b")).toBe('"a#b"');
    expect(envValue('say "hi"')).toBe("'say \"hi\"'");
    expect(() => envValue(`both ' and "`)).toThrow(SetupError);
    const merged = mergeEnv("# mine\r\nA=1\r\nB=\r\n", [
      ["B", "x y"],
      ["C", "3"],
    ]);
    expect(merged).toBe('# mine\r\nA=1\r\nB="x y"\r\nC=3\r\n');
    expect(envValuesOf(merged)).toEqual({ A: "1", B: "x y", C: "3" });
    // The placeholders of the template are not values.
    expect(envValuesOf(renderEnv("ado", "http://localhost:3000"))).toEqual({
      AQA_APP_URL: "http://localhost:3000",
    });
  });

  it("aqa init knows OpenAI too, as the sixth choice", async () => {
    expect(modelRoute("6")).toBe("openai");
    expect(modelRoute("5")).toBe("copilot");
    const text = renderConfig({
      tracker: "ado",
      scope: "1-9",
      url: "http://localhost:3000",
      model: "openai",
      modelName: "gpt-5.5",
    });
    expect(text).toContain("provider: openai");
    expect(text).toContain("tokens: 1500000");
    expect(renderEnv("ado", "http://localhost:3000", "openai")).toContain("OPENAI_API_KEY=");
    expect(() =>
      renderConfig({ tracker: "ado", scope: "1-9", url: "http://localhost:3000", model: "openai" }),
    ).toThrow(/model's name/);
  });

  it("the Playwright config names the browsers ticked", () => {
    const one = renderPlaywrightConfig(["firefox"]);
    expect(one).toContain('devices["Desktop Firefox"]');
    expect(one).not.toContain("chromium");
  });
});

describe("set-up from the page: testing a connection", () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const answering =
    (status: number, type = "application/json"): Fetcher =>
    async (url, init) => {
      calls.push({ url, headers: init.headers });
      return { status, headers: { get: () => type } };
    };
  afterEach(() => calls.splice(0));

  it("asks Azure DevOps for the project, with the token typed", async () => {
    const { dir } = folder();
    const r = await testConnection("tracker", readValues(TYPED), dir, answering(200));
    expect(r).toEqual({
      ok: "yes",
      message: "Azure DevOps accepted the token and found project shop",
    });
    expect(calls[0]?.url).toBe("https://dev.azure.com/acme/_apis/projects/shop?api-version=7.1");
    expect(calls[0]?.headers["authorization"]).toBe(
      `Basic ${Buffer.from(":pat-SECRET-1").toString("base64")}`,
    );
    // A token it does not accept gets a sign-in page, not a 401.
    expect(
      (await testConnection("tracker", readValues(TYPED), dir, answering(203, "text/html"))).ok,
    ).toBe("no");
    expect(
      (await testConnection("tracker", readValues(TYPED), dir, answering(404))).message,
    ).toContain("no project named shop");
  });

  it("uses what .env holds for a field left empty, and says nothing of it", async () => {
    const { dir, config } = folder();
    saveSetup(dir, config, readValues(TYPED));
    const blank = readValues({ tracker: "ado", model: "openai", browsers: ["chromium"] });
    const r = await testConnection("model", blank, dir, answering(200), {});
    expect(r).toEqual({ ok: "yes", message: "OpenAI accepted the key" });
    expect(calls[0]?.headers["authorization"]).toBe("Bearer sk-SECRET-2");
    const refused = await testConnection("model", blank, dir, answering(401), {});
    expect(refused).toEqual({ ok: "no", message: "OpenAI refused the key" });
    const app = await testConnection("app", blank, dir, answering(200, "text/html"), {});
    expect(app.message).toBe("https://www.saucedemo.com answered (HTTP 200)");
    for (const x of [r, refused, app]) expect(JSON.stringify(x)).not.toContain("SECRET");
  });

  // 7 Dec 2026, the first try with real keys: .env held an expired OpenAI key, the shell
  // another that worked, and the day's runs had used the shell's.
  it("tests what a run would use: the environment before .env, and says so", async () => {
    const { dir, config } = folder();
    saveSetup(dir, config, readValues(TYPED), { ambient: {} });
    const blank = readValues({ tracker: "ado", model: "openai", browsers: ["chromium"] });
    const shell = { OPENAI_API_KEY: "sk-SHELL-SECRET", AZURE_DEVOPS_PAT: "pat-SECRET-1" };
    const r = await testConnection("model", blank, dir, answering(200), shell);
    expect(calls[0]?.headers["authorization"]).toBe("Bearer sk-SHELL-SECRET");
    expect(r.message).toBe(
      "OpenAI accepted the key. Tested with OPENAI_API_KEY as set in this computer's environment, which a run uses before .env",
    );
    // The same value in both places is nothing to remark on; a typed key is what is tested.
    expect((await testConnection("tracker", blank, dir, answering(200), shell)).message).toBe(
      "Azure DevOps accepted the token and found project shop",
    );
    await testConnection(
      "model",
      readValues({ ...TYPED, modelKey: "sk-TYPED" }),
      dir,
      answering(200),
      shell,
    );
    expect(calls[2]?.headers["authorization"]).toBe("Bearer sk-TYPED");
    // Saving a key the environment overrides is said, by name.
    const saved = saveSetup(dir, config, readValues({ ...TYPED, modelKey: "sk-NEW" }), {
      ambient: shell,
    });
    expect(saved.notes.join(" ")).toContain(
      "OPENAI_API_KEY is also set in this computer's environment",
    );
    expect(JSON.stringify([r, saved])).not.toContain("SECRET");
  });

  it("Jira, Anthropic, and what cannot be told from here", async () => {
    const { dir } = folder();
    const jira = readValues({
      ...TYPED,
      tracker: "jira",
      trackerUrl: "https://acme.atlassian.net",
      email: "qa@acme.example",
      trackerToken: "tok",
      model: "anthropic",
      modelKey: "k",
    });
    expect((await testConnection("tracker", jira, dir, answering(200))).ok).toBe("yes");
    expect(calls[0]?.url).toBe("https://acme.atlassian.net/rest/api/3/myself");
    expect((await testConnection("tracker", jira, dir, answering(401))).message).toBe(
      "Jira refused the email or the token",
    );
    expect((await testConnection("model", jira, dir, answering(200))).message).toBe(
      "Anthropic accepted the key",
    );
    expect(calls[2]?.headers["x-api-key"]).toBe("k");
    const gateway = readValues({
      ...TYPED,
      model: "gateway",
      modelEndpoint: "https://gw.example/v1",
    });
    expect((await testConnection("model", gateway, dir, answering(404))).ok).toBe("unknown");
    expect(
      (
        await testConnection(
          "model",
          readValues({ ...TYPED, model: "copilot" }),
          dir,
          answering(200),
          {},
        )
      ).ok,
    ).toBe("unknown");
    expect(
      (
        await testConnection(
          "model",
          readValues({ ...TYPED, modelKey: "" }),
          dir,
          answering(200),
          {},
        )
      ).message,
    ).toBe("paste the key first");
    const down: Fetcher = async () => {
      throw Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } });
    };
    expect((await testConnection("app", jira, dir, down)).message).toBe(
      "https://www.saucedemo.com: could not connect (ENOTFOUND)",
    );
    await expect(testConnection("everything", jira, dir, answering(200), {})).rejects.toThrow(
      SetupError,
    );
  });
});

describe("set-up from the page: the server", () => {
  let serving: Serving | undefined;
  afterEach(async () => {
    await serving?.close();
    serving = undefined;
  });

  it("starts in a folder with no config, saves the set-up, and never sends a secret back", async () => {
    const { dir, config } = folder();
    const asked: string[] = [];
    serving = await startServer({
      ctx: { configFile: config, workspace: dir, ledgerRoot: join(dir, ".aqa") },
      version: "9.9.9",
      port: 0,
      fetcher: async (url) => {
        asked.push(url);
        return { status: 200, headers: { get: () => "application/json" } };
      },
    });
    const s = serving;
    const call = async (path: string, body?: unknown, token: string | null = s.token) => {
      const r = await fetch(s.url + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(token ? { "x-aqa-token": token } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, text: await r.text() };
    };
    expect(JSON.parse((await call("api/state")).text).setupNeeded).toBe(true);
    expect(JSON.parse((await call("api/setup")).text)).toMatchObject({ needed: true, envSet: [] });
    // Without the page's token nothing is tested or written.
    expect((await call("api/setup/save", { values: TYPED }, null)).status).toBe(403);
    expect(existsSync(join(dir, ".env"))).toBe(false);
    // A value that will not do is said, as a 400.
    const bad = await call("api/setup/save", { values: { ...TYPED, scope: "everything" } });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain("not an Azure DevOps work item id or range");

    const tested = await call("api/setup/test", { part: "tracker", values: TYPED });
    expect(JSON.parse(tested.text).ok).toBe("yes");
    expect(asked).toEqual(["https://dev.azure.com/acme/_apis/projects/shop?api-version=7.1"]);

    const saved = await call("api/setup/save", { values: TYPED });
    expect(saved.status).toBe(200);
    expect(JSON.parse(saved.text).written).toContain(".env");
    const state = await call("api/state");
    expect(JSON.parse(state.text).setupNeeded).toBe(false);
    const after = await call("api/setup");
    for (const r of [tested, saved, state, after, await call("api/settings")])
      expect(r.text).not.toMatch(/SECRET|secret sauce/);
  });
});

// The full test of 9 Dec 2026, on a Playwright project of the user's own with Jira and an
// OpenAI key that had expired overnight.
describe("set-up from the page: a refusal a person can act on", () => {
  const JIRA = {
    ...TYPED,
    tracker: "jira",
    trackerUrl: "https://acme.atlassian.net",
    email: "qa@acme.example",
    trackerToken: "tok-SECRET-3",
    scope: "SCRUM",
  };
  const refusal = (values: Record<string, unknown>): SetupError => {
    const { dir, config } = folder();
    try {
      saveSetup(dir, config, readValues(values));
    } catch (e) {
      expect(readdirSync(dir)).toEqual([]);
      return e as SetupError;
    }
    throw new Error("the save was not refused");
  };

  it("names the empty field in the words the screen uses for that tracker", () => {
    const jira = refusal({ ...JIRA, scope: "" });
    expect(jira.message).toBe("give the Jira project key it may work in (for example SHOP)");
    expect(jira.field).toBe("scope");
    const ado = refusal({ ...TYPED, scope: "" });
    expect(ado.message).toContain("say which stories it may work on");
    expect(ado.field).toBe("scope");
  });

  it("says which field every other refused value is in", () => {
    expect(refusal({ ...JIRA, scope: "all of them" }).field).toBe("scope");
    expect(refusal({ ...JIRA, appUrl: "" }).field).toBe("appUrl");
    expect(refusal({ ...JIRA, modelName: "" }).field).toBe("modelName");
    expect(refusal({ ...JIRA, model: "gateway", modelEndpoint: "" }).field).toBe("modelEndpoint");
  });

  it("sends the field with the 400, so the page can point at it", async () => {
    const { dir, config } = folder();
    const serving: Serving = await startServer({
      ctx: { configFile: config, workspace: dir, ledgerRoot: join(dir, ".aqa") },
      version: "9.9.9",
      port: 0,
    });
    try {
      const r = await fetch(serving.url + "api/setup/save", {
        method: "POST",
        headers: { "x-aqa-token": serving.token, "content-type": "application/json" },
        body: JSON.stringify({ values: { ...JIRA, scope: "" } }),
      });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({
        message: "give the Jira project key it may work in (for example SHOP)",
        field: "scope",
      });
    } finally {
      await serving.close();
    }
  });

  it("says why a key was refused when the provider says so, and never repeats its sentence", async () => {
    const { dir } = folder();
    const refusing =
      (code: string | undefined): Fetcher =>
      async () => ({
        status: 401,
        headers: { get: () => "application/json" },
        json: async () => ({
          error: { message: "Incorrect API key provided: sk-SECRET-2", ...(code ? { code } : {}) },
        }),
      });
    const openai = readValues(TYPED);
    const expired = await testConnection("model", openai, dir, refusing("expired_secret_key"));
    expect(expired).toEqual({
      ok: "no",
      message: "OpenAI refused the key: it has expired; create a new key",
    });
    const unknown = await testConnection("model", openai, dir, refusing("invalid_api_key"));
    expect(unknown.message).toContain("not a key this provider knows");
    // A code this version does not know, or none: the plain line, as before.
    for (const code of ["something_new", undefined]) {
      const r = await testConnection("model", openai, dir, refusing(code));
      expect(r.message).toBe("OpenAI refused the key");
    }
    for (const r of [expired, unknown]) expect(r.message).not.toContain("SECRET");
  });
});
