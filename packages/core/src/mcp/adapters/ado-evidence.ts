/**
 * A bug filed in Azure DevOps is under its story and carries the failing
 * test's evidence (3.1.0).
 *
 * Under its story: the create call names the story as `parentId`, and the
 * approval says "under story N". Run 20261207T222426Z-a12ce30f (story 205):
 * bug #210 was created by that call and had no link to the story at all; the
 * Microsoft server took the argument and made no link. So after the bug is
 * created this reads it back, and where it has no parent it adds the link the
 * approved call asked for.
 *
 * The Azure DevOps server is Microsoft's and has no call that attaches a file,
 * so until now only a Jira bug carried its screenshot. This sits in front of
 * the tools and does one thing: when a Bug has just been created, it uploads
 * the screenshot, video and trace of the failing test that bug is about, and
 * links them to the new work item.
 *
 * What it does not do. It never decides that a bug is filed: it acts only
 * after `ado.wit_work_item_write` created one, which a rule allowed and a
 * person approved. It never lets the agent choose a file: the files are the
 * ones Playwright named in the last full run of the suite, matched to the bug
 * the same way the end-of-run settlement matches them for Jira, and each must
 * be inside the test project and be a picture, a video or a trace. A failed
 * upload does not fail the bug: the result says what was not attached.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { ADO_BUG_TOOL, isBugCreate, proposedBug } from "../../governance/bug-view.js";
import type { ToolClient, ToolDescriptor, ToolResult } from "../../runtime/tools.js";
import { evidenceFor, failureEvidence, isFullRun } from "../../triage/settle.js";
import { asArray, asRecord } from "../../verify/evidence.js";

const EVIDENCE_EXT = /\.(png|jpe?g|webm|zip)$/i;
const MAX_EVIDENCE_BYTES = 20 * 1024 * 1024;
const MAX_EVIDENCE_FILES = 5;

export interface AdoConnection {
  /** `https://dev.azure.com/<org>`. */
  orgUrl: string;
  project: string;
  pat: string;
}

type Upload = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array | string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface AdoEvidenceOptions {
  fetch?: Upload;
}

export class AdoBugEvidence implements ToolClient {
  /** The result of the last run of the whole suite. */
  private lastFull: Record<string, unknown> | undefined;
  private readonly send: Upload;

  constructor(
    private readonly inner: ToolClient,
    private readonly conn: AdoConnection,
    private readonly evidenceRoot: string,
    opts: AdoEvidenceOptions = {},
  ) {
    this.send = opts.fetch ?? (fetch as unknown as Upload);
  }

  listTools(): Promise<ToolDescriptor[]> {
    return this.inner.listTools();
  }

  async call(server: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const out = await this.inner.call(server, name, args);
    const toolName = `${server}.${name}`;
    if (toolName === "pw.run_tests" && out.ok && isFullRun(args))
      this.lastFull = asRecord(out.result) ?? undefined;
    if (!out.ok || toolName !== ADO_BUG_TOOL || !isBugCreate({ toolName, args })) return out;
    const result = asRecord(out.result);
    const id = result?.["id"];
    if (!result || (typeof id !== "number" && typeof id !== "string")) return out;
    const parent = await this.underStory(String(id), args["parentId"]);
    const withParent = parent ? { ...out, result: { ...result, ...parent } } : out;
    if (!this.lastFull) return withParent;
    const failing = asArray(this.lastFull["failures"])
      .map((f) => asRecord(f)?.["title"])
      .filter((t): t is string => typeof t === "string");
    const files = evidenceFor(
      proposedBug({ toolName, args })?.title ?? "",
      failing,
      failureEvidence(this.lastFull),
    );
    if (files.length === 0) return withParent;
    const { attached, skipped } = await this.attach(String(id), files);
    return {
      ...out,
      result: {
        ...result,
        ...(parent ?? {}),
        attached,
        ...(skipped.length > 0 ? { notAttached: skipped } : {}),
      },
    };
  }

  /**
   * The bug's link to the story it was created for: left alone when the bug
   * already has a parent, added when it has none. A failure here does not fail
   * the bug; the result says the link is missing.
   */
  private async underStory(
    id: string,
    parentId: unknown,
  ): Promise<
    { parent: string; parentLink: "already there" | "added" } | { parentNote: string } | undefined
  > {
    const parent =
      typeof parentId === "number" || (typeof parentId === "string" && /^\d+$/.test(parentId))
        ? String(parentId)
        : undefined;
    if (!parent) return undefined;
    const org = this.conn.orgUrl.replace(/\/+$/, "");
    const base = `${org}/${encodeURIComponent(this.conn.project)}/_apis/wit`;
    const auth = `Basic ${Buffer.from(`:${this.conn.pat}`).toString("base64")}`;
    const missing = (why: string) => ({
      parentNote: `the bug is not linked under story ${parent} (${why}); link it by hand`,
    });
    try {
      const read = await this.send(
        `${base}/workitems/${encodeURIComponent(id)}?$expand=relations&api-version=7.1`,
        { method: "GET", headers: { authorization: auth } },
      );
      if (!read.ok) return missing(`Azure DevOps refused the read (${read.status})`);
      const relations = asArray(asRecord(await read.json())?.["relations"]);
      const has = relations.find(
        (r) => asRecord(r)?.["rel"] === "System.LinkTypes.Hierarchy-Reverse",
      );
      if (has) {
        const to =
          String(asRecord(has)?.["url"] ?? "")
            .split("/")
            .pop() ?? "";
        return { parent: to || parent, parentLink: "already there" };
      }
      const linked = await this.send(
        `${base}/workitems/${encodeURIComponent(id)}?api-version=7.1`,
        {
          method: "PATCH",
          headers: { authorization: auth, "content-type": "application/json-patch+json" },
          body: JSON.stringify([
            {
              op: "add",
              path: "/relations/-",
              value: {
                rel: "System.LinkTypes.Hierarchy-Reverse",
                url: `${org}/_apis/wit/workItems/${parent}`,
              },
            },
          ]),
        },
      );
      if (!linked.ok) return missing(`Azure DevOps refused the link (${linked.status})`);
      return { parent, parentLink: "added" };
    } catch (e) {
      return missing((e as Error).message);
    }
  }

  private async attach(
    id: string,
    files: string[],
  ): Promise<{ attached: number; skipped: Array<{ path: string; why: string }> }> {
    const skipped: Array<{ path: string; why: string }> = [];
    let attached = 0;
    const root = existsSync(this.evidenceRoot) ? realpathSync(this.evidenceRoot) : undefined;
    const base = `${this.conn.orgUrl.replace(/\/+$/, "")}/${encodeURIComponent(this.conn.project)}/_apis/wit`;
    const auth = `Basic ${Buffer.from(`:${this.conn.pat}`).toString("base64")}`;
    for (const raw of files) {
      if (attached >= MAX_EVIDENCE_FILES) {
        skipped.push({ path: raw, why: `more than ${MAX_EVIDENCE_FILES} files` });
        continue;
      }
      const given = isAbsolute(raw) ? raw : join(this.evidenceRoot, raw);
      if (!root || !existsSync(given)) {
        skipped.push({ path: raw, why: "not found" });
        continue;
      }
      const full = realpathSync(given);
      const rel = relative(root, full);
      if (rel.startsWith("..") || isAbsolute(rel) || resolve(root, rel) !== full) {
        skipped.push({ path: raw, why: "outside the test project" });
        continue;
      }
      if (!EVIDENCE_EXT.test(full)) {
        skipped.push({ path: raw, why: "not a screenshot, video or trace" });
        continue;
      }
      if (statSync(full).size > MAX_EVIDENCE_BYTES) {
        skipped.push({ path: raw, why: `larger than ${MAX_EVIDENCE_BYTES / 1024 / 1024} MB` });
        continue;
      }
      try {
        const up = await this.send(
          `${base}/attachments?fileName=${encodeURIComponent(basename(full))}&api-version=7.1`,
          {
            method: "POST",
            headers: { authorization: auth, "content-type": "application/octet-stream" },
            body: new Uint8Array(readFileSync(full)),
          },
        );
        const url = up.ok ? (asRecord(await up.json())?.["url"] as unknown) : undefined;
        if (typeof url !== "string") {
          skipped.push({ path: raw, why: `Azure DevOps refused the upload (${up.status})` });
          continue;
        }
        const linked = await this.send(
          `${base}/workitems/${encodeURIComponent(id)}?api-version=7.1`,
          {
            method: "PATCH",
            headers: { authorization: auth, "content-type": "application/json-patch+json" },
            body: JSON.stringify([
              {
                op: "add",
                path: "/relations/-",
                value: {
                  rel: "AttachedFile",
                  url,
                  attributes: { comment: "Evidence from the failing test (attestqa)" },
                },
              },
            ]),
          },
        );
        if (linked.ok) attached++;
        else skipped.push({ path: raw, why: `Azure DevOps refused the link (${linked.status})` });
      } catch (e) {
        skipped.push({ path: raw, why: (e as Error).message });
      }
    }
    return { attached, skipped };
  }
}
