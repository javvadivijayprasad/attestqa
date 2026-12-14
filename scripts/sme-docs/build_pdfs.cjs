// Writes the two PDF files of TestRunApplication/toolshop/docs/reference/.
const path = require("node:path");
const root = path.resolve(__dirname, "..", "..");
const { chromium } = require(path.join(root, "node_modules", "playwright"));
const out = path.join(root, "TestRunApplication", "toolshop", "docs", "reference");

const SOURCE =
  "Written for attestqa's own tests. The limits are those of the application's published API " +
  "document as read on 14 Dec 2026. This is not a document of the Toolshop project.";
const css =
  "body{font:12pt/1.45 Georgia,serif;margin:0}h1{font-size:20pt}h2{font-size:15pt;break-before:page}" +
  "h2.first{break-before:auto}table{border-collapse:collapse;width:100%}th,td{border:1px solid #777;padding:4pt 6pt;text-align:left}" +
  "img{width:100%;display:block;break-before:page}";
const rows = (list) => list.map((r) => "<tr>" + r.map((c) => `<td>${c}</td>`).join("") + "</tr>").join("");

const LIMITS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Toolshop field limits</title><style>${css}</style></head><body>
<h1>Toolshop field limits</h1>
<p>${SOURCE}</p>
<h2 class="first">1 Customer fields</h2>
<p>These limits hold when a customer registers.</p>
<table><tr><th>Field</th><th>Longest value</th><th>Note</th></tr>${rows([
  ["First name", "40 characters", "Required"],
  ["Last name", "20 characters", "Required"],
  ["Street", "70 characters", ""],
  ["House number", "10 characters", ""],
  ["City", "40 characters", ""],
  ["State", "40 characters", ""],
  ["Country", "40 characters", ""],
  ["Postal code", "10 characters", ""],
  ["Phone", "24 characters", ""],
  ["Email address", "256 characters", "Required"],
])}</table>
<p>A password has no longest value in the API document. Its shortest value is 8 characters.</p>
<h2>2 Contact form fields</h2>
<table><tr><th>Field</th><th>Longest value</th><th>Note</th></tr>${rows([
  ["Name", "120 characters", ""],
  ["Email address", "256 characters", "Required when the sender is not signed in"],
  ["Subject", "120 characters", "Required"],
  ["Message", "250 characters", "Required"],
])}</table>
<h2>3 Listing products</h2>
<p>The list of products is returned one page at a time. A price range is asked for as the word
price, the lowest price and the highest price, with commas between them: for 10 to 30 it is
price,10,30. The list can be sorted by name or by price, each upwards or downwards.</p>
</body></html>`;

const sheet = (n, lines) => `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;width:1240px;height:1754px;background:#fbfaf6;font:30px/1.6 "Courier New",monospace;color:#222}
div{padding:150px 130px;transform:rotate(-0.6deg)}</style></head><body><div>
<p><b>Review of December 2026 &mdash; signed sheet ${n} of 2</b></p>${lines.map((l) => `<p>${l}</p>`).join("")}</div></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  await page.setContent(LIMITS);
  await page.pdf({ path: path.join(out, "field-limits.pdf"), format: "A4", margin: { top: "22mm", bottom: "22mm", left: "20mm", right: "20mm" }, tagged: true, outline: true });

  // Two sheets as pictures: their words are in the picture only, as in a scan.
  const shots = [];
  await page.setViewportSize({ width: 1240, height: 1754 });
  for (const [n, lines] of [
    [1, ["Review code: RV-2026-12-0417", "The catalogue, the cart and the contact form were walked through.", "Signed: reviewer A"]],
    [2, ["Second reader: reviewer B", "Sheets scanned on 12 December 2026.", "Signed: reviewer B"]],
  ]) {
    await page.setContent(sheet(n, lines));
    shots.push((await page.screenshot({ type: "png" })).toString("base64"));
  }
  await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acceptance of the December 2026 review</title><style>${css}</style></head><body>
<h1>Acceptance of the December 2026 review</h1>
<p>Written for attestqa's own tests. This is not a document of the Toolshop project.</p>
<p>The review of December 2026 was accepted. The two pages that follow are the signed sheets, scanned.
Their words are in the pictures only.</p>
${shots.map((s) => `<img alt="" src="data:image/png;base64,${s}">`).join("")}
</body></html>`);
  await page.pdf({ path: path.join(out, "signed-acceptance.pdf"), format: "A4", margin: { top: "15mm", bottom: "15mm", left: "15mm", right: "15mm" } });
  await browser.close();
  console.log("wrote", out);
})();
