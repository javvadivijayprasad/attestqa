import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConfigFromObject, ConfigError } from "../src/config.js";
import { jiraBugsJql } from "../src/governance/bug-view.js";
import { AdoBugEvidence } from "../src/mcp/adapters/ado-evidence.js";
import { JiraTools, type JiraConnection } from "../src/mcp/adapters/jira.js";
import type { FetchLike } from "../src/mcp/adapters/tcg.js";
import type { ToolClient, ToolResult } from "../src/runtime/tools.js";

/**
 * A bug belongs under its story (3.1.0).
 *
 * Azure DevOps: the bug was always created with the story as its parent; it now
 * also carries the failing test's screenshot, video and trace. Jira: with
 * `agent.bug_as: subtask` the bug is a sub-task of the story, and a later run
 * still finds it among the project's bugs.
 */
type Call = { url: string; method: string; body?: string };

function fake(
  routes: Array<[string, { status?: number; body: unknown }]>,
  calls: Call[],
): FetchLike {
  return async (url, init) => {
    calls.push({
      url,
      method: init.method,
      ...(init.body !== undefined ? { body: init.body } : {}),
    });
    const hit = routes.find(([k]) => url.includes(k));
    const r = hit?.[1] ?? { status: 404, body: { errorMessages: ["not found"] } };
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      text: async () => (typeof r.body === "string" ? r.body : JSON.stringify(r.body)),
    };
  };
}

const CLOUD: JiraConnection = {
  baseUrl: "https://acme.atlassian.net/",
  auth: { kind: "basic", email: "qa@acme.test", token: "tok" },
};
const BUG = {
  projectKey: "SHOP",
  summary: "AC-2: Remove leaves the item in the cart",
  description: "Steps: add the Backpack, choose Remove. The badge still says 1.",
  storyKey: "SHOP-12",
};

describe("agent.bug_as", () => {
  const base = {
    agent: {
      model: "claude-sonnet-4-6",
      servers: ["jira"],
      scope: { work_items: ["SHOP-1"], paths: ["tests/**"] },
      budgets: { steps: 10, tokens: 1000 },
    },
  };
  it("is linked or subtask, and absent unless set", () => {
    expect(agentConfigFromObject(base, "c.yaml").bug_as).toBeUndefined();
    expect(
      agentConfigFromObject({ agent: { ...base.agent, bug_as: "subtask" } }, "c.yaml").bug_as,
    ).toBe("subtask");
    expect(() =>
      agentConfigFromObject({ agent: { ...base.agent, bug_as: "child" } }, "c.yaml"),
    ).toThrow(ConfigError);
  });
});

describe("a Jira bug as a sub-task of its story", () => {
  const types = (list: Array<{ id: string; name: string; subtask: boolean }>) =>
    ["/issue/createmeta/SHOP/issuetypes", { body: { issueTypes: list } }] as [
      string,
      { body: unknown },
    ];

  it("unset, it is a Bug with a link, exactly as before, and the types are not even asked for", async () => {
    const calls: Call[] = [];
    const t = new JiraTools(CLOUD, {
      fetch: fake(
        [
          ["/issueLink", { status: 201, body: "" }],
          ["/issue", { status: 201, body: { key: "SHOP-20" } }],
        ],
        calls,
      ),
    });
    const r = await t.call("jira", "create_bug", BUG);
    expect(calls.map((c) => c.url.replace(/^.*\/rest\/api\/3/, ""))).toEqual([
      "/issue",
      "/issueLink",
    ]);
    expect(JSON.parse(calls[0]!.body ?? "null").fields.issuetype).toEqual({ name: "Bug" });
    expect(r.result).not.toHaveProperty("subtaskOf");
    expect(r.result).not.toHaveProperty("subtaskNote");
  });

  it("subtask: created under the story with the sub-task type made for bugs, labelled, and not linked twice", async () => {
    const calls: Call[] = [];
    const t = new JiraTools(CLOUD, {
      bugAs: "subtask",
      fetch: fake(
        [
          types([
            { id: "10001", name: "Story", subtask: false },
            { id: "10003", name: "Sub-task", subtask: true },
            { id: "10007", name: "Sub-bug", subtask: true },
          ]),
          ["/issue", { status: 201, body: { key: "SHOP-21" } }],
        ],
        calls,
      ),
    });
    const r = await t.call("jira", "create_bug", BUG);
    expect(r.ok).toBe(true);
    const created = JSON.parse(calls.find((c) => c.method === "POST")!.body ?? "null");
    expect(created.fields.issuetype).toEqual({ id: "10007" });
    expect(created.fields.parent).toEqual({ key: "SHOP-12" });
    expect(created.fields.labels).toEqual(["agentic-qa", "attestqa-bug"]);
    expect(calls.some((c) => c.url.includes("/issueLink"))).toBe(false);
    expect(r.result).toMatchObject({ key: "SHOP-21", linked: true, subtaskOf: "SHOP-12" });
  });

  it("subtask, with only the plain sub-task type: that one is used", async () => {
    const calls: Call[] = [];
    const t = new JiraTools(CLOUD, {
      bugAs: "subtask",
      fetch: fake(
        [
          types([{ id: "10003", name: "Sub-task", subtask: true }]),
          ["/issue", { status: 201, body: { key: "SHOP-22" } }],
        ],
        calls,
      ),
    });
    await t.call("jira", "create_bug", BUG);
    const created = JSON.parse(calls.find((c) => c.method === "POST")!.body ?? "null");
    expect(created.fields.issuetype).toEqual({ id: "10003" });
  });

  it("subtask, in a project with no sub-task type: a linked Bug, and the result says why", async () => {
    const calls: Call[] = [];
    const t = new JiraTools(CLOUD, {
      bugAs: "subtask",
      fetch: fake(
        [
          types([{ id: "10001", name: "Story", subtask: false }]),
          ["/issuetype", { body: [{ id: "10001", name: "Story", subtask: false }] }],
          ["/issueLink", { status: 201, body: "" }],
          ["/issue", { status: 201, body: { key: "SHOP-23" } }],
        ],
        calls,
      ),
    });
    const r = await t.call("jira", "create_bug", BUG);
    const created = JSON.parse(
      calls.find((c) => c.method === "POST" && c.url.endsWith("/issue"))!.body ?? "null",
    );
    expect(created.fields.issuetype).toEqual({ name: "Bug" });
    expect(created.fields.parent).toBeUndefined();
    expect(calls.some((c) => c.url.includes("/issueLink"))).toBe(true);
    expect((r.result as { subtaskNote: string }).subtaskNote).toContain("no sub-task type");
  });

  it("a later run finds such a bug: the search for the project's bugs takes the label too", () => {
    expect(jiraBugsJql("SHOP")).toBe(
      'project = SHOP AND (issuetype = Bug OR labels = "attestqa-bug") ORDER BY updated DESC',
    );
  });
});

describe("an Azure DevOps bug carries the failing test's evidence", () => {
  const CONN = { orgUrl: "https://dev.azure.com/acme/", project: "Shop Web", pat: "pat" };
  const BUG_ARGS = {
    action: "create",
    workItemType: "Bug",
    project: "Shop Web",
    parentId: 195,
    fields: [{ name: "System.Title", value: "AC-2: Remove leaves the item in the cart" }],
  };

  function setup(
    opts: { upload?: number; link?: number; parent?: "none" | "there" | "refused" } = {},
  ) {
    // What was asked about the bug's parent: the read, and the link when one is added.
    const parentCalls: Array<{ method: string; url: string; body?: unknown }> = [];
    const ws = mkdtempSync(join(tmpdir(), "aqa-adoev-"));
    const dir = join(ws, "test-results", "cart");
    mkdirSync(dir, { recursive: true });
    for (const f of ["test-failed-1.png", "video.webm", "trace.zip", "notes.txt"])
      writeFileSync(join(dir, f), `bytes of ${f}`);
    const outside = join(mkdtempSync(join(tmpdir(), "aqa-other-")), "secret.png");
    writeFileSync(outside, "x");
    const seen: Array<{ server: string; name: string; args: Record<string, unknown> }> = [];
    const inner: ToolClient = {
      listTools: async () => [],
      call: async (server, name, args): Promise<ToolResult> => {
        seen.push({ server, name, args });
        if (server === "pw")
          return {
            ok: true,
            artefacts: [],
            result: {
              failed: 2,
              failures: [
                {
                  title: "AC-2: Remove takes the item out of the cart",
                  screenshot: join(dir, "test-failed-1.png"),
                  video: join(dir, "video.webm"),
                  trace: join(dir, "trace.zip"),
                },
                {
                  title: "AC-3: the total is shown",
                  screenshot: outside,
                  trace: join(dir, "notes.txt"),
                },
              ],
            },
          };
        return { ok: true, artefacts: [], result: { id: 412, url: "https://dev.azure.com/x/412" } };
      },
    };
    const sent: Array<{ url: string; method: string; type: string; body: unknown }> = [];
    const tools = new AdoBugEvidence(inner, CONN, ws, {
      fetch: async (url, init) => {
        const text = typeof init.body === "string" ? init.body : "";
        if (init.method === "GET" || text.includes("Hierarchy-Reverse")) {
          parentCalls.push({
            method: init.method,
            url,
            ...(text ? { body: JSON.parse(text) } : {}),
          });
          const refused = init.method === "PATCH" && opts.parent === "refused";
          return {
            ok: !refused,
            status: refused ? 403 : 200,
            json: async () => ({
              id: 412,
              relations:
                opts.parent === "there"
                  ? [
                      {
                        rel: "System.LinkTypes.Hierarchy-Reverse",
                        url: "https://dev.azure.com/acme/_apis/wit/workItems/195",
                      },
                    ]
                  : [],
            }),
          };
        }
        sent.push({
          url,
          method: init.method,
          type: init.headers["content-type"] ?? "",
          body: text ? JSON.parse(text) : (init.body as Uint8Array).length,
        });
        const status = init.method === "POST" ? (opts.upload ?? 201) : (opts.link ?? 200);
        return {
          ok: status < 400,
          status,
          json: async () => ({
            id: "a1",
            url: `https://dev.azure.com/acme/_apis/wit/attachments/a${sent.length}`,
          }),
        };
      },
    });
    return { tools, seen, sent, dir, outside, parentCalls };
  }

  it("uploads the screenshot, video and trace of that bug's test and links them to the new bug", async () => {
    const { tools, seen, sent } = setup();
    await tools.call("pw", "run_tests", {});
    const r = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    // The call the person approved went out unchanged.
    expect(seen[1]?.args).toEqual(BUG_ARGS);
    expect(r.result).toEqual({
      id: 412,
      url: "https://dev.azure.com/x/412",
      parent: "195",
      parentLink: "added",
      attached: 3,
    });
    expect(
      sent.map((s) => `${s.method} ${s.url.replace("https://dev.azure.com/acme/", "")}`),
    ).toEqual([
      "POST Shop%20Web/_apis/wit/attachments?fileName=test-failed-1.png&api-version=7.1",
      "PATCH Shop%20Web/_apis/wit/workitems/412?api-version=7.1",
      "POST Shop%20Web/_apis/wit/attachments?fileName=video.webm&api-version=7.1",
      "PATCH Shop%20Web/_apis/wit/workitems/412?api-version=7.1",
      "POST Shop%20Web/_apis/wit/attachments?fileName=trace.zip&api-version=7.1",
      "PATCH Shop%20Web/_apis/wit/workitems/412?api-version=7.1",
    ]);
    expect(sent[1]).toMatchObject({
      type: "application/json-patch+json",
      body: [{ op: "add", path: "/relations/-", value: { rel: "AttachedFile" } }],
    });
  });

  it("sends nothing from outside the test project and nothing that is not evidence", async () => {
    const { tools, sent, outside, dir } = setup();
    await tools.call("pw", "run_tests", {});
    const r = await tools.call("ado", "wit_work_item_write", {
      ...BUG_ARGS,
      fields: [{ name: "System.Title", value: "AC-3: the total is missing" }],
    });
    expect(sent).toEqual([]);
    expect(r.result).toMatchObject({
      id: 412,
      attached: 0,
      notAttached: [
        { path: outside, why: "outside the test project" },
        { path: join(dir, "notes.txt"), why: "not a screenshot, video or trace" },
      ],
    });
  });

  it("a refused upload does not fail the bug: it is filed, and the result says what is missing", async () => {
    const { tools } = setup({ upload: 403 });
    await tools.call("pw", "run_tests", {});
    const r = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    expect(r.ok).toBe(true);
    expect((r.result as { attached: number; notAttached: unknown[] }).attached).toBe(0);
    expect(JSON.stringify(r.result)).toContain("Azure DevOps refused the upload (403)");
  });

  it("leaves every other call alone: no full run yet, a filtered run, a write that is not a new bug", async () => {
    const { tools, sent, parentCalls } = setup();
    const before = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    // No evidence yet, but the bug is still put under its story.
    expect(before.result).toEqual({
      id: 412,
      url: "https://dev.azure.com/x/412",
      parent: "195",
      parentLink: "added",
    });
    await tools.call("pw", "run_tests", { grep: "AC-2" });
    await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    await tools.call("pw", "run_tests", {});
    const asked = parentCalls.length;
    await tools.call("ado", "wit_work_item_write", { ...BUG_ARGS, workItemType: "Task" });
    await tools.call("ado", "wit_add_work_item_comment", { workItemId: 195, text: "x" });
    expect(sent).toEqual([]);
    expect(parentCalls.length).toBe(asked);
  });

  // Run 20261207T222426Z-a12ce30f: bug #210 was created with parentId 205 and
  // had no link to the story; the server made none.
  it("a bug the server created with no parent is linked under the story the call named", async () => {
    const { tools, parentCalls } = setup({ parent: "none" });
    const r = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    expect(r.result).toMatchObject({ parent: "195", parentLink: "added" });
    expect(
      parentCalls.map((c) => `${c.method} ${c.url.replace("https://dev.azure.com/acme/", "")}`),
    ).toEqual([
      "GET Shop%20Web/_apis/wit/workitems/412?$expand=relations&api-version=7.1",
      "PATCH Shop%20Web/_apis/wit/workitems/412?api-version=7.1",
    ]);
    expect(parentCalls[1]?.body).toEqual([
      {
        op: "add",
        path: "/relations/-",
        value: {
          rel: "System.LinkTypes.Hierarchy-Reverse",
          url: "https://dev.azure.com/acme/_apis/wit/workItems/195",
        },
      },
    ]);
  });

  it("a bug that already has its parent is not linked twice", async () => {
    const { tools, parentCalls } = setup({ parent: "there" });
    const r = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    expect(r.result).toMatchObject({ parent: "195", parentLink: "already there" });
    expect(parentCalls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("a refused link does not fail the bug; the result says it must be linked by hand", async () => {
    const { tools } = setup({ parent: "refused" });
    const r = await tools.call("ado", "wit_work_item_write", BUG_ARGS);
    expect(r.ok).toBe(true);
    expect((r.result as { parentNote: string }).parentNote).toBe(
      "the bug is not linked under story 195 (Azure DevOps refused the link (403)); link it by hand",
    );
  });

  it("a bug created with no story named is left as it is", async () => {
    const { tools, parentCalls } = setup();
    const noParent: Record<string, unknown> = { ...BUG_ARGS };
    delete noParent["parentId"];
    const r = await tools.call("ado", "wit_work_item_write", noParent);
    expect(r.result).toEqual({ id: 412, url: "https://dev.azure.com/x/412" });
    expect(parentCalls).toEqual([]);
  });
});
