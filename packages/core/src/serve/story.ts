/**
 * The story a person is about to start a run for, read from the tracker and
 * shown back on the New run screen: its title, its state and its acceptance
 * criteria, so a wrong number is seen before a run is spent on it.
 *
 * Read-only, one GET, and only for a story the config's scope allows — the
 * same list a run is held to (`agent.scope.work_items`). It is what the page
 * shows, not what a run is given: the run reads the story itself, through its
 * own governed tools, and nothing here reaches it.
 *
 * The credentials are those a run would use (the environment, then `.env`);
 * no value of either is in what this returns.
 */
import { matchesAny } from "../governance/policy.js";
import { runCredentials } from "../setup/web.js";
import { htmlToText } from "./plain.js";

export interface StoryPreview {
  id: string;
  tracker: "Azure DevOps" | "Jira";
  title: string;
  state?: string;
  type?: string;
  description?: string;
  /** The acceptance criteria as the tracker holds them, as text. */
  criteria?: string;
}

export type StoryFound = { ok: true; story: StoryPreview } | { ok: false; message: string };

export type JsonFetcher = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

const MAX_TEXT = 6000;
const clip = (s: string): string => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

/** "AB#195", "#195", "195" → "195"; "shop-12" → "SHOP-12"; anything else → undefined. */
export function storyId(raw: string): string | undefined {
  const s = raw.trim();
  const ado = /^(?:AB)?#?(\d{1,9})$/i.exec(s);
  if (ado) return ado[1];
  const jira = /^([A-Za-z][A-Za-z0-9_]{0,30})-(\d{1,9})$/.exec(s);
  return jira ? `${(jira[1] as string).toUpperCase()}-${jira[2]}` : undefined;
}

export async function storyPreview(
  workspace: string,
  allowed: string[],
  raw: string,
  fetcher: JsonFetcher = fetch as unknown as JsonFetcher,
  ambient: NodeJS.ProcessEnv = process.env,
): Promise<StoryFound> {
  const id = storyId(raw);
  if (!id) return { ok: false, message: "give the story's number (195) or key (SHOP-12)" };
  if (!matchesAny(id, allowed))
    return {
      ok: false,
      message: `story ${id} is outside the stories this project may work on (${allowed.join(", ") || "none"}); a run for it would be refused`,
    };
  const env = runCredentials(workspace, ambient);
  const ask = async (
    url: string,
    headers: Record<string, string>,
  ): Promise<{ status: number; body: Record<string, unknown> } | { error: string }> => {
    try {
      const r = await fetcher(url, {
        method: "GET",
        headers: { accept: "application/json", ...headers },
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      let body: Record<string, unknown> = {};
      try {
        body = obj(await r.json());
      } catch {
        /* a sign-in page, or nothing: the status says which */
      }
      return { status: r.status, body };
    } catch (e) {
      return {
        error:
          (e as Error).name === "TimeoutError" ? "no answer in 15 seconds" : "could not connect",
      };
    }
  };

  if (/^\d+$/.test(id)) {
    const org = env["AZURE_DEVOPS_ORG_URL"];
    const project = env["AZURE_DEVOPS_PROJECT"];
    const pat = env["AZURE_DEVOPS_PAT"];
    if (!org || !project || !pat)
      return { ok: false, message: "Azure DevOps is not set up yet: see Set up" };
    const fields = [
      "System.Title",
      "System.State",
      "System.WorkItemType",
      "System.Description",
      "Microsoft.VSTS.Common.AcceptanceCriteria",
    ].join(",");
    const r = await ask(
      `${org.replace(/\/+$/, "")}/${encodeURIComponent(project)}/_apis/wit/workitems/${id}?fields=${fields}&api-version=7.1`,
      { authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}` },
    );
    if ("error" in r) return { ok: false, message: `Azure DevOps: ${r.error}` };
    if (r.status === 404)
      return { ok: false, message: `Azure DevOps has no work item ${id} in project ${project}` };
    const f = obj(r.body["fields"]);
    if (r.status !== 200 || !str(f["System.Title"]))
      return { ok: false, message: "Azure DevOps refused the access token (or it has expired)" };
    const description = clip(htmlToText(str(f["System.Description"])));
    const criteria = clip(htmlToText(str(f["Microsoft.VSTS.Common.AcceptanceCriteria"])));
    return {
      ok: true,
      story: {
        id,
        tracker: "Azure DevOps",
        title: str(f["System.Title"]),
        ...(str(f["System.State"]) ? { state: str(f["System.State"]) } : {}),
        ...(str(f["System.WorkItemType"]) ? { type: str(f["System.WorkItemType"]) } : {}),
        ...(description ? { description } : {}),
        ...(criteria ? { criteria } : {}),
      },
    };
  }

  const base = env["JIRA_BASE_URL"];
  const pat = env["JIRA_PAT"];
  const email = env["JIRA_EMAIL"];
  const token = env["JIRA_API_TOKEN"];
  if (!base || !(pat || (email && token)))
    return { ok: false, message: "Jira is not set up yet: see Set up" };
  const acField = /^customfield_\d+$/.test(env["JIRA_AC_FIELD"] ?? "") ? env["JIRA_AC_FIELD"] : "";
  // Version 2 gives the description as text; version 3 gives a document tree.
  const r = await ask(
    `${base.replace(/\/+$/, "")}/rest/api/2/issue/${id}?fields=summary,status,issuetype,description${acField ? `,${acField}` : ""}`,
    {
      authorization: pat
        ? `Bearer ${pat}`
        : `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
    },
  );
  if ("error" in r) return { ok: false, message: `Jira: ${r.error}` };
  if (r.status === 404)
    return { ok: false, message: `Jira has no issue ${id} (or you may not see it)` };
  if (r.status === 401 || r.status === 403)
    return { ok: false, message: "Jira refused the email or the token" };
  const f = obj(r.body["fields"]);
  if (r.status !== 200 || !str(f["summary"]))
    return { ok: false, message: `Jira answered HTTP ${r.status}` };
  const description = clip(str(f["description"]).trim());
  const criteria = acField ? clip(str(f[acField]).trim()) : "";
  return {
    ok: true,
    story: {
      id,
      tracker: "Jira",
      title: str(f["summary"]),
      ...(str(obj(f["status"])["name"]) ? { state: str(obj(f["status"])["name"]) } : {}),
      ...(str(obj(f["issuetype"])["name"]) ? { type: str(obj(f["issuetype"])["name"]) } : {}),
      ...(description ? { description } : {}),
      ...(criteria ? { criteria } : {}),
    },
  };
}
