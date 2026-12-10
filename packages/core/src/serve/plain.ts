/**
 * What a run is asking, and where it is, in words a person who has not read
 * the tool names can judge. Everything here is read from the approval file
 * and the ledger: it adds no decision and changes no record. The exact call
 * stays on the page beside it, for whoever audits.
 */
import type { AnyRunEvent } from "../types.js";
import {
  isFullRun,
  SPEC_DOES_NOT_COMPILE,
  suiteChangedSinceLastFullRun,
} from "../runtime/rerun.js";

/** One test case of a design, as the reviewer reads it. */
export interface PlainCase {
  id: string;
  /** The acceptance criterion, or "story". */
  covers: string;
  /** functional, accessibility, cross-browser… */
  kind: string;
  technique: string;
  /** The scenario's name, when the design gives one. */
  title?: string;
  /** Given / When / Then lines, when the design gives the scenario. */
  steps?: string[];
  /** Otherwise: what is set up and done, … */
  conditions: string[];
  /** … and what must then be true. */
  expected: string;
}

export interface PlainBlock {
  heading?: string;
  cases?: PlainCase[];
  items?: string[];
  text?: string;
  /** A change: what is there now, and what would be written. */
  change?: { before: string; after: string };
  /** Something the reader should weigh before approving, said in a sentence. */
  warning?: string;
}

export interface PlainApproval {
  /** What is being asked, as a heading. */
  title: string;
  /** What approving does and what denying does. */
  hint: string;
  blocks: PlainBlock[];
}

interface Call {
  toolName: string;
  args: Record<string, unknown>;
}

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

/** HTML a tracker field carries, as text. Tags go; list items and paragraphs become lines. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*(p|div|ol|ul|h\d|tr)\s*>/gi, "\n")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A Jira description as the tools pass it: a string, or paragraphs and tables. */
function richText(v: unknown): string {
  if (typeof v === "string") return v;
  const out: string[] = [];
  for (const part of list(v)) {
    const p = obj(part);
    if (typeof p["text"] === "string") out.push(p["text"]);
    if (Array.isArray(p["items"])) for (const i of p["items"]) out.push(`- ${str(i)}`);
    if (Array.isArray(p["rows"])) {
      const header = list(p["header"]).map(str);
      if (header.length > 0) out.push(header.join(" | "));
      for (const row of p["rows"]) out.push(list(row).map(str).join(" | "));
    }
  }
  return out.join("\n");
}

function caseOf(item: unknown): PlainCase {
  const i = obj(item);
  const scenario = obj(i["scenario"]);
  const steps = list(scenario["steps"]).map(str).filter(Boolean);
  const title = str(scenario["title"]);
  return {
    id: str(i["id"]),
    covers: str(i["covers"]),
    kind: str(i["type"]),
    technique: str(i["technique"]),
    ...(title ? { title } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    conditions: list(i["conditions"]).map(str),
    expected: str(i["expected"]),
  };
}

/** "1. do this|this happens\n2. …", as Azure DevOps test steps are passed. */
function caseSteps(steps: unknown): string[] {
  return str(steps)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [action, expected] = l.split("|");
      return expected ? `${action?.trim()} → ${expected.trim()}` : l;
    });
}

function field(fields: unknown, name: string): string {
  for (const f of list(fields)) if (str(obj(f)["name"]) === name) return str(obj(f)["value"]);
  return "";
}

function design(calls: Call[]): PlainApproval {
  const blocks: PlainBlock[] = [];
  let n = 0;
  for (const c of calls) {
    const cases = list(c.args["items"]).map(caseOf);
    n += cases.length;
    blocks.push({ cases });
    const excluded = list(c.args["excluded"]).map((e) => {
      const x = obj(e);
      return `${str(x["what"])}: ${str(x["reason"])}`;
    });
    if (excluded.length > 0)
      blocks.push({ heading: "Left out of the tests, and why", items: excluded });
  }
  return {
    title: `Test cases for your approval (${n})`,
    hint:
      "Check each test case against its acceptance criterion. Approve, and tests are written for " +
      "exactly these cases. Deny with a reason, and the cases are proposed again.",
    blocks,
  };
}

function runTests(calls: Call[]): PlainApproval {
  const items = calls.map((c) => {
    const spec = str(c.args["spec"]);
    const grep = str(c.args["grep"]);
    return (
      (spec || "every test of the project") + (grep ? `, only the tests matching "${grep}"` : "")
    );
  });
  return {
    title: "Run the tests",
    hint:
      "Approve, and the tests run against your application in every browser your Playwright " +
      "project has. Nothing is written to the tracker by this step. Deny with a reason (which " +
      "scenario or check is wrong), and it is changed and you are asked again. Deny with no " +
      "reason, and the run ends without running a test.",
    blocks: [{ heading: "What would run", items }],
  };
}

function testCases(calls: Call[], tracker: string): PlainApproval {
  const blocks: PlainBlock[] = calls.map((c) => {
    const story = str(c.args["testsWorkItemId"]);
    return {
      heading:
        (str(c.args["title"]) || "Test case") + (story ? `  (linked to story ${story})` : ""),
      items: caseSteps(c.args["steps"]),
    };
  });
  return {
    title: `Create ${many(calls.length, "test case")} in ${tracker}`,
    hint:
      "Approve, and these test cases are created and linked to the story. Deny, and nothing is " +
      "written to the tracker; the tests in your project stay as they are.",
    blocks,
  };
}

function adoWorkItem(calls: Call[]): PlainApproval {
  const blocks: PlainBlock[] = [];
  let bugs = 0;
  for (const c of calls) {
    const type = str(c.args["workItemType"]) || "work item";
    if (/bug/i.test(type)) bugs++;
    const parent = str(c.args["parentId"]);
    const title = field(c.args["fields"], "System.Title");
    const body =
      field(c.args["fields"], "Microsoft.VSTS.TCM.ReproSteps") ||
      field(c.args["fields"], "System.Description");
    blocks.push({
      heading: `${type}: ${title || "(no title)"}` + (parent ? `  (under story ${parent})` : ""),
      ...(body ? { text: htmlToText(body) } : {}),
    });
  }
  const allBugs = bugs === calls.length;
  return {
    title: allBugs
      ? `File ${many(calls.length, "bug")} in Azure DevOps`
      : `Create ${many(calls.length, "work item")} in Azure DevOps`,
    hint: allBugs
      ? "Approve only if the application really behaves this way and it is a defect. Deny with a " +
        "reason if the test is wrong or the bug is already known; the run reads your reason. " +
        "The bug is created under its story, with the failing test's screenshot, video and trace " +
        "attached when the run has them."
      : "Approve, and this is written to Azure DevOps. Deny, and nothing is written.",
    blocks,
  };
}

function comments(calls: Call[], tracker: string): PlainApproval {
  const first = calls[0];
  const target = str(first?.args["workItemId"]) || str(first?.args["issueKey"]);
  return {
    title: `Add ${calls.length === 1 ? "a comment" : many(calls.length, "comment")} to ${
      target ? `story ${target}` : "the story"
    } in ${tracker}`,
    hint:
      "This is the run's report on the story: what was tested and the result. Approve to post " +
      "it; deny, and nothing is posted.",
    blocks: calls.map((c) => ({ text: str(c.args["text"]) || str(c.args["body"]) })),
  };
}

function jiraRecord(calls: Call[]): PlainApproval {
  const blocks: PlainBlock[] = [];
  for (const c of calls) {
    const mode = str(c.args["mode"]);
    blocks.push({
      heading:
        str(c.args["summary"]) ||
        `QA record for ${str(c.args["storyKey"])}` + (mode ? `  (${mode})` : ""),
      text: richText(c.args["description"]),
    });
    const comment = richText(c.args["comment"]);
    if (comment) blocks.push({ heading: "Comment with this run's result", text: comment });
  }
  const story = str(calls[0]?.args["storyKey"]);
  return {
    title: `Write the test record for ${story || "the story"} in Jira`,
    hint:
      "This is the list of test cases and this run's result, kept as a QA sub-task of the story. " +
      "Approve to write it; deny, and nothing is written to Jira.",
    blocks,
  };
}

function jiraBug(calls: Call[]): PlainApproval {
  return {
    title: `File ${many(calls.length, "bug")} in Jira`,
    hint:
      "Approve only if the application really behaves this way and it is a defect. Deny with a " +
      "reason if the test is wrong or the bug is already known; the run reads your reason.",
    blocks: calls.map((c) => {
      const story = str(c.args["storyKey"]);
      const files = list(c.args["attachments"]).length;
      return {
        heading: (str(c.args["summary"]) || "(no title)") + (story ? `  (for story ${story})` : ""),
        text:
          richText(c.args["description"]) +
          (files > 0 ? `\n\n${many(files, "file")} attached as evidence.` : ""),
      };
    }),
  };
}

/**
 * A locator that would find less exactly than the one it replaces, in words.
 *
 * Run 20261207T174202Z-2cb9bf31 (story 195): the Remove button of a named
 * product (`item.getByRole("button", { name: "Remove" })`, `item` being the
 * row of that product) was changed to `page.getByRole("button", { name:
 * "Remove" }).first()`. The test passed, and no longer showed that the named
 * product was the one removed. This reads the two texts only: it says what
 * changed in them, not whether the test is still right, which is the
 * reviewer's to judge.
 */
export function weakerLocator(before: string, after: string): string | undefined {
  const picks = /\.(first|last)\(\)|\.nth\(\s*\d+\s*\)/;
  const pick = picks.exec(after);
  if (pick && !picks.test(before))
    return (
      `Weaker than before: the new line takes ${
        pick[1] ? `the ${pick[1]} match` : "a match by its position"
      } on the page, ` +
      "whichever element that is. Check that the test would still fail if the wrong one were used."
    );
  const narrows = (s: string): number =>
    (s.match(/hasText|has:|\{\s*name\s*:|exact\s*:\s*true/g) ?? []).length;
  if (narrows(after) < narrows(before))
    return (
      "Weaker than before: the new line drops a condition the old one had (a name, a text or a " +
      "filter), so it can match more elements. Check that it still finds only the one meant."
    );
  const scoped = /^\s*(?:await\s+)?(?!page\b)[A-Za-z_$][\w$]*\.(?:getBy|locator\()/;
  if (scoped.test(before) && /\bpage\.(?:getBy|locator\()/.test(after) && !scoped.test(after))
    return (
      "Weaker than before: the old line looked inside one part of the page, the new one looks at " +
      "the whole page. Check that it still finds only the one meant."
    );
  return undefined;
}

function fileChange(calls: Call[], note: string | undefined): PlainApproval {
  const repair = /LOCATOR REPAIR/.test(note ?? "");
  return {
    title: repair
      ? `Change a locator in ${str(calls[0]?.args["path"])}`
      : `Change ${many(calls.length, "file")} in your project`,
    hint: repair
      ? "A test failed because it could not find a control on the page. Approve, and the test " +
        "looks for the control the new way and runs again. Deny, and the test stays failing and " +
        "is reported as it is."
      : "Approve, and the file is changed as shown. Deny, and it stays as it is.",
    blocks: calls.map((c) =>
      c.toolName === "fs.write_file"
        ? { heading: str(c.args["path"]), text: str(c.args["content"]) }
        : {
            heading: str(c.args["path"]),
            change: { before: str(c.args["old"]), after: str(c.args["new"]) },
            ...(weakerLocator(str(c.args["old"]), str(c.args["new"]))
              ? { warning: weakerLocator(str(c.args["old"]), str(c.args["new"])) as string }
              : {}),
          },
    ),
  };
}

function snapshots(calls: Call[]): PlainApproval {
  const names = calls.flatMap((c) => list(c.args["baselines"]).map(str));
  return {
    title: `Accept ${many(names.length, "picture")} as the approved image`,
    hint:
      "Open each picture and look at it first. Approve, and the visual test is compared with " +
      "exactly this picture from now on. Deny, and the test stays failing for want of an approved " +
      "image.",
    blocks: [{ heading: "Pictures waiting", items: names }],
  };
}

const GROUPS: Array<{
  match: (c: Call) => boolean;
  say: (calls: Call[], note: string | undefined) => PlainApproval;
}> = [
  { match: (c) => /(^|\.)test_design$/.test(c.toolName), say: (c) => design(c) },
  { match: (c) => c.toolName === "pw.run_tests", say: (c) => runTests(c) },
  { match: (c) => c.toolName === "pw.approve_snapshots", say: (c) => snapshots(c) },
  {
    match: (c) => c.toolName === "ado.testplan_test_case_write",
    say: (c) => testCases(c, "Azure DevOps"),
  },
  { match: (c) => c.toolName === "ado.wit_work_item_write", say: (c) => adoWorkItem(c) },
  {
    match: (c) => c.toolName === "ado.wit_work_item_comment_write",
    say: (c) => comments(c, "Azure DevOps"),
  },
  { match: (c) => c.toolName === "jira.record_qa", say: (c) => jiraRecord(c) },
  { match: (c) => c.toolName === "jira.create_bug", say: (c) => jiraBug(c) },
  { match: (c) => /^jira\..*comment/.test(c.toolName), say: (c) => comments(c, "Jira") },
  {
    match: (c) => c.toolName === "fs.replace_in_file" || c.toolName === "fs.write_file",
    say: (c, note) => fileChange(c, note),
  },
];

/**
 * An approval request in plain words. A request can hold calls of more than
 * one kind; each kind is said in turn, and the heading names the first. A call
 * this file does not know is shown by its name, never dropped.
 */
export function plainApproval(a: { summary: string; calls: Call[]; note?: string }): PlainApproval {
  const parts: PlainApproval[] = [];
  const rest: Call[] = [];
  const taken = new Set<Call>();
  for (const g of GROUPS) {
    const mine = a.calls.filter((c) => !taken.has(c) && g.match(c));
    if (mine.length === 0) continue;
    for (const c of mine) taken.add(c);
    parts.push(g.say(mine, a.note));
  }
  for (const c of a.calls) if (!taken.has(c)) rest.push(c);
  if (rest.length > 0)
    parts.push({
      title: `Allow ${many(rest.length, "action")}: ${[...new Set(rest.map((c) => c.toolName))].join(", ")}`,
      hint: "Approve to let the run do this; deny, and it is not done. The exact call is below.",
      blocks: [{ items: rest.map((c) => c.toolName) }],
    });
  const first = parts[0];
  if (!first) return { title: a.summary || "Your approval is needed", hint: "", blocks: [] };
  if (parts.length === 1) return first;
  return {
    title: parts.map((p) => p.title).join("; and "),
    hint: first.hint,
    blocks: parts.flatMap((p, i) =>
      i === 0 ? p.blocks : [{ heading: p.title, text: p.hint }, ...p.blocks],
    ),
  };
}

// ── Where the run is ──

/** `attention`: the run did its work and left something for a person. */
export type StepState = "done" | "now" | "todo" | "failed" | "attention";

export interface Progress {
  steps: Array<{ name: string; state: StepState }>;
  /** One sentence: what is happening at this moment. */
  now: string;
  /** When the run ended blocked: what its final check found, one entry per finding. */
  needs?: string[];
  /** When the run did not finish: what a person can do now, in order (`nextStepsOf`). */
  next?: string[];
}

const STEPS = [
  "Read the story",
  "Test cases",
  "Write the tests",
  "Run the tests",
  "Report",
  "Finished",
] as const;

// Jira's writes are these two; `jira.list_comments` is a read (it sent a run's page
// straight to "Report", run 20261208T165746Z-495fb1db).
const TRACKER_WRITE = /^(ado\..*write|jira\.(record_qa|create_bug))$/;

function fullName(e: AnyRunEvent): string {
  const p = e.payload as unknown as Record<string, unknown>;
  const tool = str(p["toolName"]);
  const server = str(p["server"]);
  return server && !tool.includes(".") ? `${server}.${tool}` : tool;
}

function doing(tool: string): string {
  if (/test_design$/.test(tool)) return "proposing the test cases";
  if (tool === "pw.run_tests") return "running the tests in the browser";
  if (tool === "pw.list_tests") return "listing the tests";
  if (tool.startsWith("bdd2pw.")) return "turning the scenarios into a test script";
  if (tool === "fs.write_file" || tool === "fs.replace_in_file")
    return "writing a file in your project";
  if (tool.startsWith("fs.")) return "reading a file in your project";
  if (tool.startsWith("playwright.")) return "looking at the application in a browser";
  if (TRACKER_WRITE.test(tool)) return "writing to the tracker";
  if (tool.startsWith("ado.") || tool.startsWith("jira.")) return "reading the tracker";
  if (tool === "aqa.heal_locator") return "looking for a control a test could not find";
  if (tool.startsWith("docs.")) return "searching the project documents";
  if (tool.startsWith("memory.")) return "asking what earlier runs observed";
  return `using ${tool}`;
}

const FIRST_SENTENCE = /^(.*?\.)\s+(?=[A-Z])/s;

/**
 * One finding of the run's final check, for the person reading the page.
 *
 * The finding's own message is written for the model: it says what to do next
 * with which tool. Run 20261208T011241Z-2add5708 put that on the page under
 * "What needs a person", and a tester was told to "propose a bug with the
 * tracker's bug tool". Here the same finding says what is left and what a
 * person can do about it.
 */
export function needOf(gap: Record<string, unknown>): string {
  const message = str(gap["message"]).trim();
  if (str(gap["code"]) === "suite-not-green") {
    const todo = /^the suite ran but (\d+) test\(s\) still have steps/.exec(message);
    if (todo)
      return (
        `${todo[1]} test(s) have a step that was left empty, so they checked nothing. ` +
        "The test results below name them. Start the run again to have the steps written."
      );
    const fixme = /^the suite ran but (\d+) test\(s\) are still unimplemented/.exec(message);
    if (fixme)
      return `${fixme[1]} test(s) are not written yet and were skipped, so nothing was checked.`;
    const counts = /(\d+) passed, (\d+) failed, (\d+) skipped/.exec(message);
    const open = /with no bug: (.*?)\. For each:/s.exec(message);
    const titles = open ? [...(open[1] ?? "").matchAll(/"(.*?)"(?=, "|$)/gs)].map((m) => m[1]) : [];
    const head = counts
      ? `The tests ran and not all of them pass: ${counts[1]} passed, ${counts[2]} failed.`
      : "The tests ran and not all of them pass.";
    if (titles.length === 0) return `${head} The test results below say why each one failed.`;
    return (
      `${head} Still failing, with no bug filed: ${titles.map((t) => `"${t}"`).join(", ")}. ` +
      "Either the test is wrong or the application is. The test results below say why each one " +
      "failed. Start the run again to have the test corrected, or file a bug if the application is at fault."
    );
  }
  // What was found, without the instruction that follows it.
  const first = FIRST_SENTENCE.exec(message);
  const said = first ? (first[1] ?? message) : message;
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/**
 * What a person can do after a run that did not finish, as steps in order.
 *
 * The three runs of 9 Dec 2026 on SCRUM-47 each ended with one sentence of the
 * ledger under "What needs a person" ("No progress: fs.replace_in_file was
 * proposed 5 times and refused each time …") and nothing about what to do: the
 * next run was started on the same broken file with the same model, twice.
 * This reads the same ledger and says which of the three things it was: the
 * files the run left, the model, or something on the Set up screen.
 *
 * It decides nothing and no rule reads it. Empty for a run that finished, and
 * for one whose final check already says what is left (`needOf`).
 */
export function nextStepsOf(events: AnyRunEvent[], status: string): string[] {
  if (status === "done" || status === "running") return [];
  const end = [...events].reverse().find((e) => e.kind === "end");
  const summary = str(
    (end?.payload as unknown as Record<string, unknown> | undefined)?.["summary"],
  );
  const again = "Start the run again for the same story.";

  if (status === "error") {
    if (
      /\b401\b|\b403\b|invalid_api_key|incorrect api key|expired|unauthori[sz]ed|authentication/i.test(
        summary,
      )
    )
      return [
        "The model provider refused the key. Put a working key in the project's .env file " +
          "(never in the config file).",
        'On the Set up screen press "Test the key" until it passes.',
        again,
      ];
    if (
      /model_not_found|model.{0,40}(not found|does not exist|not exist)|unknown model/i.test(
        summary,
      )
    )
      return [
        "The model name is not one this key can use. On the Set up screen change the model " +
          'name, press "Test the key", then Save.',
        again,
      ];
    if (/\b429\b|quota|rate.?limit|billing/i.test(summary))
      return [
        "The model provider turned the request away for quota or rate. Check the account's " +
          "billing and limits, and wait a few minutes.",
        again,
      ];
    // 20261210T154102Z-87040179 (SCRUM-46): "openai gpt-5.5: Your request was
    // flagged by our safety system." after the design was approved; the same
    // story ran through when it was started again four minutes later.
    if (
      /flagged by (our|the) safety system|content[ _](management )?policy|content[ _]filter|safety (system|filter)/i.test(
        summary,
      )
    )
      return [
        "The model provider declined one request of this run. That is the provider's own " +
          "check on what it was sent, not a rule of attestqa, and the files the run wrote stay " +
          "in the project.",
        `${again} It goes on from those files, and a second run usually passes.`,
        "If it ends the same way again, try another model on the Set up screen, and report the " +
          "sentence above to the provider.",
      ];
    if (
      /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|fetch failed|could not be reached|network/i.test(
        summary,
      )
    )
      return [
        "Something the run needs could not be reached. Check the connection, and on the Set up " +
          "screen the addresses of the application, the tracker and the model.",
        again,
      ];
    return [`${again} If it ends the same way, the sentence above is what to report.`];
  }

  if (status === "budget")
    return [
      "The run used the steps or tokens it is allowed. The files it wrote stay in the project.",
      `${again} It goes on from those files. To allow more, raise the budget under Settings.`,
    ];

  if (status !== "blocked") return [];
  if (/denied/i.test(summary))
    return ["A step was declined, so the run stopped there. Start it again when it should go on."];

  const out: string[] = [];
  let model = "";
  let spec = "";
  let feature = "";
  let created = false;
  let routed = false;
  for (const e of events) {
    const p = e.payload as unknown as Record<string, unknown>;
    if (e.kind === "inference" && str(p["model"])) model = str(p["model"]);
    if (e.kind === "route" && !routed) {
      routed = true;
      const because = obj(p["because"]);
      spec = str(because["spec"]);
      feature = str(because["feature"]);
      created = because["featureExists"] === false;
    }
  }
  const uncompiled = suiteChangedSinceLastFullRun(events).uncompiled;
  if (uncompiled !== undefined) {
    const where = /\((\d+):\d+\)/.exec(uncompiled);
    const file = spec || "the test file";
    out.push(
      `${file} no longer compiles${where ? ` (the error is at line ${where[1]})` : ""}, so no ` +
        "test ran after the last change to it.",
    );
    out.push(`${again} It repairs the tests this run left unfinished.`);
    out.push(
      created && spec && feature
        ? `If the next run stops in the same way, delete ${spec} and ${feature} (this run wrote ` +
            "both) and start again: they are written afresh. Leave the files in pages/, other tests may use them."
        : `If the next run stops in the same way, open ${file} in your editor and correct the line the error names.`,
    );
  }
  const stuck = /^no progress/i.test(summary);
  const address = /is not in the allowed urls \((.*?)\)/.exec(summary);
  if (address)
    out.push(
      `The run asked for an address other than the application's (${address[1]}). If that is ` +
        "not the application's address, correct it on the Set up screen and press Save.",
    );
  if (stuck) {
    if (out.length === 0)
      out.push(
        `The model${model ? ` (${model})` : ""} proposed the same step again and again and a rule ` +
          "sent it back each time, so the run stopped instead of spending more.",
        again,
      );
    out.push(
      `If it stops at the same place again, use a more capable model${
        model ? ` than ${model}` : ""
      }: on the Set up screen change the model name, press Save, and start the run again.`,
    );
  }
  return out;
}

/**
 * The run as six steps and one sentence. `status` is the run's status as the
 * page shows it; `waitingFor` is the heading of an approval nobody has
 * answered yet.
 */
export function progressOf(events: AnyRunEvent[], status: string, waitingFor?: string): Progress {
  let reached = 0;
  let designed = false;
  let ran = false;
  for (const e of events) {
    const tool = fullName(e);
    if (e.kind === "inference" || e.kind === "policy" || e.kind === "call") {
      if (/test_design$/.test(tool)) reached = Math.max(reached, 1);
      else if (tool === "pw.run_tests") reached = Math.max(reached, 3);
      else if (TRACKER_WRITE.test(tool)) reached = Math.max(reached, 4);
      else if (
        tool === "fs.write_file" ||
        tool === "fs.replace_in_file" ||
        tool === "bdd2pw.scaffold"
      )
        reached = Math.max(reached, ran ? 3 : 2);
    }
    if (e.kind === "call" && /test_design$/.test(tool)) designed = true;
    if (e.kind === "call" && tool === "pw.run_tests") ran = true;
  }
  const ended = status !== "running";
  const ok = status === "done";
  const finished = STEPS.length - 1;
  const steps = STEPS.map((name, i) => {
    let state: StepState = i < reached ? "done" : i === reached ? "now" : "todo";
    // A run that ended got as far as the step it was in, and no further: a run that
    // stopped at its test cases never ran a test.
    if (ended)
      state =
        i === finished
          ? ok
            ? "done"
            : status === "blocked"
              ? "attention"
              : "failed"
          : ok || i <= reached
            ? "done"
            : "todo";
    return { name: name as string, state };
  });
  // A run that never proposed test cases (the design stage is off) did not skip them by failing.
  if (!designed && reached > 1 && steps[1]) steps[1].state = "done";
  const last = events[events.length - 1];
  let now = "";
  if (ended) {
    const end = [...events].reverse().find((e) => e.kind === "end");
    const summary = str(
      (end?.payload as unknown as Record<string, unknown> | undefined)?.["summary"],
    );
    // "Blocked" is the ledger's word for two different endings: the run did its
    // work and its final check left something for a person, or the run could
    // not go on. Neither is a breakdown, and only the second stopped early.
    const checked = /^(verifier gaps remain|the suite is red)/.test(summary);
    now =
      status === "done"
        ? "The run finished."
        : status === "blocked"
          ? checked
            ? "The run finished its work. Its final check left something for a person: see below."
            : "The run stopped before it finished, and needs a person: see below."
          : `The run ended (${status}).` + (summary ? ` ${summary.split("\n")[0]}` : "");
    if (status === "blocked") {
      const verify = [...events].reverse().find((e) => e.kind === "verify");
      const gaps = /^verifier gaps remain/.test(summary)
        ? list((verify?.payload as unknown as Record<string, unknown> | undefined)?.["gaps"])
            .map((g) => needOf(obj(g)))
            .filter(Boolean)
        : [];
      const said = summary ? summary.charAt(0).toUpperCase() + summary.slice(1) : "";
      const next = nextStepsOf(events, status);
      return {
        steps,
        now,
        needs: gaps.length > 0 ? gaps : said ? [said] : [],
        ...(next.length > 0 ? { next } : {}),
      };
    }
    const next = nextStepsOf(events, status);
    if (next.length > 0) return { steps, now, next };
  } else if (waitingFor) {
    now = `Waiting for you: ${waitingFor}.`;
  } else if (last) {
    const p = last.payload as unknown as Record<string, unknown>;
    const tool = fullName(last);
    if (last.kind === "call") now = `Now: ${doing(tool)}.`;
    else if (last.kind === "policy" && p["decision"] === "refuse")
      now = `A rule sent back the model's last step (${doing(tool)}); the model is correcting it.`;
    else if (last.kind === "inference") now = `Next: ${doing(tool)}.`;
    else now = "The model is working out the next step. This can take up to a minute.";
  }
  return { steps, now };
}

// ── What the tests did ──

export interface ResultRow {
  title: string;
  file: string;
  status: string;
  /** One entry per browser the project runs, when it runs more than one. */
  browsers: Array<{ name: string; status: string }>;
  /** Why it failed, in the test runner's words. */
  message?: string;
}

export interface Results {
  passed: number;
  failed: number;
  skipped: number;
  green: boolean;
  /** How many times the whole suite ran in this run; the rows are of the last one. */
  runs: number;
  rows: ResultRow[];
  /** Runs of one test alone (a repair being checked) after that result; they are not in the rows. */
  checksAfter?: number;
  /** The test file stopped compiling after that result: the error, and no test has run since. */
  uncompiled?: string;
}

/**
 * The last result of the WHOLE suite in the run, one row per test.
 *
 * A run narrowed to one test (`grep` and the like) is a repair being checked,
 * not the suite. Run 20261209T173107Z-6ba73a4d ended with the suite at 6
 * passed and 3 failed, then ran the one failing test alone, and the page said
 * "0 passed, 3 failed — the last of 4 runs of the suite". The same reading as
 * `lastFullRun` (`triage/settle.ts`) and `isFullRun` (`runtime/rerun.ts`).
 * When the run made no whole-suite run, the last narrowed one is shown.
 */
export function resultsOf(events: AnyRunEvent[]): Results | undefined {
  const calls = new Map<number, boolean>();
  let last: Record<string, unknown> | undefined;
  let narrowed: Record<string, unknown> | undefined;
  let runs = 0;
  let checks = 0;
  let checksAfter = 0;
  let uncompiled: string | undefined;
  for (const e of events) {
    const p = e.payload as unknown as Record<string, unknown>;
    if (e.kind === "call" && fullName(e) === "pw.run_tests")
      calls.set(e.eventId, isFullRun(obj(p["args"])));
    if (e.kind !== "observation") continue;
    const full = calls.get(Number(p["eventIdOfCall"]));
    if (full === undefined) continue;
    const result = obj(p["result"]);
    if (typeof result["passed"] !== "number") {
      const message = str(result["message"]);
      if (full && p["ok"] === false && message.startsWith(SPEC_DOES_NOT_COMPILE))
        uncompiled = message.split("\n").slice(1).join("\n").trim() || message;
      continue;
    }
    if (full) {
      runs++;
      last = result;
      checksAfter = 0;
      uncompiled = undefined;
    } else {
      checks++;
      checksAfter++;
      narrowed = result;
    }
  }
  if (!last) {
    last = narrowed;
    runs = checks;
    checksAfter = 0;
  }
  if (!last) return undefined;
  const why = new Map<string, string>();
  for (const f of list(last["failures"])) {
    const x = obj(f);
    why.set(`${str(x["file"])}\n${str(x["title"])}`, str(x["message"]).split("\n")[0] ?? "");
  }
  const rows: ResultRow[] = list(last["tests"]).map((t) => {
    const x = obj(t);
    const message = why.get(`${str(x["file"])}\n${str(x["title"])}`);
    return {
      title: str(x["title"]),
      file: str(x["file"]),
      status: str(x["status"]),
      browsers: list(x["browsers"]).map((b) => ({
        name: str(obj(b)["project"]),
        status: str(obj(b)["status"]),
      })),
      ...(message ? { message } : {}),
    };
  });
  // An older record lists only the failures.
  if (rows.length === 0)
    for (const f of list(last["failures"])) {
      const x = obj(f);
      rows.push({
        title: str(x["title"]),
        file: str(x["file"]),
        status: "failed",
        browsers: [],
        message: str(x["message"]).split("\n")[0] ?? "",
      });
    }
  return {
    passed: Number(last["passed"]),
    failed: Number(last["failed"] ?? 0),
    skipped: Number(last["skipped"] ?? 0),
    green: last["green"] === true,
    runs,
    rows,
    ...(checksAfter > 0 ? { checksAfter } : {}),
    ...(uncompiled !== undefined ? { uncompiled } : {}),
  };
}
