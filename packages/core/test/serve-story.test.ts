import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalsBoard, listRuns, usualRun } from "../src/serve/api.js";
import { startServer, type Serving } from "../src/serve/server.js";
import { storyId, storyPreview, type JsonFetcher } from "../src/serve/story.js";
import { ENDED, project, RUNNING, waitingApproval } from "./serve-fixture.js";

const workspace = (env: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "aqa-story-"));
  writeFileSync(join(dir, ".env"), env, "utf8");
  return dir;
};
const ADO_ENV =
  "AZURE_DEVOPS_ORG_URL=https://dev.azure.com/acme\nAZURE_DEVOPS_PROJECT=shop\nAZURE_DEVOPS_PAT=pat-SECRET\n";

// Story 195 of the 7 Dec 2026 user test, as Azure DevOps returns a work item.
const STORY_195 = {
  id: 195,
  fields: {
    "System.Title": "Remove a product from the cart",
    "System.State": "Active",
    "System.WorkItemType": "User Story",
    "System.Description": "<div>As a shopper I want to remove a product <b>from my cart</b>.</div>",
    "Microsoft.VSTS.Common.AcceptanceCriteria":
      "<ol><li>Remove on one of two products leaves the other.</li><li>Removing the last product leaves no badge.</li></ol><script>alert(1)</script>",
  },
};

describe("the story shown back on New run", () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const answering =
    (status: number, body: unknown): JsonFetcher =>
    async (url, init) => {
      calls.push({ url, headers: init.headers });
      return { status, json: async () => body };
    };
  afterEach(() => calls.splice(0));

  it("reads one story's name of any spelling", () => {
    expect(storyId("AB#195")).toBe("195");
    expect(storyId(" #195 ")).toBe("195");
    expect(storyId("195")).toBe("195");
    expect(storyId("shop-12")).toBe("SHOP-12");
    for (const bad of ["", "195; drop", "../195", "SHOP", "12-SHOP", "a b"])
      expect(storyId(bad)).toBeUndefined();
  });

  it("asks Azure DevOps for the story, and gives it back as text", async () => {
    const r = await storyPreview(
      workspace(ADO_ENV),
      ["100-400"],
      "AB#195",
      answering(200, STORY_195),
      {},
    );
    expect(calls[0]?.url).toBe(
      "https://dev.azure.com/acme/shop/_apis/wit/workitems/195?fields=System.Title,System.State,System.WorkItemType,System.Description,Microsoft.VSTS.Common.AcceptanceCriteria&api-version=7.1",
    );
    expect(calls[0]?.headers["authorization"]).toBe(
      `Basic ${Buffer.from(":pat-SECRET").toString("base64")}`,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.story).toMatchObject({
      id: "195",
      tracker: "Azure DevOps",
      title: "Remove a product from the cart",
      state: "Active",
      type: "User Story",
    });
    expect(r.story.criteria).toContain("Remove on one of two products leaves the other.");
    expect(r.story.criteria).toContain("Removing the last product leaves no badge.");
    // Markup is gone; what is left is shown as text by the page.
    expect(JSON.stringify(r.story)).not.toMatch(/<\w|SECRET/);
  });

  it("asks nothing for a story the project may not work on", async () => {
    const r = await storyPreview(
      workspace(ADO_ENV),
      ["100-150"],
      "195",
      answering(200, STORY_195),
      {},
    );
    expect(r).toEqual({
      ok: false,
      message:
        "story 195 is outside the stories this project may work on (100-150); a run for it would be refused",
    });
    expect(calls).toEqual([]);
    expect(
      (await storyPreview(workspace(ADO_ENV), ["100-400"], "one", answering(200, {}), {})).ok,
    ).toBe(false);
    expect(calls).toEqual([]);
  });

  it("says what went wrong in words, with no credential in them", async () => {
    const ws = workspace(ADO_ENV);
    const said = async (f: JsonFetcher, w = ws) => {
      const r = await storyPreview(w, ["100-400"], "195", f, {});
      return r.ok ? "" : r.message;
    };
    expect(await said(answering(404, {}))).toBe(
      "Azure DevOps has no work item 195 in project shop",
    );
    // A token it does not accept is answered with a sign-in page.
    expect(await said(answering(203, {}))).toBe(
      "Azure DevOps refused the access token (or it has expired)",
    );
    expect(
      await said(async () => {
        throw new Error("fetch failed");
      }),
    ).toBe("Azure DevOps: could not connect");
    expect(await said(answering(200, STORY_195), workspace(""))).toBe(
      "Azure DevOps is not set up yet: see Set up",
    );
  });

  it("Jira: the summary, the status and the description, with the email and token", async () => {
    const ws = workspace(
      "JIRA_BASE_URL=https://acme.atlassian.net\nJIRA_EMAIL=qa@acme.example\nJIRA_API_TOKEN=tok-SECRET\n",
    );
    const issue = {
      fields: {
        summary: "Sign in with a wrong password",
        status: { name: "To Do" },
        issuetype: { name: "Story" },
        description: "h3. Acceptance criteria\n# A wrong password is refused.",
      },
    };
    const r = await storyPreview(ws, ["SHOP-*"], "shop-12", answering(200, issue), {});
    expect(calls[0]?.url).toBe(
      "https://acme.atlassian.net/rest/api/2/issue/SHOP-12?fields=summary,status,issuetype,description",
    );
    expect(r).toEqual({
      ok: true,
      story: {
        id: "SHOP-12",
        tracker: "Jira",
        title: "Sign in with a wrong password",
        state: "To Do",
        type: "Story",
        description: "h3. Acceptance criteria\n# A wrong password is refused.",
      },
    });
    const refused = await storyPreview(ws, ["SHOP-*"], "SHOP-12", answering(401, {}), {});
    expect(refused).toEqual({ ok: false, message: "Jira refused the email or the token" });
    // The environment's value is the one a run would use.
    await storyPreview(ws, ["SHOP-*"], "SHOP-12", answering(200, issue), { JIRA_PAT: "dc-pat" });
    expect(calls[2]?.headers["authorization"]).toBe("Bearer dc-pat");
  });
});

describe("what the Runs, Approvals and New run screens are given", () => {
  let serving: Serving | undefined;
  afterEach(async () => {
    await serving?.close();
    serving = undefined;
  });

  it("each run with its story, where it is and its last result", () => {
    const runs = listRuns(project());
    const ended = runs.find((r) => r.runId === ENDED);
    const running = runs.find((r) => r.runId === RUNNING);
    expect(ended?.step).toBe("Finished");
    expect(ended?.now).toMatch(/^The run /);
    expect(running?.status).toBe("running");
    expect(running?.step).not.toBe("");
    for (const r of runs) expect(typeof r.now).toBe("string");
  });

  it("the decisions waiting, oldest first, then those given; and a run's usual size", async () => {
    const ctx = project();
    expect(approvalsBoard(ctx)).toEqual({ waiting: [], answered: [] });
    const { answer } = waitingApproval(ctx, "ap-board");
    const board = approvalsBoard(ctx);
    expect(board.waiting.map((w) => w.approvalId)).toEqual(["ap-board"]);
    expect(board.waiting[0]).toMatchObject({ runId: RUNNING, decision: null });
    expect(board.waiting[0]?.title.length).toBeGreaterThan(3);

    serving = await startServer({
      ctx,
      version: "9.9.9",
      port: 0,
      storyFetcher: async () => ({ status: 200, json: async () => STORY_195 }),
    });
    const s = serving;
    const call = async (path: string, init: RequestInit = {}) => {
      const r = await fetch(s.url + path, {
        ...init,
        headers: {
          "x-aqa-token": s.token,
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
      });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };
    const state = (await call("api/state")).body;
    expect(state["pending"]).toBe(1);
    expect((state["waiting"] as Array<{ approvalId: string }>)[0]?.approvalId).toBe("ap-board");
    expect((state["kindMeanings"] as Record<string, string>)["functional"]).toContain(
      "acceptance criteria",
    );

    // The fixture config allows stories 1-20: 195 is said to be outside, and 12 is asked for.
    const outside = await call("api/story/195");
    expect(outside.status).toBe(404);
    expect(String(outside.body["message"])).toContain(
      "outside the stories this project may work on",
    );
    const none = await call("api/story/12");
    expect(String(none.body["message"])).toBe("Azure DevOps is not set up yet: see Set up");
    writeFileSync(join(ctx.workspace, ".env"), ADO_ENV, "utf8");
    const found = await call("api/story/12");
    expect(found.status).toBe(200);
    expect(found.body["title"]).toBe("Remove a product from the cart");
    expect(JSON.stringify(found.body)).not.toContain("SECRET");

    await call(`api/runs/${RUNNING}/approvals/ap-board`, {
      method: "POST",
      body: JSON.stringify({ decision: "denied", reason: "D1 repeats D2" }),
    });
    await answer;
    const after = (await call("api/approvals")).body;
    expect(after["waiting"]).toEqual([]);
    expect((after["answered"] as Array<Record<string, unknown>>)[0]).toMatchObject({
      approvalId: "ap-board",
      decision: "denied",
      reason: "D1 repeats D2",
    });
    expect(usualRun(ctx).runs).toBeGreaterThanOrEqual(0);
    expect((await call("api/usual")).status).toBe(200);
  });
});
