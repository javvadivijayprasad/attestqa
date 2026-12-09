/**
 * The set-up screen on a project that is already set up.
 *
 * Until 3.1.2 the screen treated an existing config file as not its business:
 * the form opened empty ("✓ saved" beside a field, and no value), and a save
 * left the config "as it is" unless a box at the bottom was ticked. A tester
 * who changed the model name on the screen and pressed Save was told "Nothing
 * needed to change", and the next run used the old model (9 Dec 2026, the
 * SauceDemo recording: gpt-4o stayed in the file after gpt-5.5 was typed).
 *
 * Two things here, both read-or-edit of the files the screen already owns:
 *
 * - `currentSetup`: what the files say now, for the form to show. Addresses,
 *   names and numbers only. A key, a token or a password is never read out:
 *   the page still shows only that one is saved.
 * - `configWithSetup`: the config file with the values that differ from the
 *   form set in place, and nothing else touched — comments, order and every
 *   other key stay (the YAML is edited as a document, as the Settings screen
 *   does it). The result must load as a valid config or nothing is written.
 */
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { agentConfigFromObject, parseConfigText } from "../config.js";
import { modelBlock, normaliseUrl, scopeEntry, type ModelRoute, type Tracker } from "./init.js";
import { SetupError, envValuesOf, type SetupValues } from "./web.js";

/** What the form shows on a project that has a config. No secret is among these. */
export interface SetupCurrent {
  tracker: Tracker;
  trackerUrl: string;
  project: string;
  email: string;
  scope: string;
  model: ModelRoute;
  modelName: string;
  modelEndpoint: string;
  tokens: number;
  appUrl: string;
  appUser: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** The route a config's `agent.model` was written for. */
function routeOf(model: unknown, env: Record<string, string>): ModelRoute {
  if (typeof model === "string" || model === undefined)
    return env["ANTHROPIC_BASE_URL"] ? "claude-gateway" : "anthropic";
  const provider = str(rec(model)["provider"]);
  if (provider === "openai") return "openai";
  if (provider === "azure-openai") return "azure-openai";
  if (provider === "vscode-copilot") return "copilot";
  if (provider === "anthropic") return env["ANTHROPIC_BASE_URL"] ? "claude-gateway" : "anthropic";
  return "gateway";
}

function shape(raw: unknown, env: Record<string, string>): SetupCurrent {
  const agent = rec(rec(raw)["agent"]);
  const model = agent["model"];
  const scope = rec(agent["scope"]);
  const first = str((Array.isArray(scope["work_items"]) ? scope["work_items"] : [])[0]);
  const jira = first ? /[A-Za-z]/.test(first) : Boolean(env["JIRA_BASE_URL"]);
  const urls = Array.isArray(scope["urls"]) ? scope["urls"] : [];
  const route = routeOf(model, env);
  const tokens = Number(rec(agent["budgets"])["tokens"]);
  return {
    tracker: jira ? "jira" : "ado",
    trackerUrl: (jira ? env["JIRA_BASE_URL"] : env["AZURE_DEVOPS_ORG_URL"]) ?? "",
    project: jira ? "" : (env["AZURE_DEVOPS_PROJECT"] ?? ""),
    email: jira ? (env["JIRA_EMAIL"] ?? "") : "",
    scope: jira ? first.replace(/-\*$/, "") : first,
    model: route,
    modelName: typeof model === "string" ? model : str(rec(model)["name"]),
    modelEndpoint:
      route === "claude-gateway" ? (env["ANTHROPIC_BASE_URL"] ?? "") : str(rec(model)["endpoint"]),
    tokens: Number.isInteger(tokens) && tokens > 0 ? tokens : 1500000,
    appUrl: env["AQA_APP_URL"] ?? str(urls[0]),
    appUser: env["AQA_APP_USER"] ?? "",
  };
}

/** What the config and `.env` say now. Undefined when there is no config, or it does not parse. */
export async function currentSetup(
  workspace: string,
  configFile: string,
): Promise<SetupCurrent | undefined> {
  if (!existsSync(configFile)) return undefined;
  try {
    const raw = await parseConfigText(readText(configFile), extname(configFile));
    return shape(raw, envValuesOf(readText(join(workspace, ".env"))));
  } catch {
    return undefined;
  }
}

export interface ConfigChange {
  /** The file's new text. */
  text: string;
  /** What changed, in the form's words: "the model (gpt-4o → gpt-5.5)". */
  changed: string[];
}

/**
 * The existing config with the form's values set where they differ. Undefined
 * when nothing differs (or the file is JSON, which is edited by hand). Throws
 * `SetupError` for a value that will not do, before any file is touched.
 */
export async function configWithSetup(
  workspace: string,
  configFile: string,
  v: SetupValues,
  /** False when the caller sent no spend limit: `readValues` then holds its default, not a wish. */
  tokensGiven = true,
): Promise<ConfigChange | undefined> {
  if (!existsSync(configFile) || extname(configFile).toLowerCase() === ".json") return undefined;
  const before = readText(configFile);
  const { parseDocument, parse } = await import("yaml");
  const doc = parseDocument(before);
  if (doc.errors.length > 0)
    throw new SetupError(
      `the config file does not parse (${doc.errors[0]?.message ?? ""}); correct it by hand, or ` +
        'tick "Write the config file again from this screen"',
    );
  const env = envValuesOf(readText(join(workspace, ".env")));
  const now = shape(doc.toJS(), env);
  const changed: string[] = [];

  // The model: its name alone when the provider is the same, the whole entry otherwise.
  const name = v.modelName.trim();
  const sameRoute = v.model === now.model;
  if (!sameRoute || (name !== "" && name !== now.modelName)) {
    const endpoint = v.modelEndpoint || (sameRoute ? now.modelEndpoint : "");
    let block: string;
    try {
      block = modelBlock({
        model: v.model,
        ...(name || sameRoute ? { modelName: name || now.modelName } : {}),
        ...(endpoint ? { modelEndpoint: endpoint } : {}),
      });
    } catch (e) {
      const message = (e as Error).message;
      throw new SetupError(
        /name/.test(message) ? "give the model's name" : "give the address of the model",
        /name/.test(message) ? "modelName" : "modelEndpoint",
      );
    }
    const wanted = rec(parse(`agent:\n${block}\n`))["agent"];
    const model = rec(wanted)["model"];
    if (sameRoute && doc.hasIn(["agent", "model", "name"]) && typeof model === "object")
      doc.setIn(["agent", "model", "name"], str(rec(model)["name"]));
    else doc.setIn(["agent", "model"], doc.createNode(model));
    const said = typeof model === "string" ? model : str(rec(model)["name"]);
    changed.push(
      sameRoute
        ? `the model (${now.modelName} → ${said})`
        : `the model provider (${v.model}, ${said})`,
    );
  } else if (
    sameRoute &&
    v.modelEndpoint &&
    v.model !== "claude-gateway" &&
    doc.hasIn(["agent", "model", "endpoint"])
  ) {
    let endpoint: string;
    try {
      endpoint = normaliseUrl(v.modelEndpoint);
    } catch (e) {
      throw new SetupError((e as Error).message, "modelEndpoint");
    }
    if (endpoint !== now.modelEndpoint) {
      doc.setIn(["agent", "model", "endpoint"], endpoint);
      changed.push("the model's address");
    }
  }

  // The stories it may work on: the first entry is the one this screen wrote.
  if (v.scope) {
    let entry: string;
    try {
      entry = scopeEntry(v.tracker, v.scope);
    } catch (e) {
      throw new SetupError((e as Error).message, "scope");
    }
    const items = rec(rec(rec(doc.toJS())["agent"])["scope"])["work_items"];
    const first = Array.isArray(items) ? str(items[0]) : "";
    if (entry !== first) {
      if (first) doc.setIn(["agent", "scope", "work_items", 0], entry);
      else doc.setIn(["agent", "scope", "work_items"], doc.createNode([entry], { flow: true }));
      changed.push(`the stories it may work on (${entry})`);
    }
  }

  // The application's address: a run may only open what `scope.urls` lists.
  if (v.appUrl) {
    let url: string;
    try {
      url = normaliseUrl(v.appUrl);
    } catch (e) {
      throw new SetupError((e as Error).message, "appUrl");
    }
    const urls = rec(rec(rec(doc.toJS())["agent"])["scope"])["urls"];
    const listed = Array.isArray(urls) ? urls.map(String) : [];
    if (!listed.includes(url)) {
      if (listed.length > 0) doc.setIn(["agent", "scope", "urls", 0], url);
      else doc.setIn(["agent", "scope", "urls"], doc.createNode([url], { flow: true }));
      changed.push(`the application's address (${url})`);
    }
  }

  if (tokensGiven && v.tokens !== now.tokens) {
    doc.setIn(["agent", "budgets", "tokens"], v.tokens);
    changed.push(`the spend limit (${v.tokens} tokens)`);
  }

  if (changed.length === 0) return undefined;
  // Written back as it was read (as the Settings screen does): lists keep their
  // spacing and long lines are not folded.
  const text = doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
  try {
    agentConfigFromObject(await parseConfigText(text, extname(configFile)), configFile);
  } catch (e) {
    throw new SetupError(`the config would not load with these values: ${(e as Error).message}`);
  }
  return { text, changed };
}
