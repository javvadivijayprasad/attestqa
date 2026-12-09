/**
 * Set-up from the web page (`aqa serve`, the "Set up" screen): the same two
 * files `aqa init` writes, plus the values a person would otherwise type into
 * `.env` by hand, and a check of each connection before a run is spent on it.
 *
 * ── What it keeps ──
 *  - `.env` in the project folder stays the only place a credential is kept.
 *    The generated tests and Playwright read it; so does a run in CI.
 *  - A credential goes one way: from the page into the file. Nothing here
 *    returns a value that was read from `.env` — only whether a name is set.
 *  - `.gitignore` is made to cover `.env` BEFORE `.env` is written.
 *  - A value already in `.env` is replaced only by a value typed for it, and
 *    the file as it was is kept beside it first (`.env.before_setup_<time>.bak`,
 *    which `.env.*` in `.gitignore` covers).
 *  - `ai-quality.config.yaml` is written when there is none, and replaced only
 *    when asked.
 */
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  CONFIG_FILE,
  MODEL_ROUTES,
  envNames,
  missingIgnores,
  normaliseUrl,
  renderConfig,
  renderEnv,
  scopeEntry,
  unsetNames,
  type ModelRoute,
  type Tracker,
} from "./init.js";

export const BROWSERS = ["chromium", "firefox", "webkit"] as const;
export type Browser = (typeof BROWSERS)[number];

/** What the page sends. Every field is text as typed; an empty one means "leave as it is". */
export interface SetupValues {
  tracker: Tracker;
  /** Azure DevOps: the organisation address. Jira: the site address. */
  trackerUrl: string;
  /** Azure DevOps only: the project's name. */
  project: string;
  /** Jira only: the account's email. */
  email: string;
  /** The PAT or API token. */
  trackerToken: string;
  /** Azure DevOps: an id or a range. Jira: the project key. */
  scope: string;
  model: ModelRoute;
  modelName: string;
  modelEndpoint: string;
  modelKey: string;
  /** The token budget of one run. */
  tokens: number;
  appUrl: string;
  appUser: string;
  appPass: string;
  browsers: Browser[];
}

export interface SetupState {
  workspace: string;
  writable: boolean;
  configFile: string;
  hasConfig: boolean;
  hasEnv: boolean;
  /** Names in `.env` that hold a value. Names only. */
  envSet: string[];
  /** Lines `.gitignore` still needs. Empty means `.env` and `.aqa/` are ignored. */
  ignoresMissing: string[];
  hasPlaywrightConfig: boolean;
  /** True when the folder has no config yet: the page opens on this screen. */
  needed: boolean;
  routes: readonly ModelRoute[];
  browsers: readonly Browser[];
  /** What an address looks like, shown in the empty fields. The page's script holds no address. */
  examples: Record<"ado" | "jira" | "azureOpenai" | "gateway" | "app", string>;
}

const PLAYWRIGHT_CONFIGS = [
  "playwright.config.ts",
  "playwright.config.js",
  "playwright.config.mjs",
];

/** Every name this screen can write. */
const ALL_NAMES = [
  ...new Set(
    (["ado", "jira"] as Tracker[]).flatMap((t) => MODEL_ROUTES.flatMap((m) => envNames(t, m))),
  ),
];

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export function setupState(workspace: string, configFile: string): SetupState {
  let writable = true;
  try {
    accessSync(workspace, constants.W_OK);
  } catch {
    writable = false;
  }
  const envPath = join(workspace, ".env");
  const hasEnv = existsSync(envPath);
  const unset = new Set(unsetNames(readText(envPath), ALL_NAMES));
  const hasConfig = existsSync(configFile);
  return {
    workspace,
    writable,
    configFile,
    hasConfig,
    hasEnv,
    envSet: hasEnv ? ALL_NAMES.filter((n) => !unset.has(n)) : [],
    ignoresMissing: missingIgnores(readText(join(workspace, ".gitignore"))),
    hasPlaywrightConfig: PLAYWRIGHT_CONFIGS.some((f) => existsSync(join(workspace, f))),
    needed: !hasConfig,
    routes: MODEL_ROUTES,
    browsers: BROWSERS,
    examples: {
      ado: "https://dev.azure.com/your-org",
      jira: "https://your-site.atlassian.net",
      azureOpenai: "https://your-resource.openai.azure.com",
      gateway: "https://llm-gateway.company.internal/v1",
      app: "https://www.example.com",
    },
  };
}

// ---------------------------------------------------------------------------
// Reading what the page sent
// ---------------------------------------------------------------------------

/**
 * A value that will not do. `field` is the id of the input on the set-up screen
 * it is about, when there is one: the page says it there and moves to it, so a
 * person is not left looking for which of a dozen fields a line at the foot of
 * the form meant (the full test of 9 Dec 2026: "say which stories it may work
 * on", for a Jira field labelled "Project key it may work in").
 */
export class SetupError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

const text = (v: unknown, max = 2000): string => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new SetupError("every value must be text");
  if (v.length > max) throw new SetupError("a value is too long");
  if (/[\r\n\0]/.test(v)) throw new SetupError("a value cannot contain a line break");
  return v.trim();
};

/** An address that is safe to write between quotes in the config. */
function address(raw: string, what: string): string {
  if (/[\s"'`#\\<>]/.test(raw)) throw new SetupError(`${what}: an address has no spaces or quotes`);
  try {
    return normaliseUrl(raw);
  } catch (e) {
    throw new SetupError(`${what}: ${(e as Error).message}`);
  }
}

export function readValues(raw: unknown): SetupValues {
  if (!raw || typeof raw !== "object") throw new SetupError("nothing was sent");
  const r = raw as Record<string, unknown>;
  const tracker = text(r["tracker"]);
  if (tracker !== "ado" && tracker !== "jira")
    throw new SetupError("the tracker is Azure DevOps or Jira");
  const model = text(r["model"]) || "anthropic";
  if (!(MODEL_ROUTES as readonly string[]).includes(model))
    throw new SetupError("that is not a model provider this version knows");
  const modelName = text(r["modelName"], 120);
  if (modelName && !/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(modelName))
    throw new SetupError("the model name has letters, digits and . _ : / @ - only");
  const tokensRaw = r["tokens"];
  const tokens =
    tokensRaw === undefined || tokensRaw === null || tokensRaw === "" ? 1500000 : tokensRaw;
  if (
    typeof tokens !== "number" ||
    !Number.isInteger(tokens) ||
    tokens < 10000 ||
    tokens > 100000000
  )
    throw new SetupError("the spend limit is a whole number of tokens, 10,000 to 100,000,000");
  const browsersRaw = r["browsers"] ?? ["chromium"];
  if (!Array.isArray(browsersRaw) || browsersRaw.length === 0)
    throw new SetupError("tick at least one browser");
  const browsers = browsersRaw.map((b) => {
    if (!(BROWSERS as readonly unknown[]).includes(b))
      throw new SetupError("the browsers are chromium, firefox and webkit");
    return b as Browser;
  });
  const trackerUrl = text(r["trackerUrl"]);
  const modelEndpoint = text(r["modelEndpoint"]);
  const appUrl = text(r["appUrl"]);
  const project = text(r["project"], 200);
  const v: SetupValues = {
    tracker,
    trackerUrl: trackerUrl ? address(trackerUrl, "the tracker's address") : "",
    project,
    email: text(r["email"], 320),
    trackerToken: text(r["trackerToken"]),
    scope: text(r["scope"], 200),
    model: model as ModelRoute,
    modelName,
    modelEndpoint: modelEndpoint ? address(modelEndpoint, "the model's address") : "",
    modelKey: text(r["modelKey"]),
    tokens,
    appUrl: appUrl ? address(appUrl, "the application's address") : "",
    appUser: text(r["appUser"], 320),
    appPass: text(r["appPass"]),
    browsers: [...new Set(browsers)],
  };
  if (v.tracker === "jira" && v.trackerUrl) {
    const u = new URL(v.trackerUrl);
    if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1")
      throw new SetupError("the Jira address must start with https://");
  }
  return v;
}

// ---------------------------------------------------------------------------
// .env
// ---------------------------------------------------------------------------

const KEY_VAR: Record<ModelRoute, string | undefined> = {
  anthropic: "ANTHROPIC_API_KEY",
  "claude-gateway": "ANTHROPIC_AUTH_TOKEN",
  "azure-openai": "AZURE_OPENAI_API_KEY",
  gateway: "AQA_GATEWAY_API_KEY",
  copilot: undefined,
  openai: "OPENAI_API_KEY",
};

/** The `.env` lines the typed values become. An empty value is left out: it changes nothing. */
export function envEntries(v: SetupValues): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const put = (name: string | undefined, value: string): void => {
    if (name && value) out.push([name, value]);
  };
  if (v.tracker === "jira") {
    put("JIRA_BASE_URL", v.trackerUrl);
    put("JIRA_EMAIL", v.email);
    put("JIRA_API_TOKEN", v.trackerToken);
  } else {
    put("AZURE_DEVOPS_ORG_URL", v.trackerUrl);
    put("AZURE_DEVOPS_PROJECT", v.project);
    put("AZURE_DEVOPS_PAT", v.trackerToken);
  }
  put(KEY_VAR[v.model], v.modelKey);
  if (v.model === "claude-gateway") put("ANTHROPIC_BASE_URL", v.modelEndpoint);
  put("AQA_APP_URL", v.appUrl);
  put("AQA_APP_USER", v.appUser);
  put("AQA_APP_PASS", v.appPass);
  return out;
}

/**
 * A value as one `.env` line reads back the same in attestqa's loader, in
 * Node's (`process.loadEnvFile`, which the written playwright.config.ts uses)
 * and in dotenv: quoted when it holds a space, a `#` or a quote.
 */
export function envValue(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,~-]*$/.test(value)) return value;
  if (!value.includes('"') && !value.includes("\\")) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  throw new SetupError(
    'a value holding both \' and " (or a backslash with ") cannot be written to .env',
  );
}

/** `.env` with these names set, every other line as it was. */
export function mergeEnv(existing: string, entries: Array<[string, string]>): string {
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing.split(/\r?\n/);
  const added: string[] = [];
  for (const [name, value] of entries) {
    const line = `${name}=${envValue(value)}`;
    const at = lines.findIndex((l) => new RegExp(`^\\s*${name}\\s*=`).test(l));
    if (at >= 0) lines[at] = line;
    else added.push(line);
  }
  if (added.length) {
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.push(...added, "");
  }
  return lines.join(eol);
}

/** The values `.env` holds, for a connection test. They never leave this module's callers. */
export function envValuesOf(envText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of envText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    )
      value = value.slice(1, -1);
    if (value && !/your-(site|org)/.test(value)) out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// playwright.config.ts
// ---------------------------------------------------------------------------

const DEVICE: Record<Browser, string> = {
  chromium: "Desktop Chrome",
  firefox: "Desktop Firefox",
  webkit: "Desktop Safari",
};

export function renderPlaywrightConfig(browsers: Browser[]): string {
  const projects = browsers
    .map((b) => `    { name: "${b}", use: { ...devices["${DEVICE[b]}"] } },`)
    .join("\n");
  return `import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Written by attestqa's set-up. Yours to change.
// The application's address and the test account are read from .env, never written here.
if (existsSync(".env") && typeof process.loadEnvFile === "function") process.loadEnvFile(".env");

export default defineConfig({
  testDir: "./tests",
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env["AQA_APP_URL"],
    // What a person looks at when a test fails: kept for failed tests only.
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
${projects}
  ],
});
`;
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export interface SetupSaved {
  written: string[];
  kept: string[];
  notes: string[];
  /** Names a run needs that `.env` still does not set. */
  missing: string[];
}

function writeFileAtomic(file: string, content: string, secret = false): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content, { encoding: "utf8", ...(secret ? { mode: 0o600 } : {}) });
  renameSync(tmp, file);
  if (secret)
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows keeps its own permissions */
    }
}

export function saveSetup(
  workspace: string,
  configFile: string,
  v: SetupValues,
  opts: {
    replaceConfig?: boolean;
    now?: () => Date;
    ambient?: NodeJS.ProcessEnv;
    /**
     * The existing config with the form's changed values set in place
     * (`configWithSetup`, `setup/existing.ts`). Written when the config exists
     * and is not being replaced; without it the config is left as it is.
     */
    configChange?: { text: string; changed: string[] };
  } = {},
): SetupSaved {
  const out: SetupSaved = { written: [], kept: [], notes: [], missing: [] };
  const envPath = join(workspace, ".env");
  const existingEnv = readText(envPath);
  const hadEnv = existsSync(envPath);
  const held = envValuesOf(existingEnv);
  const entries = envEntries(v);

  // The config first, in memory: a scope or an address that will not do stops
  // everything before a file is touched.
  const writeConfig = !existsSync(configFile) || opts.replaceConfig === true;
  let config = "";
  if (writeConfig) {
    const url = v.appUrl || held["AQA_APP_URL"] || "";
    if (!url) throw new SetupError("give the address of the application under test", "appUrl");
    // In the words of the field itself, which differ by tracker.
    if (!v.scope)
      throw new SetupError(
        v.tracker === "jira"
          ? "give the Jira project key it may work in (for example SHOP)"
          : "say which stories it may work on: one id or a range (for example 100-400)",
        "scope",
      );
    try {
      scopeEntry(v.tracker, v.scope);
    } catch (e) {
      throw new SetupError((e as Error).message, "scope");
    }
    if ((v.model === "azure-openai" || v.model === "gateway") && !v.modelEndpoint)
      throw new SetupError("give the address of the model", "modelEndpoint");
    if (
      (v.model === "azure-openai" || v.model === "gateway" || v.model === "openai") &&
      !v.modelName
    )
      throw new SetupError("give the model's name", "modelName");
    try {
      config = renderConfig({
        tracker: v.tracker,
        scope: v.scope,
        url,
        model: v.model,
        ...(v.modelEndpoint ? { modelEndpoint: v.modelEndpoint } : {}),
        ...(v.modelName ? { modelName: v.modelName } : {}),
        tokens: v.tokens,
      });
    } catch (e) {
      throw new SetupError((e as Error).message);
    }
  } else if (v.scope) {
    try {
      scopeEntry(v.tracker, v.scope);
    } catch (e) {
      throw new SetupError((e as Error).message, "scope");
    }
  }
  if (!hadEnv && !v.appUrl)
    throw new SetupError("give the address of the application under test", "appUrl");
  const nextEnv = mergeEnv(
    hadEnv
      ? existingEnv
      : renderEnv(v.tracker, v.appUrl, v.model, v.modelEndpoint || undefined).replace(
          "written by `aqa init`",
          "written by attestqa's set-up",
        ),
    entries,
  );

  // 1. .gitignore, so the file about to hold credentials is already ignored.
  const giPath = join(workspace, ".gitignore");
  const gi = readText(giPath);
  const add = missingIgnores(gi);
  if (add.length) {
    const sep = gi === "" || gi.endsWith("\n") ? "" : "\n";
    writeFileAtomic(
      giPath,
      `${gi}${sep}${gi ? "\n" : ""}# attestqa: credentials and run records stay out of git\n${add.join("\n")}\n`,
    );
    out.written.push(".gitignore");
  }

  // 2. .env
  if (hadEnv && nextEnv === existingEnv) out.kept.push(".env");
  else {
    if (hadEnv) {
      const replaced = entries.filter(([n, val]) => held[n] !== undefined && held[n] !== val);
      if (replaced.length) {
        const stamp = (opts.now ?? (() => new Date()))()
          .toISOString()
          .replace(/[-:]/g, "")
          .replace(/\.\d+Z$/, "Z");
        const bak = `.env.before_setup_${stamp}.bak`;
        copyFileSync(envPath, join(workspace, bak));
        out.notes.push(
          `${replaced.map(([n]) => n).join(", ")} had a value and got the one you typed; ` +
            `the file as it was is kept as ${bak}`,
        );
      }
    }
    writeFileAtomic(envPath, nextEnv, true);
    out.written.push(".env");
  }

  // 3. the config
  if (writeConfig) {
    writeFileAtomic(configFile, config);
    out.written.push(CONFIG_FILE);
  } else if (opts.configChange) {
    writeFileAtomic(configFile, opts.configChange.text);
    out.written.push(CONFIG_FILE);
    out.notes.push(
      `${CONFIG_FILE}: changed ${opts.configChange.changed.join(", ")}; the rest of the file is as it was`,
    );
  } else {
    out.kept.push(CONFIG_FILE);
    out.notes.push(
      `${CONFIG_FILE} already says what this screen says, so it was left as it is; its other values are on the Settings screen`,
    );
  }

  // 4. a Playwright config, when the folder has none
  if (PLAYWRIGHT_CONFIGS.some((f) => existsSync(join(workspace, f)))) {
    out.kept.push("playwright.config");
  } else {
    writeFileAtomic(join(workspace, "playwright.config.ts"), renderPlaywrightConfig(v.browsers));
    out.written.push("playwright.config.ts");
    if (!readText(join(workspace, "package.json")).includes("@playwright/test"))
      out.notes.push(
        "This folder has no Playwright yet. In a terminal here: npm init -y, then " +
          "npm install -D @playwright/test, then npx playwright install",
      );
  }

  // A value typed here that the environment also sets differently will not be the one a run uses.
  const shadowed = setElsewhere(envValuesOf(readText(envPath)), opts.ambient ?? process.env).filter(
    (n) => entries.some(([name]) => name === n),
  );
  if (shadowed.length)
    out.notes.push(
      `${shadowed.join(", ")} is also set in this computer's environment to something else, ` +
        `and a run uses that before .env: remove it there, or the value saved here is not used`,
    );

  out.missing = unsetNames(readText(envPath), envNames(v.tracker, v.model)).filter(
    // Claude Code's gateway address may come from the environment instead.
    (n) => n !== "ANTHROPIC_BASE_URL",
  );
  return out;
}

// ---------------------------------------------------------------------------
// Connection tests
// ---------------------------------------------------------------------------

export interface TestResult {
  /** yes: it answered and accepted the credential. no: it refused or could not be reached. unknown: it cannot be told from here. */
  ok: "yes" | "no" | "unknown";
  message: string;
}

export type Fetcher = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  /** The answer's body, when it is JSON. Read only to say why a key was refused. */
  json?: () => Promise<unknown>;
}>;

const no = (message: string): TestResult => ({ ok: "no", message });

/**
 * Why a provider refused a key, from the code in its answer. "Refused" alone
 * reads as a fault here when the key is typed exactly as it was yesterday and
 * has since expired (the full test of 9 Dec 2026).
 */
const REFUSED: Record<string, string> = {
  expired_secret_key: "it has expired; create a new key",
  invalid_api_key: "it is not a key this provider knows; check it was copied whole",
  account_deactivated: "the account it belongs to is deactivated",
};
function whyRefused(code: string | undefined): string {
  const why = code ? REFUSED[code] : undefined;
  return why ? `: ${why}` : "";
}
const yes = (message: string): TestResult => ({ ok: "yes", message });

async function get(
  fetcher: Fetcher,
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; json: boolean; code?: string } | { error: string }> {
  try {
    const r = await fetcher(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    const json = /json/i.test(r.headers.get("content-type") ?? "");
    // Only the provider's short code is kept. Its sentence can quote part of the key.
    let code: string | undefined;
    if ((r.status === 401 || r.status === 403) && json && r.json) {
      try {
        const body = (await r.json()) as { error?: { code?: unknown } } | null;
        if (typeof body?.error?.code === "string") code = body.error.code;
      } catch {
        /* no reason to give */
      }
    }
    return { status: r.status, json, ...(code ? { code } : {}) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    if (err.name === "TimeoutError") return { error: "no answer in 10 seconds" };
    return {
      error: err.cause?.code ? `could not connect (${err.cause.code})` : "could not connect",
    };
  }
}

/** The names a test of this part takes from `.env` or the environment: those with nothing typed. */
function namesNotTyped(part: unknown, v: SetupValues): string[] {
  const out: string[] = [];
  const take = (name: string | undefined, typed: string): void => {
    if (name && !typed) out.push(name);
  };
  if (part === "app") take("AQA_APP_URL", v.appUrl);
  else if (part === "tracker" && v.tracker === "jira") {
    take("JIRA_BASE_URL", v.trackerUrl);
    take("JIRA_EMAIL", v.email);
    take("JIRA_API_TOKEN", v.trackerToken);
  } else if (part === "tracker") {
    take("AZURE_DEVOPS_ORG_URL", v.trackerUrl);
    take("AZURE_DEVOPS_PROJECT", v.project);
    take("AZURE_DEVOPS_PAT", v.trackerToken);
  } else if (part === "model") {
    take(KEY_VAR[v.model], v.modelKey);
    if (v.model === "claude-gateway") take("ANTHROPIC_BASE_URL", v.modelEndpoint);
  }
  return out;
}

/**
 * What a run started in this folder would read: `.env`, with the environment
 * winning where it sets a name. Also the tracker names a set-up does not
 * write (`JIRA_PAT`, `JIRA_AC_FIELD`). For callers on the server only.
 */
export function runCredentials(
  workspace: string,
  ambient: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const out = envValuesOf(readText(join(workspace, ".env")));
  for (const n of [...ALL_NAMES, "JIRA_PAT", "JIRA_AC_FIELD"]) {
    const a = ambient[n];
    if (a) out[n] = a;
  }
  return out;
}

/** Names set in this computer's environment to something other than what `.env` holds. */
function setElsewhere(fromFile: Record<string, string>, ambient: NodeJS.ProcessEnv): string[] {
  return ALL_NAMES.filter((n) => Boolean(ambient[n]) && ambient[n] !== fromFile[n]);
}

/**
 * Asks the tracker, the model or the application one read-only question.
 * A field left empty is taken from where a run would take it, so a saved
 * set-up can be tested again without typing its keys: the environment first,
 * then `.env` (`loadDotEnv`). The answer holds no value from either.
 *
 * Found on the first try with real keys (7 Dec 2026): the project's `.env`
 * held an OpenAI key that had expired, the shell held another that worked,
 * and the day's runs had used the shell's. A test of the file alone said
 * "refused" about a set-up that ran. So the test uses what a run uses, and
 * says so when that is not the file.
 */
export async function testConnection(
  part: unknown,
  v: SetupValues,
  workspace: string,
  fetcher: Fetcher = fetch as unknown as Fetcher,
  ambient: NodeJS.ProcessEnv = process.env,
): Promise<TestResult> {
  const fromFile = envValuesOf(readText(join(workspace, ".env")));
  const elsewhere = setElsewhere(fromFile, ambient);
  const held = { ...fromFile };
  for (const n of elsewhere) held[n] = ambient[n] as string;
  const result = await ask(part, v, held, fetcher);
  const used = namesNotTyped(part, v).filter((n) => elsewhere.includes(n));
  if (used.length === 0) return result;
  return {
    ...result,
    message:
      `${result.message}. Tested with ${used.join(", ")} as set in this computer's environment, ` +
      `which a run uses before .env`,
  };
}

async function ask(
  part: unknown,
  v: SetupValues,
  held: Record<string, string>,
  fetcher: Fetcher,
): Promise<TestResult> {
  if (part === "app") {
    const url = v.appUrl || held["AQA_APP_URL"];
    if (!url) return no("give the application's address first");
    const r = await get(fetcher, url, {});
    if ("error" in r) return no(`${url}: ${r.error}`);
    if (r.status >= 500) return no(`${url} answered with an error (HTTP ${r.status})`);
    return yes(`${url} answered (HTTP ${r.status})`);
  }
  if (part === "tracker") {
    if (v.tracker === "jira") {
      const base = v.trackerUrl || held["JIRA_BASE_URL"];
      const email = v.email || held["JIRA_EMAIL"];
      const token = v.trackerToken || held["JIRA_API_TOKEN"];
      if (!base || !email || !token)
        return no("give the Jira address, the email and the API token first");
      const r = await get(fetcher, `${base.replace(/\/+$/, "")}/rest/api/3/myself`, {
        authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
        accept: "application/json",
      });
      if ("error" in r) return no(`Jira: ${r.error}`);
      if (r.status === 200 && r.json) return yes("Jira accepted the email and the token");
      if (r.status === 401 || r.status === 403) return no("Jira refused the email or the token");
      return no(`Jira answered HTTP ${r.status}: check the address`);
    }
    const org = v.trackerUrl || held["AZURE_DEVOPS_ORG_URL"];
    const project = v.project || held["AZURE_DEVOPS_PROJECT"];
    const pat = v.trackerToken || held["AZURE_DEVOPS_PAT"];
    if (!org || !project || !pat)
      return no("give the organisation address, the project and the access token first");
    const r = await get(
      fetcher,
      `${org.replace(/\/+$/, "")}/_apis/projects/${encodeURIComponent(project)}?api-version=7.1`,
      {
        authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}`,
        accept: "application/json",
      },
    );
    if ("error" in r) return no(`Azure DevOps: ${r.error}`);
    if (r.status === 200 && r.json)
      return yes(`Azure DevOps accepted the token and found project ${project}`);
    if (r.status === 404)
      return no(`Azure DevOps has no project named ${project} in that organisation`);
    // A token it does not accept is answered with a sign-in page (203 or a redirect), not a 401.
    return no("Azure DevOps refused the access token (or it has expired)");
  }
  if (part === "model") {
    const key = v.modelKey || (KEY_VAR[v.model] ? held[KEY_VAR[v.model] as string] : undefined);
    let url = "";
    let headers: Record<string, string> = {};
    let name = "";
    switch (v.model) {
      case "copilot":
        return {
          ok: "unknown",
          message:
            "GitHub Copilot is reached from VS Code, through the attestqa extension: nothing to test here",
        };
      case "anthropic":
        name = "Anthropic";
        url = "https://api.anthropic.com/v1/models";
        headers = { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" };
        break;
      case "openai":
        name = "OpenAI";
        url = "https://api.openai.com/v1/models";
        headers = { authorization: `Bearer ${key ?? ""}` };
        break;
      case "azure-openai":
        name = "Azure OpenAI";
        if (!v.modelEndpoint) return no("give the Azure OpenAI address first");
        url = `${v.modelEndpoint}/openai/models?api-version=2024-10-21`;
        headers = { "api-key": key ?? "" };
        break;
      case "gateway":
        name = "The gateway";
        if (!v.modelEndpoint) return no("give the gateway's address first");
        url = `${v.modelEndpoint}/models`;
        headers = key ? { authorization: `Bearer ${key}` } : {};
        break;
      case "claude-gateway": {
        name = "The gateway";
        const base = v.modelEndpoint || held["ANTHROPIC_BASE_URL"];
        if (!base) return no("give the gateway's address first");
        url = `${base.replace(/\/+$/, "")}/v1/models`;
        headers = { authorization: `Bearer ${key ?? ""}`, "anthropic-version": "2023-06-01" };
        break;
      }
    }
    if (!key && v.model !== "gateway") return no("paste the key first");
    const r = await get(fetcher, url, headers);
    if ("error" in r) return no(`${name}: ${r.error}`);
    if (r.status === 200) return yes(`${name} accepted the key`);
    if (r.status === 401 || r.status === 403)
      return no(`${name} refused the key${whyRefused(r.code)}`);
    if (v.model === "anthropic" || v.model === "openai")
      return no(`${name} answered HTTP ${r.status}`);
    // A gateway need not offer a list of models; the address answered, and that is all that can be said.
    return {
      ok: "unknown",
      message: `${name} answered HTTP ${r.status} to a question it may not support; the first run will tell`,
    };
  }
  throw new SetupError("test the tracker, the model or the app");
}
