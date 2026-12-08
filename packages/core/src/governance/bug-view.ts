import { asRecord } from "../verify/evidence.js";

/** The label every bug this runtime files carries (verify/story-to-tests AGENT_TAG). */
const AGENT_TAG = "agentic-qa";

/**
 * One shape for a proposed Bug, whichever tracker it is going to.
 *
 * Every rule about bugs — held until the run ends, never shared with another
 * approval, refused while triage says the environment was down, refused as a
 * duplicate, refused when it claims what its test does not show — applies to
 * a bug in any tracker. The safe way to guarantee that is not to copy each
 * rule per tracker but to give every rule one description of the bug
 * (`ProposedBug`, below): the title, the repro steps, the story it is linked
 * to, and the tags the tracker will hold.
 *
 * This is a view for judging the call. It is never what is sent: the gate,
 * the approval and the ledger keep the call the model actually proposed.
 *
 * Until 2.5.0 the view was an Azure DevOps call that a Jira bug was dressed up
 * as (`asAdoBug`), and each reader took the fields out its own way. The
 * refusal rules, the end-of-run settlement and the approval prompt now all
 * read `proposedBug`, so the three judge and show the same bug.
 */
export interface CallLike {
  toolName: string;
  args: Record<string, unknown>;
}

export const ADO_BUG_TOOL = "ado.wit_work_item_write";
/**
 * The label on a bug that was filed in Jira as a sub-task of its story. Such a
 * bug is not of type Bug, so the label is how a later run finds it again.
 */
export const JIRA_SUBTASK_BUG_LABEL = "attestqa-bug";
/** The bugs of a Jira project: issues of type Bug, and sub-tasks filed as bugs. */
export const jiraBugsJql = (projectKey: string): string =>
  `project = ${projectKey} AND (issuetype = Bug OR labels = "${JIRA_SUBTASK_BUG_LABEL}") ` +
  "ORDER BY updated DESC";
export const JIRA_BUG_TOOL = "jira.create_bug";

/** A proposal to create a Bug, in either tracker. */
export function isBugCreate(call: CallLike): boolean {
  if (call.toolName === JIRA_BUG_TOOL) return true;
  return (
    call.toolName === ADO_BUG_TOOL &&
    call.args["action"] === "create" &&
    call.args["workItemType"] === "Bug"
  );
}

/**
 * A proposed Bug in words that belong to no tracker.
 *
 * The rules in `skills/story-rules.ts`, the settlement in `triage/settle.ts`
 * and the approval prompt in `runtime/render-approval.ts` read this and nothing
 * else about a bug: they do not name a tool, a work item type or a field.
 * Adding a tracker means adding a branch to `proposedBug`, not reading every rule.
 */
export interface ProposedBug {
  /** Which tracker the run is writing to, so a refusal can name the agent's own argument. */
  tracker: "ado" | "jira";
  /** The title, wherever the model put it. Empty when there is none. */
  title: string;
  /** The steps to reproduce as written: HTML from Azure DevOps, text from Jira. Empty when there are none. */
  repro: string;
  /** The story the bug is linked to, as the call gives it; undefined when it gives none. */
  story: unknown;
  /** The tags or labels the tracker will hold, as the call gives them. */
  tags: unknown;
  /** The tracker project the bug would be filed in, as the call gives it. */
  project: unknown;
}

/** One named field of an Azure DevOps write, from either form of `fields` (a list of name/value, or an object). */
export function fieldValue(
  call: { args: Record<string, unknown> },
  name: string,
): string | undefined {
  const f = call.args["fields"];
  if (Array.isArray(f)) {
    for (const e of f) {
      const r = asRecord(e);
      if (r?.["name"] === name) return String(r["value"] ?? "");
    }
  }
  const v = asRecord(f)?.[name];
  return typeof v === "string" ? v : undefined;
}

/** The call as a proposed Bug, or undefined when it is not a proposal to create one. */
export function proposedBug(call: CallLike): ProposedBug | undefined {
  const a = call.args;
  if (call.toolName === JIRA_BUG_TOOL) {
    // The adapter adds the label to every Bug it creates, whatever the model
    // passes, so a rule asking "is it tagged?" gets the answer the tracker will hold.
    const labels = Array.isArray(a["labels"]) ? a["labels"].map(String) : [];
    return {
      tracker: "jira",
      title: typeof a["summary"] === "string" ? a["summary"] : "",
      repro: typeof a["description"] === "string" ? a["description"] : "",
      story: a["storyKey"],
      tags: [...new Set([AGENT_TAG, ...labels])].join("; "),
      project: a["projectKey"],
    };
  }
  if (call.toolName !== ADO_BUG_TOOL || a["action"] !== "create") return undefined;
  if (String(a["workItemType"] ?? "") !== "Bug") return undefined;
  return {
    tracker: "ado",
    title: String(a["title"] ?? fieldValue(call, "System.Title") ?? ""),
    repro: fieldValue(call, "Microsoft.VSTS.TCM.ReproSteps") ?? "",
    story: a["parentId"],
    tags: a["tags"] ?? fieldValue(call, "System.Tags"),
    project: a["project"],
  };
}

/**
 * A tracker item as its own tracker writes it: "#83" for an Azure DevOps id,
 * the key alone ("TOOL-83") for Jira. A refusal that says "#TOOL-83" names
 * nothing a Jira user can search for.
 */
export function itemRef(id: number | string): string {
  return /^\d+$/.test(String(id)) ? `#${id}` : String(id);
}
