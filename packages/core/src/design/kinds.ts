/**
 * The three kinds of test added in 3.0.0: responsive layout, cross-browser,
 * and visual.
 *
 * ── The rule every kind is held to ──
 * A kind is not a label. Each one has, in code:
 *   1. rules for a valid design item — what the item must state for a
 *      reviewer to be approving something definite;
 *   2. a source it may cite;
 *   3. a check that the test does what the kind claims, so "cross-browser"
 *      cannot be a test that ran in one browser and "visual" cannot be a
 *      comparison that accepts any image.
 * This file holds 1 and 3 for the three kinds; `validateDesign` and
 * `shapeProblems` (test-design.ts) call it, and `verify/story-to-tests.ts`
 * holds the part of 3 that only a finished run can show (which browsers a
 * test really ran in).
 *
 * ── Source ──
 * Like accessibility, these are asked for by the project, not by one
 * criterion: a story rarely says "and it works in Firefox". An item of these
 * kinds may cover "story" and cite the config (`agent.test_types`). It does
 * not count as the test of an acceptance criterion: a criterion still needs
 * a functional, accessibility or security item.
 */

export const PROJECT_KINDS = ["responsive", "cross-browser", "visual"] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

export const isProjectKind = (type: string): type is ProjectKind =>
  (PROJECT_KINDS as readonly string[]).includes(type);

/** Kinds the project's config asks for rather than one criterion: they may cover "story". */
export const coversStory = (type: string): boolean =>
  type === "accessibility" || isProjectKind(type);

export const BROWSERS = ["chromium", "firefox", "webkit"] as const;
export type Browser = (typeof BROWSERS)[number];

const BROWSER_WORDS: Array<[RegExp, Browser]> = [
  [/\b(chromium|chrome|edge|msedge)\b/i, "chromium"],
  [/\bfirefox\b/i, "firefox"],
  [/\b(webkit|safari)\b/i, "webkit"],
];

/** The browser engines a text names, in the order chromium, firefox, webkit. */
export function browsersNamed(text: string): Browser[] {
  return BROWSER_WORDS.filter(([re]) => re.test(text)).map(([, b]) => b);
}

export interface Viewport {
  width: number;
  height?: number;
}

/**
 * The viewports a text names: "390x844", "390 × 844", "768px", "1280 px wide".
 * A width is 240 to 3840: "AC-2" or "5 products" is not a viewport.
 */
export function viewportsNamed(text: string): Viewport[] {
  const out: Viewport[] = [];
  const seen = new Set<number>();
  const add = (w: number, h?: number): void => {
    if (w < 240 || w > 3840 || seen.has(w)) return;
    seen.add(w);
    out.push({ width: w, ...(h !== undefined ? { height: h } : {}) });
  };
  for (const m of text.matchAll(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/gi))
    add(Number(m[1]), Number(m[2]));
  for (const m of text.matchAll(/\b(\d{3,4})\s*px\b/gi)) add(Number(m[1]));
  return out;
}

/** The baseline images a text names: "home-hero.png". */
export function baselinesNamed(text: string): string[] {
  return [
    ...new Set(
      [...text.matchAll(/([A-Za-z0-9][A-Za-z0-9._-]*\.png)\b/g)].map((m) => m[1] as string),
    ),
  ];
}

interface ItemLike {
  type: string;
  conditions: string[];
  expected: string;
  rationale?: string;
}

const textOf = (it: ItemLike): string => `${it.conditions.join(" ; ")} ; ${it.expected}`;

/**
 * 1. What a design item of these kinds must state. Returned as the sentences
 * `validateDesign` sends back, each beginning with the item's id.
 */
export function kindItemProblems(it: ItemLike, at: string): string[] {
  const out: string[] = [];
  if (it.type === "responsive") {
    if (viewportsNamed(it.conditions.join(" ; ")).length === 0)
      out.push(
        `${at}: a responsive item names the viewport(s) it is checked at, in its conditions, as ` +
          'width x height — for example "viewport 390x844 (phone)", "viewport 768x1024 (tablet)". ' +
          "It names none, so a reviewer cannot tell what is being approved",
      );
    if (!it.rationale?.trim())
      out.push(
        `${at}: a responsive item says in "rationale" why these widths matter for this story — ` +
          "what changes on the page at that width (the menu collapses, the table becomes cards, " +
          "two columns become one). Widths chosen for no stated reason are not a test design",
      );
  }
  if (it.type === "cross-browser") {
    const named = browsersNamed(it.conditions.join(" ; "));
    if (named.length < 2)
      out.push(
        `${at}: a cross-browser item names, in its conditions, the browsers it must pass in — at ` +
          `least two of ${BROWSERS.join(", ")}. It names ${named.length === 0 ? "none" : `only ${named[0]}`}; ` +
          "one browser is an ordinary test",
      );
  }
  if (it.type === "visual") {
    const named = baselinesNamed(it.conditions.join(" ; "));
    if (named.length === 0)
      out.push(
        `${at}: a visual item names, in its conditions, the approved image it compares against — a ` +
          'file name ending .png, for example "baseline home-hero.png" — and what is in the picture ' +
          "(the whole page, or the region). The first image, and any later change to it, is approved " +
          "by a person through pw.approve_snapshots",
      );
  }
  return out;
}

const TOLERANCES = ["maxDiffPixelRatio", "maxDiffPixels", "threshold"] as const;

/**
 * 3. Whether a test's own text does what its kind claims. `body` is the test
 * as written; the sentences are gaps for the agent, as `shapeProblems` words
 * them.
 */
export function kindShapeProblems(item: ItemLike, body: string): string[] {
  const out: string[] = [];
  if (item.type === "responsive") {
    const wanted = viewportsNamed(item.conditions.join(" ; "));
    const sets = /\.setViewportSize\s*\(/.test(body) || /\bviewport\s*:\s*\{/.test(body);
    // A test may set each width in turn from a list: `for (const width of [390, 768])` with
    // `setViewportSize({ width, … })`. Then the width is not written in the call, and it counts
    // when the number stands in the test's code — not in a title, a message or a comment.
    const fromAName =
      /\.setViewportSize\s*\(\s*\{[^}]*\bwidth\s*(?:,|\}|:\s*[A-Za-z_$])/.test(body) ||
      /\.setViewportSize\s*\(\s*[A-Za-z_$]/.test(body);
    const code = body
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/(^|[^:])\/\/.*$/gm, "$1")
      .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
    const missing = wanted.filter(
      (v) =>
        !new RegExp(`\\bwidth\\s*:\\s*${v.width}\\b`).test(body) &&
        !(fromAName && new RegExp(`(?<![\\w.])${v.width}(?![\\w.])`).test(code)),
    );
    if (!sets || missing.length > 0)
      out.push(
        `the design checks this at ${wanted.map(size).join(", ")}, and the test ` +
          (sets
            ? `never sets a viewport ${missing.map((v) => v.width).join(", ")} wide`
            : "never sets the viewport, so it runs at the project's default size only") +
          ` — set it in the test, before the page is opened: await page.setViewportSize({ width: ` +
          `${(missing[0] ?? wanted[0])?.width ?? 390}, height: ${(missing[0] ?? wanted[0])?.height ?? 844} }). ` +
          "One test per width, or one test that sets each width and asserts after each",
      );
  }
  if (item.type === "cross-browser") {
    if (/\bbrowserName\b/.test(body) || /\btest\.skip\s*\(/.test(body))
      out.push(
        "a cross-browser test runs the same steps and the same assertions in every browser, and this " +
          "one reads browserName or skips itself — remove the branch or the skip. If the page really " +
          "differs in one browser that is the finding: let the test fail there",
      );
  }
  if (item.type === "visual") {
    const names = baselinesNamed(item.conditions.join(" ; "));
    if (!/\.toHaveScreenshot\s*\(/.test(body))
      out.push(
        "a visual test compares the page with its approved image, and this one has no such " +
          `comparison — add await expect(page).toHaveScreenshot("${names[0] ?? "name.png"}") (or the ` +
          "same on a locator, for a region)",
      );
    else {
      const missing = names.filter((n) => !body.includes(`"${n}"`) && !body.includes(`'${n}'`));
      if (missing.length > 0)
        out.push(
          `the design names the approved image ${missing.join(", ")}, and the test does not compare ` +
            `against it — pass that name: toHaveScreenshot("${missing[0]}")`,
        );
    }
    const stated = textOf(item);
    for (const key of TOLERANCES) {
      // The tolerance as an option: `key: <anything>`, or the shorthand `{ key }`.
      const uses = [
        ...body.matchAll(new RegExp(`\\b${key}\\s*:\\s*([^\\s,})]+)`, "g")),
        ...body.matchAll(new RegExp(`[{,]\\s*${key}\\s*(?=[,}])`, "g")),
      ];
      for (const m of uses) {
        const value = m[1] ?? "";
        if (!/^(\d+\.?\d*|\.\d+)$/.test(value)) {
          // A name, a shorthand property, an expression: what it allows cannot
          // be read here, so it cannot be held against the design either.
          out.push(
            `the comparison takes ${key} from something other than a number written in the call ` +
              `(${m[0].trim()}) — write the number itself, as the design's conditions state it, or ` +
              "remove the tolerance",
          );
          continue;
        }
        // Stated means the name and the number together ("maxDiffPixelRatio
        // 0.01"): a digit that happens to be in a file name states nothing.
        const said = [
          ...stated.matchAll(new RegExp(`\\b${key}\\b\\s*[:=]?\\s*(\\d+\\.?\\d*|\\.\\d+)`, "g")),
        ].some((s) => Number(s[1]) === Number(value));
        if (!said)
          out.push(
            `the comparison allows a difference (${key}: ${value}) that the approved design does not ` +
              "state — remove it, so the page must match the approved image. A tolerance is part of " +
              "what a reviewer approves: it belongs in the design item's conditions first",
          );
      }
    }
    if (/\bupdateSnapshots\b/.test(body))
      out.push(
        "the test sets updateSnapshots — remove it. An approved image is written only when a person " +
          "approves it (pw.approve_snapshots), never by the test that is compared against it",
      );
  }
  return out;
}

const size = (v: Viewport): string =>
  v.height !== undefined ? `${v.width}x${v.height}` : `${v.width}px`;

/**
 * The browsers a Playwright config runs its tests in, read from its text.
 *
 * A survey, not an interpreter (as framework/survey.ts): it looks for the
 * project forms Playwright's own template writes — a device
 * (`devices["Desktop Firefox"]`), a `browserName`, or a project named for the
 * browser. A config with no `projects` runs Chromium, Playwright's default.
 * `undefined` when there is no config to read.
 */
export function configBrowsers(configText: string | undefined): Browser[] | undefined {
  if (configText === undefined) return undefined;
  // Comments describe projects that are switched off; they are not projects.
  const code = configText.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  if (!/\bprojects\s*:/.test(code)) return ["chromium"];
  const found = new Set<Browser>();
  const device: Array<[RegExp, Browser]> = [
    [
      /devices\s*\[\s*["'`][^"'`]*(Chrome|Chromium|Edge|Pixel|Galaxy|Nexus)[^"'`]*["'`]\s*\]/i,
      "chromium",
    ],
    [/devices\s*\[\s*["'`][^"'`]*Firefox[^"'`]*["'`]\s*\]/i, "firefox"],
    [/devices\s*\[\s*["'`][^"'`]*(Safari|iPhone|iPad)[^"'`]*["'`]\s*\]/i, "webkit"],
  ];
  for (const [re, b] of device) if (re.test(code)) found.add(b);
  for (const b of BROWSERS) {
    if (new RegExp(`browserName\\s*:\\s*["'\`]${b}["'\`]`).test(code)) found.add(b);
    if (new RegExp(`\\bname\\s*:\\s*["'\`]${b}["'\`]`, "i").test(code)) found.add(b);
  }
  // `projects` with nothing recognisable in it still runs something: Chromium
  // unless the project says otherwise.
  if (found.size === 0) found.add("chromium");
  return BROWSERS.filter((b) => found.has(b));
}

/**
 * Design-time: a cross-browser item may only name browsers the project's
 * config runs. Otherwise the reviewer approves "passes in Firefox" for a
 * suite that never starts Firefox, and the run cannot close the gap.
 */
export function crossBrowserConfigProblems(
  items: ReadonlyArray<ItemLike & { id: string }>,
  configText: string | undefined,
): string[] {
  const runs = configBrowsers(configText);
  if (!runs) return [];
  const out: string[] = [];
  for (const it of items) {
    if (it.type !== "cross-browser") continue;
    const missing = browsersNamed(it.conditions.join(" ; ")).filter((b) => !runs.includes(b));
    if (missing.length > 0)
      out.push(
        `${it.id}: names ${missing.join(" and ")}, but this project's Playwright config runs its tests ` +
          `in ${runs.join(", ")} only. A test runs once per project in playwright.config.ts; adding a ` +
          "browser there is a change to the project that its owner makes. Name only the browsers the " +
          `project runs, or — if that leaves fewer than two — leave the kind out with ` +
          `{"what": "cross-browser", "reason": "the project runs ${runs.join(", ")} only"} under "excluded"`,
      );
  }
  return out;
}

/** The browser a Playwright project name stands for, when the name says. */
export function browserOfProject(name: string): Browser | undefined {
  return browsersNamed(name)[0];
}

/**
 * Run-time: the browsers a cross-browser item names that its test did not run
 * in. `ranIn` is the project names the last full run recorded for the test
 * (absent when the suite has one project, which is one browser).
 */
export function browsersNotRun(item: ItemLike, ranIn: readonly string[] | undefined): Browser[] {
  if (item.type !== "cross-browser") return [];
  const wanted = browsersNamed(item.conditions.join(" ; "));
  const ran = new Set((ranIn ?? []).map(browserOfProject).filter(Boolean));
  if (!ranIn || ranIn.length === 0) ran.add("chromium");
  return wanted.filter((b) => !ran.has(b));
}
