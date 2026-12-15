// Writes the small PDF files of packages/core/test/fixtures/sme/, one case each.
// The texts are made up ("Motorline", a car insurer that does not exist).
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..", "..");
const { chromium } = require(path.join(root, "node_modules", "playwright"));
const out = path.join(root, "packages", "core", "test", "fixtures", "sme");

const css =
  "body{font:12pt/1.45 Georgia,serif;margin:0}h1{font-size:20pt}h2{font-size:15pt}" +
  ".page{break-before:page}table{border-collapse:collapse;width:100%}" +
  "th,td{border:1px solid #777;padding:4pt 6pt;text-align:left}img{width:100%;display:block}";
const doc = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${body}</body></html>`;
const A4 = { format: "A4", margin: { top: "22mm", bottom: "22mm", left: "20mm", right: "20mm" } };
const filler = (word, n) =>
  Array.from({ length: n }, (_, i) => `${word} sentence ${i + 1} fills the page and says nothing else.`).join(" ");

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();

  // A picture that holds words: PICTUREONLYWORD is in no text layer.
  const picture = async (line) => {
    await page.setViewportSize({ width: 1000, height: 300 });
    await page.setContent(
      `<body style="margin:0;background:#fbfaf6;font:40px 'Courier New',monospace"><p style="padding:90px 60px">${line}</p></body>`,
    );
    return (await page.screenshot({ type: "png" })).toString("base64");
  };
  const sheet = async (line) => {
    await page.setViewportSize({ width: 1240, height: 1600 });
    await page.setContent(
      `<body style="margin:0;background:#fbfaf6;font:34px 'Courier New',monospace"><p style="padding:200px 120px">${line}</p></body>`,
    );
    return (await page.screenshot({ type: "png" })).toString("base64");
  };
  const img = (b64) => `<img alt="" src="data:image/png;base64,${b64}">`;
  const write = async (name, html, opts = {}) => {
    await page.setContent(html);
    await page.pdf({ path: path.join(out, name), ...A4, ...opts });
  };

  // text.pdf: three pages of text, no outline. Page 1 has a picture with other
  // words. Page 2 holds a rule. A long paragraph starts low on page 2 and ends
  // on page 3, where the last paragraph follows it.
  const pic = await picture("PICTUREONLYWORD stamped 4 March");
  await write(
    "text.pdf",
    doc(
      "Motorline claims handbook",
      `<p>FIRSTPAGEWORD. The claims handbook of Motorline says how a claim is taken, checked and paid.</p>${img(pic)}` +
        `<div class="page"><p>SECONDPAGEWORD. A claim is opened by phone or on the website.</p>` +
        `<p>Rule 7: a claim must be reported within 14 days of the accident.</p>` +
        `<p>${filler("Padding", 30)}</p>` +
        `<p>SPILLSTART. ${filler("Spilling", 36)} SPILLEND.</p>` +
        `<p>THIRDPAGEWORD. A claim that is accepted is paid within 30 days.</p></div>`,
    ),
  );

  // outline.pdf: headings that become the PDF's outline, and a table of 6 rows.
  await write(
    "outline.pdf",
    doc(
      "Motorline pricing",
      `<h1>3 Pricing</h1><p>The price of a policy is the base price and its surcharges.</p>` +
        `<h2>3.2 Surcharges</h2><p>A driver younger than 25 pays a surcharge of 15 percent.</p>` +
        `<h2>3.3 Base prices</h2><table><tr><th>Car group</th><th>Base price a year</th></tr>` +
        [["A", "310"], ["B", "365"], ["C", "420"], ["D", "495"], ["E", "580"], ["F", "690"]]
          .map(([g, p]) => `<tr><td>Group ${g}</td><td>${p} euro</td></tr>`)
          .join("") +
        `</table>`,
    ),
    { tagged: true, outline: true },
  );

  // scans.pdf: page 1 text, pages 2 and 3 pictures of text, page 4 text.
  const s2 = await sheet("SCANNEDWORDTWO signed sheet 1 of 2");
  const s3 = await sheet("SCANNEDWORDTHREE signed sheet 2 of 2");
  await write(
    "scans.pdf",
    doc(
      "Motorline acceptance",
      `<p>SCANFIRSTPAGE. The two pages that follow are the signed sheets, scanned.</p>` +
        `<div class="page">${img(s2)}</div><div class="page">${img(s3)}</div>` +
        `<div class="page"><p>SCANLASTPAGE. The sheets were scanned on 12 December 2026.</p></div>`,
    ),
  );

  // all-scans.pdf: two pages, both pictures.
  await write("all-scans.pdf", doc("Scanned", `${img(s2)}<div class="page">${img(s3)}</div>`));

  // short-pages.pdf: page 1 has 19 characters of text, page 2 has 20.
  await write(
    "short-pages.pdf",
    doc("Short", `<p>NINETEEN chars here</p><div class="page"><p>TWENTYCH chars here!</p></div>`),
  );
  await browser.close();

  // password.pdf: a PDF whose trailer names an /Encrypt dictionary. Written by
  // hand; the two password entries are not real, so no password opens it.
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
    `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -44 /O <${"a1".repeat(32)}> /U <${"b2".repeat(32)}> >>`,
  ];
  let pdf = "%PDF-1.4\n";
  const at = [];
  objs.forEach((o, i) => {
    at.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf +=
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 5 0 R /ID [<${"c3".repeat(16)}> <${"c3".repeat(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(path.join(out, "password.pdf"), pdf, "latin1");
  console.log("wrote", out);
})();
