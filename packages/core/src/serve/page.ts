/**
 * The one page `aqa serve` sends: its markup, its styles and its script, in
 * this file, because the package ships only `dist` and the page must load
 * nothing from anywhere.
 *
 * The script builds every element with `textContent`. Ledger text comes from a
 * tracker, a model and a project's documents, and none of it is ever parsed
 * as markup.
 */

import { CLIENT_SCRIPT } from "./client.js";

const STYLE = `
:root{color-scheme:light;--surface:#fcfcfb;--raised:#ffffff;--line:#e4e3df;--text:#0b0b0b;
--text-2:#52514e;--text-3:#7a7974;--accent:#2a78d6;--accent-text:#ffffff;--good:#0a7d0a;
--warning:#9a6200;--critical:#c22f2f;--code:#f3f2ee;--add:#e3f5e3;--del:#fbe4e4}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#1a1a19;--raised:#232322;
--line:#383835;--text:#f0efec;--text-2:#c3c2b7;--text-3:#9a998f;--accent:#5a9ff0;--accent-text:#0b0b0b;
--good:#4cc24c;--warning:#e0a63a;--critical:#f07878;--code:#2b2b29;--add:#1f3a1f;--del:#472424}}
*{box-sizing:border-box}
body{margin:0;background:var(--surface);color:var(--text);
font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{border-bottom:1px solid var(--line);background:var(--raised);position:sticky;top:0;z-index:2}
.bar{max-width:1120px;margin:0 auto;padding:10px 16px 0;display:flex;flex-wrap:wrap;gap:4px 16px;align-items:baseline}
.brand{font-weight:650;font-size:17px}
.where{color:var(--text-3);font-size:13px;overflow-wrap:anywhere}
nav{max-width:1120px;margin:0 auto;padding:6px 8px 0;display:flex;flex-wrap:wrap;gap:2px}
nav a{padding:8px 10px;color:var(--text-2);text-decoration:none;border-bottom:2px solid transparent}
nav a:hover{color:var(--text)}
nav a.minor{font-size:13px;color:var(--text-3)}nav a:not(.minor)+a.minor{margin-left:auto}
nav a[aria-current=page]{color:var(--text);border-bottom-color:var(--accent);font-weight:600}
.count{display:inline-block;min-width:20px;padding:0 6px;margin-left:6px;border-radius:10px;
background:var(--warning);color:#fff;font-size:12px;font-weight:600;text-align:center}
main{max-width:1120px;margin:0 auto;padding:20px 16px 64px}
h1{font-size:22px;line-height:1.25;margin:0 0 4px}
h2{font-size:17px;margin:28px 0 6px}
h3{font-size:15px;margin:16px 0 4px}
p{margin:6px 0}.sub{color:var(--text-2)}.muted{color:var(--text-3)}
a{color:var(--accent)}
.card{background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:14px 16px;margin:12px 0}
.card h2{margin-top:2px}
fieldset.card{min-width:0}
legend{font-weight:600;padding:0 6px}
.card.wait{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 15%,transparent)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:12px 0}
.tile{background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
.tile b{display:block;font-size:22px;line-height:1.2;font-variant-numeric:tabular-nums}
.tile span{color:var(--text-2);font-size:13px}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--text-2);font-weight:600;font-size:13px}
.scroll{overflow-x:auto}
pre,code,.mono{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:13px}
pre{background:var(--code);border-radius:6px;padding:10px 12px;margin:8px 0;overflow:auto;white-space:pre-wrap;
overflow-wrap:anywhere;max-height:420px}
.status{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;
border:1px solid var(--line);color:var(--text-2)}
.status.done,.status.passed,.status.covered{color:var(--good);border-color:var(--good)}
.status.running,.status.waiting{color:var(--warning);border-color:var(--warning)}
.status.error,.status.blocked,.status.refused,.status.budget,.status.failed,.status.missing{
color:var(--critical);border-color:var(--critical)}
label{display:block;margin:10px 0 4px;font-weight:600;font-size:14px}
label.tick{display:flex;gap:8px;align-items:baseline;font-weight:400;margin:4px 0}
label.tick.off{color:var(--text-3)}
input[type=text],input[type=password],input[type=number],select,textarea{width:100%;max-width:520px;padding:7px 9px;
border:1px solid var(--line);border-radius:6px;background:var(--raised);color:var(--text);font:inherit}
textarea{min-height:64px}
input[aria-invalid=true]{border-color:var(--critical);outline:2px solid var(--critical);outline-offset:1px}
p.bad{color:var(--critical);margin:4px 0 0}
button{font:inherit;padding:7px 14px;border-radius:6px;border:1px solid var(--line);
background:var(--raised);color:var(--text);cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text);font-weight:600}
button.deny{border-color:var(--critical);color:var(--critical)}
button:disabled{opacity:.5;cursor:default}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
.events{list-style:none;margin:0;padding:0}
.events li{border-bottom:1px solid var(--line)}
.events button{display:block;width:100%;text-align:left;border:0;border-radius:0;background:none;padding:6px 4px}
.events button:hover{background:var(--code)}
.events .n{color:var(--text-3);display:inline-block;min-width:44px;font-variant-numeric:tabular-nums}
.diff{margin:8px 0;border:1px solid var(--line);border-radius:6px;overflow:auto}
.diff div{padding:1px 10px;white-space:pre-wrap}
.diff .add{background:var(--add)}.diff .del{background:var(--del)}
.msg{padding:8px 12px;border-radius:6px;margin:10px 0;border:1px solid var(--line)}
.msg.bad{border-color:var(--critical);color:var(--critical)}
.msg.ok{border-color:var(--good);color:var(--good)}
.ask{color:var(--accent);font-weight:600;font-size:13px;margin:0;text-transform:uppercase;letter-spacing:.04em}
.card.wait h3{font-size:18px;margin:2px 0 4px}
h4{font-size:14px;margin:14px 0 4px}
.case{border:1px solid var(--line);border-radius:6px;padding:8px 12px;margin:8px 0;background:var(--surface)}
.case p{margin:3px 0}.case ol{margin:2px 0 4px;padding-left:22px}
.label{color:var(--text-2);font-size:13px;font-weight:600}
.scenario{margin-top:6px}.step{padding-left:14px}.step b{color:var(--accent)}
pre.prose{font-family:inherit;font-size:14px}
details{margin:8px 0}summary{cursor:pointer;color:var(--text-2)}
.steps{list-style:none;display:flex;flex-wrap:wrap;gap:0;padding:0;margin:14px 0 8px}
.steps li{flex:1;min-width:108px;padding:8px 10px;border-bottom:3px solid var(--line);color:var(--text-3);font-size:13px}
.steps li.done{color:var(--text);border-color:var(--good)}
.steps li.done::before{content:"\\2713  ";color:var(--good)}
.steps li.now{color:var(--text);border-color:var(--accent);font-weight:600}
.steps li.failed{color:var(--critical);border-color:var(--critical);font-weight:600}
.steps li.attention{color:var(--text);border-color:var(--warning);font-weight:600}
.nowline{font-weight:600;margin:4px 0 12px}
.checks{margin:2px 0 4px;padding-left:20px}.checks li{overflow-wrap:anywhere;margin:2px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0 16px}
.good{color:var(--good);font-weight:400}.bad{color:var(--critical)}
.brand{color:inherit;text-decoration:none}
a.button{display:inline-block;padding:7px 14px;border-radius:6px;border:1px solid var(--line);text-decoration:none;color:var(--text)}
a.button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-text);font-weight:600}
.row.head{justify-content:space-between;margin:0}.row.head h1{margin:0}
.card.wait .decide{margin-left:auto}
.card.scroll{padding:6px 8px}
label.tick.kind{margin:6px 0}
#plan th{width:28px;color:var(--text-3)}
details#more{margin:12px 0;padding:0 4px}
.popup{position:fixed;right:20px;bottom:20px;width:340px;max-width:calc(100vw - 40px);z-index:5;background:var(--raised);
border:1px solid var(--accent);border-radius:10px;padding:14px 16px;box-shadow:0 8px 28px rgba(0,0,0,.22)}
.popup[hidden]{display:none}.popup h3{margin:0 0 4px;font-size:16px}.popup p{margin:0 0 6px;color:var(--text-2)}
.passage summary{color:var(--text)}button.folder{font-size:13px;padding:3px 10px}
.evidence{margin:12px 0}
.warn{border-left:3px solid var(--warning);padding:4px 10px;margin:8px 0;color:var(--text)}
.why{color:var(--critical);font-size:13px;margin-top:2px;overflow-wrap:anywhere}
iframe{width:100%;height:78vh;border:1px solid var(--line);border-radius:8px;background:var(--raised)}
.tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin:14px 0 4px}
.tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--text-2);padding:8px 12px}
.tabs button[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent);font-weight:600}
#question{flex:1 1 260px;max-width:none;width:auto;min-width:0}
.two{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:860px){.two{grid-template-columns:minmax(0,1fr)}}
.answer{overflow-wrap:anywhere}.answer h2{margin:2px 0 6px}.answer ol{padding-left:24px;margin:6px 0}
.answer .sme-sentence{margin:8px 0}.verdict{margin:2px 0 8px}
.answer p.checks{font-size:13px;color:var(--text-2);border-top:1px solid var(--line);margin:12px 0 0;padding:8px 0 0}
.cite{font-size:12px;font-weight:600;padding:0 6px;margin-left:5px;border-radius:4px;border-color:var(--accent);
color:var(--accent);line-height:1.5}
.cite:hover,.cite[aria-pressed=true]{background:var(--accent);color:var(--accent-text)}
.passage.on{outline:2px solid var(--accent);outline-offset:1px}
.passage-head{display:flex;gap:8px;align-items:baseline}.passage-head .where{flex:1;margin:0;color:var(--text-2)}
.txt{font-size:14px;white-space:pre-wrap;margin-top:4px;max-height:420px;overflow:auto}
.unquoted ul{padding-left:20px}.unquoted li{margin:8px 0}
mark{background:color-mix(in srgb,var(--warning) 30%,transparent);color:inherit;border-radius:2px;padding:0 1px}
.cls{display:inline-block;padding:0 7px;border-radius:4px;font-size:12px;font-weight:600;border:1px solid var(--line);color:var(--text-2)}
button.link{border:0;background:none;padding:0;text-align:left;color:var(--accent);overflow-wrap:anywhere}
#sme-asked{min-width:600px}#sme-asked tbody tr{cursor:pointer}#sme-asked tbody tr:hover{background:var(--code)}
@media (max-width:600px){main{padding:14px 10px 48px}th,td{padding:6px 6px}}
`;

export function renderPage(o: { token: string; nonce: string; version: string }): string {
  // The token is base64url and the version is this package's own; both are
  // placed in attributes, never in script text.
  const attr = (s: string): string => s.replace(/[^A-Za-z0-9._+\-/=]/g, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>attestqa</title>
<style nonce="${attr(o.nonce)}">${STYLE}</style>
</head>
<body data-token="${attr(o.token)}" data-version="${attr(o.version)}">
<header>
<div class="bar"><a class="brand" href="#/runs">attestqa</a><span class="where" id="where"></span></div>
<nav id="nav" aria-label="Screens"></nav>
</header>
<main id="main"><p class="muted">Loading…</p></main>
<script nonce="${attr(o.nonce)}">${CLIENT_SCRIPT}</script>
</body>
</html>
`;
}
