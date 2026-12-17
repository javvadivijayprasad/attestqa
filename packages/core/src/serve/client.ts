/**
 * The script of the `aqa serve` page, as text.
 *
 * It is plain JavaScript in a string because the package's TypeScript is
 * compiled for Node, with no browser types. `test/serve-page.test.ts` parses
 * it, and `test/serve-browser.test.ts` runs it in a real browser.
 *
 * Rules it keeps: text only ever reaches the page through `textContent`; it
 * calls this server and nothing else; it holds no state a reload would lose
 * except what a person is typing.
 *
 * Written without backticks or dollar-brace, in a raw string, so it reads here
 * exactly as the browser gets it.
 */
export const CLIENT_SCRIPT = String.raw`
(function () {
  "use strict";
  var token = document.body.getAttribute("data-token") || "";
  var version = document.body.getAttribute("data-version") || "";
  var main = document.getElementById("main");
  var nav = document.getElementById("nav");
  var state = null;
  var generation = 0;
  var timers = [];
  var reasons = {};
  var drafts = {};
  var openEvents = {};
  var flash = "";
  // After a set-up save that left nothing missing: offer what comes next.
  var flashNext = false;

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var k;
    if (attrs) {
      for (k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        if (k === "text") el.textContent = String(attrs[k]);
        else if (k === "on") {
          for (var ev in attrs.on) el.addEventListener(ev, attrs.on[ev]);
        } else if (attrs[k] === true) el.setAttribute(k, "");
        else if (attrs[k] !== false && attrs[k] !== null && attrs[k] !== undefined)
          el.setAttribute(k, String(attrs[k]));
      }
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      for (var i = 0; i < child.length; i++) add(el, child[i]);
    } else if (typeof child === "string" || typeof child === "number")
      el.appendChild(document.createTextNode(String(child)));
    else el.appendChild(child);
  }
  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }
  function api(method, path, body) {
    var opt = { method: method, headers: { "x-aqa-token": token }, cache: "no-store" };
    if (body !== undefined) {
      opt.headers["content-type"] = "application/json";
      opt.body = JSON.stringify(body);
    }
    return fetch("/api/" + path, opt).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) {
          var err = new Error(j && j.message ? j.message : "the request failed (" + r.status + ")");
          // The input a refusal is about, when the server names one.
          if (j && j.field) err.field = j.field;
          throw err;
        }
        return j;
      });
    });
  }
  function later(fn, ms) {
    var g = generation;
    timers.push(
      setTimeout(function () {
        if (g === generation) fn();
      }, ms)
    );
  }
  function status(s) {
    var word = String(s || "");
    var cls = word.toLowerCase().replace(/[^a-z]/g, "");
    // The ledger's word for "a person has to look" reads like a breakdown.
    if (cls === "blocked") return h("span", { class: "status waiting", text: "needs a person" });
    return h("span", { class: "status " + cls, text: word });
  }
  function message(text, kind) {
    return h("div", { class: "msg " + (kind || ""), role: kind === "bad" ? "alert" : "status", text: text });
  }
  function fail(e) {
    main.appendChild(message(e && e.message ? e.message : String(e), "bad"));
  }
  function when(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
  }
  function short(text, n) {
    var t = String(text || "");
    return t.length > n ? t.slice(0, n) + "…" : t;
  }
  function count(n) {
    return Number(n || 0).toLocaleString("en-US");
  }
  function many(n, one) {
    return count(n) + " " + one + (Number(n) === 1 ? "" : "s");
  }
  /** Rebuilds one part of the screen only when what it shows has changed. */
  function section(key, data, build) {
    var el = null;
    for (var i = 0; i < main.children.length; i++)
      if (main.children[i].getAttribute("data-key") === key) el = main.children[i];
    if (!el) {
      el = h("section", { "data-key": key });
      main.appendChild(el);
    }
    var text = JSON.stringify(data === undefined ? null : data);
    if (el.getAttribute("data-shown") === text) return el;
    el.setAttribute("data-shown", text);
    clear(el);
    add(el, build(data));
    return el;
  }

  // ---- navigation ----

  var SCREENS = [
    ["new", "New run"],
    ["sme", "Domain SME"],
    ["approvals", "Approvals"],
    ["runs", "Runs"],
    ["coverage", "Coverage"],
    ["settings", "Settings"],
    ["setup", "Set up"],
    // For whoever maintains the project, not for running a story: set apart, at the end.
    ["evaluation", "Evaluation", "minor"],
    ["memory", "Memory", "minor"]
  ];
  function route() {
    var parts = location.hash.replace(/^#[/]?/, "").split("/");
    // A folder with no config yet has nothing else to show.
    return { name: parts[0] || (state && state.setupNeeded ? "setup" : "runs"), id: parts[1] ? decodeURIComponent(parts[1]) : "" };
  }
  function drawNav() {
    var r = route();
    clear(nav);
    for (var i = 0; i < SCREENS.length; i++) {
      var s = SCREENS[i];
      var current =
        r.name === s[0] ||
        (s[0] === "runs" && (r.name === "run" || r.name === "launch")) ||
        (s[0] === "sme" && r.name === "documents") ||
        (s[0] === "approvals" && r.name === "waiting");
      var a = h("a", { href: "#/" + s[0], class: s[2] || null, "aria-current": current ? "page" : null, text: s[1] });
      // The number of decisions waiting, on every screen.
      if (s[0] === "approvals" && state && state.pending > 0)
        a.appendChild(h("span", { class: "count", id: "waiting", text: state.pending }));
      nav.appendChild(a);
    }
    var where = document.getElementById("where");
    if (state && where) where.textContent = state.workspace + "  ·  attestqa " + version;
    document.title = (state && state.pending > 0 ? "(" + state.pending + ") " : "") + "attestqa";
    drawPopup();
  }

  // ---- A decision is waiting: the popup, and a desktop notice ----
  //
  // The popup only says so and leads to the question. The answer is given on
  // the run's own screen, where what is being approved can be read.

  var dismissed = {};
  var announced = null;
  var popup = h("div", { class: "popup", id: "popup", role: "status", hidden: true });
  document.body.appendChild(popup);
  function headOf(w) {
    return (w.story ? "Story " + w.story : "A run") + " needs your decision";
  }
  function notify(w) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      var n = new Notification("attestqa: " + headOf(w), { body: w.title, tag: w.approvalId });
      n.onclick = function () {
        window.focus();
        location.hash = "#/run/" + w.runId;
        n.close();
      };
    } catch (e) {
      /* the popup and the count still say it */
    }
  }
  function drawPopup() {
    var list = (state && state.waiting) || [];
    var i;
    // What was already waiting when the page opened is on the screen; only what arrives later is announced.
    if (state && announced === null) {
      announced = {};
      for (i = 0; i < list.length; i++) announced[list[i].approvalId] = true;
    }
    var first = null;
    for (i = 0; i < list.length; i++) {
      if (announced && !announced[list[i].approvalId]) {
        announced[list[i].approvalId] = true;
        notify(list[i]);
      }
      if (!first && !dismissed[list[i].approvalId]) first = list[i];
    }
    var r = route();
    var quiet = r.name === "run" || r.name === "approvals" || r.name === "waiting" || r.name === "setup";
    if (!first || quiet) {
      popup.hidden = true;
      popup.removeAttribute("data-shown");
      return;
    }
    var key = first.approvalId + "/" + list.length;
    if (popup.getAttribute("data-shown") === key) return;
    popup.setAttribute("data-shown", key);
    clear(popup);
    var open = h("button", { type: "button", class: "primary", id: "popup-open", text: "Open it" });
    open.addEventListener("click", function () {
      location.hash = "#/run/" + first.runId;
    });
    var notNow = h("button", { type: "button", id: "popup-later", text: "Later" });
    notNow.addEventListener("click", function () {
      for (var k = 0; k < list.length; k++) dismissed[list[k].approvalId] = true;
      popup.hidden = true;
      popup.removeAttribute("data-shown");
    });
    add(popup, [
      h("h3", { text: headOf(first) }),
      h("p", { text: first.title }),
      h("div", { class: "row" }, open, notNow, list.length > 1 ? h("span", { class: "muted", text: list.length - 1 + " more waiting" }) : null)
    ]);
    popup.hidden = false;
  }
  /** Turning the desktop notice on is the browser's question to the person, asked once. */
  function noticeControl() {
    if (!("Notification" in window)) return null;
    if (Notification.permission === "granted")
      return h("p", { class: "muted", text: "Desktop notices are on: you are told here and on the desktop when a run needs you." });
    if (Notification.permission === "denied")
      return h("p", { class: "muted", text: "Desktop notices are blocked for this page in the browser's settings. The Approvals count and the popup still tell you." });
    var b = h("button", { type: "button", id: "notices", text: "Tell me on the desktop when a run needs me" });
    b.addEventListener("click", function () {
      Notification.requestPermission().then(function () {
        show();
      });
    });
    return h("div", { class: "row" }, b);
  }
  function refreshState() {
    return api("GET", "state").then(function (s) {
      state = s;
      drawNav();
      return s;
    });
  }
  function show() {
    generation++;
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
    clear(main);
    drawNav();
    var r = route();
    var screen = {
      new: newRun,
      sme: function () { return sme(false); },
      // The Sources part, which was a screen of its own until 3.3.0.
      documents: documents,
      runs: runs,
      run: run,
      launch: launch,
      waiting: approvals,
      approvals: approvals,
      coverage: coverage,
      evaluation: evaluation,
      memory: memory,
      settings: settings,
      setup: setup
    }[r.name];
    if (!screen) {
      main.appendChild(message("There is no such screen.", "bad"));
      return;
    }
    try {
      var p = screen(r.id);
      if (p && p.catch) p.catch(fail);
    } catch (e) {
      fail(e);
    }
  }

  // ---- New run ----

  function tick(name, value, label, checked, disabled, note) {
    var input = h("input", { type: "checkbox", name: name, value: value, checked: checked, disabled: disabled });
    return h(
      "label",
      { class: "tick" + (disabled ? " off" : "") },
      input,
      h("span", null, label, note ? h("span", { class: "muted", text: " — " + note }) : null)
    );
  }
  function ticked(root, name) {
    var out = [];
    var boxes = root.querySelectorAll("input[name=" + name + "]");
    for (var i = 0; i < boxes.length; i++) if (boxes[i].checked && !boxes[i].disabled) out.push(boxes[i].value);
    return out;
  }
  var SERVER_NOTES = {
    docs: "search the project's own documents (needs agent.knowledge in the config and an index: aqa index)",
    memory: "let the run ask what earlier runs observed",
    synthdata: "example values from the project's schema (needs SYNTHDATA_CLI in .env)",
    tcg: "the test case generator (needs TCG_URL in .env)"
  };
  /** "AB#195", "#195" and "195" are one story; a Jira key is written in capitals. */
  function storyKey(text) {
    var s = String(text || "").trim();
    var m = /^(?:AB)?#?(\d+)$/i.exec(s);
    if (m) return m[1];
    return /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(s) ? s.toUpperCase() : "";
  }
  function newRun() {
    var docsRead = api("GET", "documents").then(null, function () {
      return null;
    });
    return Promise.all([api("GET", "settings"), refreshState(), api("GET", "usual"), docsRead]).then(function (got) {
      var cfg = got[0];
      var usual = got[2];
      var docs = got[3];
      var form = h("form", { id: "new-run" });
      main.appendChild(h("h1", { text: "New run" }));
      main.appendChild(
        h("p", {
          class: "sub",
          text: "Pick a story. It reads the story, proposes test cases, and asks you before it writes or runs anything."
        })
      );
      if (flash) main.appendChild(message(flash, "ok"));
      flash = "";
      if (cfg.problem)
        main.appendChild(
          h("div", { class: "msg bad", role: "alert" }, "The config cannot be read: " + cfg.problem + ". ", state.setupNeeded ? h("a", { href: "#/setup", text: "Set up this project" }) : null)
        );

      // -- 1. the story --
      var story = h("input", { type: "text", id: "story", placeholder: "195, AB#195 or SHOP-12", autocomplete: "off" });
      var find = h("button", { type: "button", id: "find", text: "Find the story" });
      var found = h("div", { id: "found" });
      var request = h("input", { type: "text", id: "request", autocomplete: "off" });
      var note = h("textarea", { id: "note", placeholder: "e.g. use the Backpack and the Bike Light; do not test checkout" });
      var edited = false;
      function fill() {
        if (edited) return;
        var s = story.value.trim();
        var n = note.value.trim().replace(/\s+/g, " ");
        request.value = s ? "Write and run the tests for story " + s + (n ? ". Note from the tester: " + n : "") : "";
      }
      story.addEventListener("input", fill);
      note.addEventListener("input", fill);
      request.addEventListener("input", function () {
        edited = true;
      });
      function lookUp() {
        clear(found);
        var id = storyKey(story.value);
        if (!id) {
          found.appendChild(message("Give the story's number (195) or key (SHOP-12).", "bad"));
          return;
        }
        find.disabled = true;
        found.appendChild(h("p", { class: "muted", text: "Asking the tracker…" }));
        api("GET", "story/" + encodeURIComponent(id)).then(
          function (s) {
            find.disabled = false;
            clear(found);
            aboutStory(s);
            add(found, [
              h("p", null, h("b", { text: s.id + " · " + s.title }), "  ", s.state ? h("span", { class: "status", text: s.state }) : null, "  ", h("span", { class: "muted", text: [s.type, s.tracker].filter(Boolean).join(" · ") })),
              /^QA \(attestqa\): tests for/.test(String(s.title || ""))
                ? message("This is the QA sub-task attestqa keeps for a story: it holds that story's test cases and results. Start the run on the story it sits under, not on this.", "bad")
                : /bug/i.test(String(s.type || ""))
                ? message("This is a bug, not a story. A run writes tests from what a story requires. If attestqa filed this bug, start the run on the story it was filed for.", "bad")
                : null,
              s.criteria
                ? [h("p", { class: "label", text: "Acceptance criteria" }), h("pre", { class: "prose", text: s.criteria })]
                : h("p", { class: "muted", text: "The tracker holds no acceptance criteria for this story in the field attestqa reads. A run will say so too." }),
              s.description ? h("details", null, h("summary", { text: "Description" }), h("pre", { class: "prose", text: s.description })) : null
            ]);
          },
          function (e) {
            find.disabled = false;
            clear(found);
            found.appendChild(message(e.message, "bad"));
          }
        );
      }
      // What the project's own documents say about the story that was found.
      var docsFound = h("div", { id: "docs-found" });
      function aboutStory(s) {
        clear(docsFound);
        if (!docs || !docs.index) return;
        api("POST", "documents/search", { query: s.title + " " + (s.criteria || ""), limit: 3 }).then(
          function (r) {
            clear(docsFound);
            if (r.passages.length === 0) {
              docsFound.appendChild(h("p", { class: "muted", text: "No passage in the documents shares words with this story." }));
              return;
            }
            docsFound.appendChild(h("p", { class: "label", text: "What the documents say that may bear on this story" }));
            for (var p = 0; p < r.passages.length; p++) docsFound.appendChild(passageBox(r.passages[p], true));
          },
          function () {
            clear(docsFound);
          }
        );
      }
      find.addEventListener("click", lookUp);
      // Enter in the story field looks the story up; it does not start a run.
      story.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") {
          ev.preventDefault();
          lookUp();
        }
      });
      var scope = cfg.scope && cfg.scope.work_items ? cfg.scope.work_items.join(", ") : "";
      form.appendChild(
        h(
          "div",
          { class: "card" },
          h("h2", { text: "1. Which story?" }),
          h("label", { for: "story", text: "Story" }),
          h("div", { class: "row" }, story, find),
          h("p", { class: "muted", text: scope ? "It may work on: " + scope + ". A run for any other story is refused." : "A run is refused for a story outside agent.scope.work_items." }),
          found
        )
      );

      var docsCard = h("div", { class: "card", id: "docs" }, h("h2", { text: "Requirement documents" }));
      if (docs && docs.index) {
        add(docsCard, [
          h(
            "label",
            { class: "tick" },
            h("input", { type: "checkbox", name: "server", value: "docs", id: "use-docs", checked: true }),
            h(
              "span",
              null,
              "Let this run search them",
              h("span", { class: "muted", text: " — " + many(docs.index.passages, "passage") + " from " + many(docs.index.files, "file") + ", read " + when(docs.index.built) })
            )
          ),
          docs.outOfDate ? h("p", { class: "warn" }, "The documents have changed since they were read. ", h("a", { href: "#/documents", text: "Read them again" })) : null,
          h("p", { class: "muted", text: "The run looks a rule up when the story names it without its value, and says which passage it used. A passage never overrules the story." }),
          docsFound
        ]);
      } else
        docsCard.appendChild(
          h("p", { class: "muted" }, "None are read yet. If the project keeps specifications or rules as files, ", h("a", { href: "#/documents", text: "add them" }), " and a run can look values up in them.")
        );
      form.appendChild(docsCard);

      // -- 2. the kinds of test --
      var configured = cfg.values ? cfg.values.test_types : [];
      var kinds = h("fieldset", { class: "card" }, h("legend", { text: "2. What kinds of test?" }));
      var grid = h("div", { class: "grid" });
      var known = state.kinds || [];
      var meanings = state.kindMeanings || {};
      for (var i = 0; i < known.length; i++) {
        var meaning = String(meanings[known[i]] || "").split(" — ")[0];
        grid.appendChild(
          h(
            "label",
            { class: "tick kind" },
            h("input", { type: "checkbox", name: "kind", value: known[i], checked: configured.indexOf(known[i]) >= 0 }),
            h("span", null, h("b", { text: known[i] }), meaning ? h("span", { class: "muted", text: " " + meaning }) : null)
          )
        );
      }
      kinds.appendChild(grid);
      var laterKinds = state.kindsLater || [];
      for (var j = 0; j < laterKinds.length; j++)
        kinds.appendChild(tick("later", laterKinds[j], laterKinds[j], false, true, "in a later release"));
      kinds.appendChild(
        h("p", {
          class: "muted",
          text: "Ticked as the config has them. A run with a different set is a different design: the story is designed again and approved again."
        })
      );
      form.appendChild(kinds);

      // -- 3. a note --
      form.appendChild(
        h("div", { class: "card" }, h("h2", { text: "3. Anything it should know?" }), h("label", { for: "note", text: "A note for this run (optional)" }), note)
      );

      // -- more --
      var extra = h("details", { id: "more" }, h("summary", { text: "More options" }));
      var servers = state.extraServers || [];
      extra.appendChild(h("p", { class: "label", text: "Also give the run" }));
      // The documents have their own card above.
      for (var k = 0; k < servers.length; k++)
        if (servers[k] !== "docs") extra.appendChild(tick("server", servers[k], servers[k], false, false, SERVER_NOTES[servers[k]] || ""));
      add(extra, [
        h("label", { for: "request", text: "The request, as the run is given it" }),
        request,
        h("p", { class: "muted", text: "Written for you from the story and the note. Change it only if you know why." })
      ]);
      form.appendChild(extra);

      // -- what will happen --
      var v = cfg.values || {};
      var asksRecord = cfg.writeRecord === "ask" || !cfg.writeRecord;
      var plan = h("table", { id: "plan" });
      function step(n, what, asks, why) {
        plan.appendChild(
          h("tr", null, h("th", { text: n }), h("td", { text: what }), h("td", null, asks ? h("span", { class: "status waiting", text: "asks you" }) : h("span", { class: "muted", text: why || "no question" })))
        );
      }
      step(1, "It reads the story and the pages it touches.", false);
      step(2, v.design_scenarios ? "It shows you the test cases it proposes, as Given / When / Then." : "It shows you the test cases it proposes.", asksRecord, "no question (the config's policy)");
      step(3, "It writes the tests and runs them.", !!v.approve_execution, "no question before the run (Settings)");
      step(
        4,
        "If it wants to change how a test finds something on the page.",
        v.approve_repairs === "always",
        v.approve_repairs === "on-disagreement" ? "asks only when the page disagrees (Settings)" : "no question (Settings)"
      );
      step(5, "If a test fails and it reads that as a defect, it proposes a bug.", asksRecord, "no question (the config's policy)");
      step(6, "It records the test cases and the results on the story.", asksRecord, "no question (the config's policy)");
      var card = h("div", { class: "card" }, h("h2", { text: "What will happen" }), h("div", { class: "scroll" }, plan));
      if (cfg.values) {
        var budget = count(v.steps) + " steps and " + count(v.tokens) + " tokens";
        if (v.reserve_steps || v.reserve_tokens)
          budget += ", of which " + count(v.reserve_steps) + " steps and " + count(v.reserve_tokens) + " tokens are kept for repairs";
        card.appendChild(h("p", { class: "sub", id: "budget" }, "It stops at the budget: " + budget + ". ", h("a", { href: "#/settings", text: "Change" })));
      }
      if (usual.runs > 0)
        card.appendChild(
          h("p", {
            class: "muted",
            id: "usual",
            text: "A finished run here usually took about " + count(usual.tokens) + " tokens and " + usual.minutes + " minute(s) (the middle one of the last " + usual.runs + ")."
          })
        );
      var wait = h(
        "select",
        { id: "wait" },
        h("option", { value: 86400, text: "keep waiting (up to a day)" }),
        h("option", { value: 7200, text: "stop the run after 2 hours" }),
        h("option", { value: 1800, text: "stop the run after 30 minutes" })
      );
      add(card, [h("label", { for: "wait", text: "If I do not answer a question" }), wait, noticeControl()]);
      var start = h("button", { type: "submit", class: "primary", text: "Start the run" });
      card.appendChild(h("div", { class: "row" }, start, h("span", { class: "muted", text: "Nothing is written to the tracker without a question, unless the table above says otherwise." })));
      var out = h("div");
      card.appendChild(out);
      form.appendChild(card);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        clear(out);
        var body = { request: request.value.trim(), approvalTimeoutSeconds: Number(wait.value) };
        var chosen = ticked(form, "kind");
        if (JSON.stringify(chosen.slice().sort()) !== JSON.stringify(configured.slice().sort())) body.kinds = chosen;
        var also = ticked(form, "server");
        if (also.length > 0) body.extraServers = also;
        start.disabled = true;
        api("POST", "launches", body).then(
          function (l) {
            location.hash = "#/launch/" + l.launchId;
          },
          function (e) {
            start.disabled = false;
            out.appendChild(message(e.message, "bad"));
          }
        );
      });
      main.appendChild(form);
    });
  }

  // ---- Domain SME: ask the documents, and the sources they come from ----

  function cls(name) {
    return h("span", { class: "cls " + name, text: name });
  }
  var RESULTS = {
    answered: ["Answered", "done"],
    not_covered: ["Not covered by the documents", "missing"],
    disagree: ["The documents disagree", "waiting"],
    error: ["Error", "error"]
  };
  function resultMark(result, text) {
    var r = RESULTS[result] || [result, ""];
    return h("span", { class: "status " + r[1], text: text || r[0] });
  }
  function dollars(n) {
    return "$" + Number(n).toFixed(4);
  }
  /** Where a passage is from: file, heading path, lines or page, the day it changed. */
  function whereOf(p) {
    return h("p", { class: "where" }, h("b", { text: p.file }), (p.heading ? " › " + p.heading : "") + (p.place ? " · " + p.place : "") + " · changed " + p.modified);
  }
  function textOfPassage(p) {
    var out = h("div", { class: "txt" });
    for (var i = 0; i < p.parts.length; i++) add(out, p.parts[i].mark ? h("mark", { text: p.parts[i].text }) : p.parts[i].text);
    return out;
  }
  function smePassage(p, n) {
    return h("div", { class: "case passage", "data-n": n || null }, h("div", { class: "passage-head" }, n ? h("b", { class: "n", text: n }) : null, whereOf(p), cls(p.class)), textOfPassage(p));
  }

  /** Scrolls to el, clear of the header, which is taller on a narrow screen. */
  function bring(el, block) {
    el.style.scrollMarginTop = document.querySelector("header").offsetHeight + 12 + "px";
    el.scrollIntoView({ block: block, behavior: "smooth" });
  }

  /** One answer: its sentences on one side, the passages they rest on beside them. */
  function answerCard(a) {
    var card = h("div", { class: "card answer" });
    var said = h("div");
    var rests = h("div");
    var i;
    function citeButton(n) {
      var b = h("button", { type: "button", class: "cite", "aria-pressed": "false", title: "Show the passage", "aria-label": "Passage " + n, text: n });
      b.addEventListener("click", function () {
        var on = card.querySelectorAll(".passage.on");
        for (var j = 0; j < on.length; j++) on[j].classList.remove("on");
        var all = card.querySelectorAll(".cite");
        for (j = 0; j < all.length; j++) all[j].setAttribute("aria-pressed", all[j].textContent === String(n) ? "true" : "false");
        var p = card.querySelector('.passage[data-n="' + n + '"]');
        if (!p) return;
        p.classList.add("on");
        var fits = p.getBoundingClientRect().height < window.innerHeight - 140;
        bring(p, fits ? "nearest" : "start");
      });
      return b;
    }
    function cites(s) {
      return s.cites.map(citeButton);
    }

    add(card, [
      h("p", { class: "label", text: "Question " + a.n + " · " + when(a.at) }),
      h("h2", { text: a.question }),
      h("p", { class: "verdict", "data-result": a.result }, resultMark(a.result))
    ]);
    if (a.result === "not_covered")
      add(said, [
        h("p", { text: a.nearest.length > 0 ? "No passage that was read states this. The nearest passages are shown, and none of them answers it." : "No passage that was read states this." }),
        h("p", { class: "muted", text: "Add the document that says it and read the sources again, or ask the person who owns the requirement." })
      ]);

    // Steps next to each other are one numbered list; after a sentence between them it goes on counting.
    var list = null;
    var step = 0;
    for (i = 0; i < a.sentences.length; i++) {
      var s = a.sentences[i];
      if (s.step) {
        if (!list) {
          list = h("ol", { class: "sme-steps", start: step + 1 });
          said.appendChild(list);
        }
        step++;
        list.appendChild(h("li", { class: "sme-sentence" }, s.text, cites(s)));
      } else {
        list = null;
        said.appendChild(h("p", { class: "sme-sentence" }, s.text, cites(s)));
      }
    }
    if (a.result === "disagree")
      said.appendChild(h("p", { class: "warn", text: "The tool does not choose between them. In a run the story's value is used." }));
    if (a.outOfDate)
      said.appendChild(h("p", { class: "warn" }, a.outOfDate + " ", h("a", { href: "#/documents", text: "Read them again" })));
    if (a.dropped.length > 0) {
      var dropped = h("details", { class: "dropped" }, h("summary", { text: many(a.dropped.length, "sentence") + (a.dropped.length === 1 ? " was" : " were") + " dropped by the check" }));
      for (i = 0; i < a.dropped.length; i++)
        add(dropped, [h("p", null, h("s", { text: a.dropped[i].text })), h("p", { class: "muted", text: "Not part of the answer: " + a.dropped[i].why + "." })]);
      said.appendChild(dropped);
    }
    said.appendChild(
      h("p", {
        class: "checks",
        text:
          a.model === null
            ? "No model was called, so it cost nothing."
            : count(a.sentences.length) + " verified, " + count(a.dropped.length) + " dropped · " + many(a.sent, "passage") + " sent to " + a.model + " · " + count(a.tokens.in) + " tokens in, " + count(a.tokens.out) + " out" + (a.costUsd === undefined ? "" : " · " + dollars(a.costUsd))
      })
    );

    if (a.cited.length > 0) rests.appendChild(h("p", { class: "label", text: "The passages the answer rests on" }));
    for (i = 0; i < a.cited.length; i++) rests.appendChild(smePassage(a.cited[i], i + 1));
    if (a.nearest.length > 0) rests.appendChild(h("p", { class: "label", text: "The nearest passages" }));
    for (i = 0; i < a.nearest.length; i++) rests.appendChild(smePassage(a.nearest[i]));
    if (a.unquoted.length > 0) {
      var more = a.cited.length > 0 ? " more passage" : " passage";
      var ul = h("ul");
      for (i = 0; i < a.unquoted.length; i++) ul.appendChild(h("li", null, whereOf(a.unquoted[i]), textOfPassage(a.unquoted[i])));
      rests.appendChild(
        h("details", { class: "unquoted" }, h("summary", { text: count(a.unquoted.length) + more + (a.unquoted.length === 1 ? " was" : "s were") + " sent and not quoted" }), ul)
      );
    }
    card.appendChild(rests.firstChild ? h("div", { class: "two" }, said, rests) : said);
    return card;
  }

  function sme(sourcesFirst) {
    var g = generation;
    main.appendChild(h("h1", { text: "Domain SME" }));
    main.appendChild(
      h("p", {
        class: "sub",
        text: "What this project's documents say about the application under test. It answers only from passages it can quote, and says so when the documents do not cover something."
      })
    );
    var askTab = h("button", { type: "button", role: "tab", id: "tab-ask", "aria-controls": "sme-ask", text: "Ask" });
    var sourcesTab = h("button", { type: "button", role: "tab", id: "tab-sources", "aria-controls": "sme-sources", text: "Sources" });
    var tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Domain SME" }, askTab, sourcesTab);
    var askPanel = h("section", { id: "sme-ask", role: "tabpanel", "aria-labelledby": "tab-ask", hidden: true });
    var sourcesPanel = h("section", { id: "sme-sources", role: "tabpanel", "aria-labelledby": "tab-sources", hidden: true });
    add(main, [tabs, askPanel, sourcesPanel]);

    function choose(sources) {
      askTab.setAttribute("aria-selected", sources ? "false" : "true");
      sourcesTab.setAttribute("aria-selected", sources ? "true" : "false");
      askTab.tabIndex = sources ? -1 : 0;
      sourcesTab.tabIndex = sources ? 0 : -1;
      askPanel.hidden = sources;
      sourcesPanel.hidden = !sources;
    }
    /** A tab chosen by hand is in the address, so a reload and a link come back to it. */
    function pick(sources) {
      choose(sources);
      history.replaceState(null, "", sources ? "#/documents" : "#/sme");
    }
    askTab.addEventListener("click", function () { pick(false); });
    sourcesTab.addEventListener("click", function () { pick(true); });
    tabs.addEventListener("keydown", function (ev) {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      var sources = askTab.getAttribute("aria-selected") === "true";
      pick(sources);
      (sources ? sourcesTab : askTab).focus();
    });

    // -- Ask --
    var form = h("div");
    var problem = h("div");
    var shown = h("div");
    var asked = h("div");
    add(askPanel, [form, problem, shown, asked]);

    function trouble(text) {
      clear(problem);
      if (text) problem.appendChild(h("div", { id: "sme-problem", class: "msg bad", role: "alert", text: text }));
    }
    function showAnswer(a) {
      clear(shown);
      trouble(a.result === "error" ? "Question " + a.n + ": " + (a.error || "it could not be answered") : "");
      if (a.result !== "error") shown.appendChild(answerCard(a));
    }
    function drawForm(v) {
      clear(form);
      if (v.missing) {
        form.appendChild(
          h("div", { class: "card", id: "sme-missing" }, h("h2", { text: "Ask a question" }), h("p", null, v.missing.text + " ", v.missing.at === "setup" ? h("a", { href: "#/setup", text: "Set up" }) : h("a", { href: "#/documents", text: "Go to Sources" })))
        );
        return;
      }
      var question = h("input", { type: "text", id: "question", autocomplete: "off", "aria-label": "Your question", placeholder: "Give me the steps to create a new user" });
      var send = h("button", { type: "button", class: "primary", id: "ask", text: "Ask" });
      var working = h("p", { id: "sme-working", class: "muted", role: "status", hidden: true, text: "Working: the passages are being found and put to the model…" });
      var first = v.asked === 0
        ? h("p", { id: "sme-first", class: "muted", text: "A question is sent to this project's model, " + v.model + ", with the passages found for it. The passages are found on this computer first; when none fits, no model is called. Each question costs what that one call costs, and is kept in this project's record." })
        : null;
      function go() {
        if (send.disabled) return;
        var text = question.value.trim();
        if (text === "") return trouble("Write a question first.");
        if (text.length > 500) return trouble("The question is " + text.length + " characters long; 500 is the most.");
        trouble("");
        clear(shown);
        send.disabled = true;
        working.hidden = false;
        api("POST", "sme/ask", { question: text })
          .then(
            function (r) {
              if (g !== generation) return;
              if (first && first.parentNode) first.parentNode.removeChild(first);
              showAnswer(r.answer);
            },
            function (e) {
              if (g === generation) trouble(e.message);
            }
          )
          .then(function () {
            if (g !== generation) return null;
            send.disabled = false;
            working.hidden = true;
            return drawAsked();
          })
          .catch(function (e) {
            if (g === generation) trouble(e.message);
          });
      }
      send.addEventListener("click", go);
      question.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") go();
      });
      form.appendChild(h("div", { class: "card" }, h("h2", { text: "Ask a question" }), h("div", { class: "row" }, question, send), first, working));
    }
    function openQuestion(n) {
      return api("GET", "sme/questions/" + n).then(
        function (r) {
          if (g !== generation) return;
          showAnswer(r.answer);
          bring(shown.firstChild || problem, "start");
        },
        function (e) {
          if (g === generation) trouble(e.message);
        }
      );
    }
    function askedRow(q) {
      var open = h("button", { type: "button", class: "link", text: q.question });
      // The button is for the keyboard; a click on it reaches the row.
      var row = h(
        "tr",
        null,
        h("td", { text: when(q.at) }),
        h("td", null, open),
        h("td", null, resultMark(q.result, { answered: "answered", not_covered: "not covered", disagree: "documents disagree", error: "error" }[q.result])),
        h("td", { text: many(q.sentences, "sentence") + (q.dropped > 0 ? ", " + q.dropped + " dropped" : "") }),
        h("td", { text: q.costUsd === undefined ? "" : dollars(q.costUsd) })
      );
      row.addEventListener("click", function () { openQuestion(q.n); });
      return row;
    }
    function drawAsked() {
      return api("GET", "sme/questions").then(function (r) {
        if (g !== generation) return;
        clear(asked);
        if (r.questions.length === 0) return;
        var body = h("tbody");
        for (var i = 0; i < r.questions.length; i++) body.appendChild(askedRow(r.questions[i]));
        add(asked, [
          h("h2", { text: "Questions asked" }),
          h(
            "div",
            { class: "card scroll" },
            h("table", { id: "sme-asked" }, h("thead", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "Question" }), h("th", { text: "Result" }), h("th", { text: "Sentences" }), h("th", { text: "Cost" }))), body)
          ),
          h("p", { class: "muted", text: "A row opens the answer as it was given, with the passages as they were then. An answer is never used as a source for a later one." })
        ]);
      });
    }
    function loadForm() {
      return api("GET", "sme").then(function (v) {
        if (g === generation) drawForm(v);
        return v;
      });
    }

    var ready = loadForm().then(function (v) {
      if (g === generation) choose(sourcesFirst || !v.read);
    });
    return Promise.all([ready, drawAsked(), sourcesPart(sourcesPanel, loadForm)]);
  }
  function documents() {
    return sme(true);
  }

  // ---- Sources: the folders, what was read, and the search by words ----

  function passageBox(p, folded) {
    var head = h("span", null, h("b", { text: p.file }), p.heading ? "  " + p.heading : "", h("span", { class: "muted", text: (p.page ? "  page " + p.page : "  lines " + p.lines) + " · changed " + p.modified }));
    if (folded) return h("details", { class: "case passage" }, h("summary", null, head), h("pre", { class: "prose", text: p.text }));
    return h("div", { class: "case passage" }, h("p", null, head), h("pre", { class: "prose", text: p.text }));
  }
  /** Draws the part into panel; changed is called when the documents were read again. */
  function sourcesPart(panel, changed) {
    panel.appendChild(
      h("p", {
        class: "muted",
        text: "Specifications and rules the project keeps as files. They are read on this computer and cut into passages. Reading them calls no model and sends nothing anywhere. A run can search them when a story names a rule without its value."
      })
    );
    var box = h("div", { id: "documents" });
    panel.appendChild(box);
    var said = "";
    function draw() {
      return api("GET", "documents").then(function (d) {
        clear(box);
        if (said) box.appendChild(message(said, "ok"));
        said = "";
        if (d.locked)
          box.appendChild(
            h("div", { class: "msg bad", role: "alert" }, d.locked + " ", state && state.setupNeeded ? h("a", { href: "#/setup", id: "to-setup", text: "Set up this project" }) : null)
          );

        // -- 1. where they are --
        var paths = h("textarea", { id: "doc-paths", placeholder: "docs/requirements", disabled: !!d.locked });
        paths.value = d.paths.join("\n");
        var out = h("div");
        var offer = h("div", { class: "row" });
        function offered(folder) {
          var b = h("button", { type: "button", class: "folder", text: "+ " + folder });
          b.addEventListener("click", function () {
            var now = paths.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean);
            if (now.indexOf(folder) < 0) now.push(folder);
            paths.value = now.join("\n");
            b.disabled = true;
          });
          return b;
        }
        for (var i = 0; i < d.folders.length; i++) if (d.paths.indexOf(d.folders[i]) < 0) offer.appendChild(offered(d.folders[i]));
        var read = h("button", { type: "button", class: "primary", id: "doc-read", disabled: !!d.locked, text: d.index ? "Save and read them again" : "Save and read the documents" });
        read.addEventListener("click", function () {
          clear(out);
          read.disabled = true;
          var wanted = paths.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean);
          api("POST", "documents/paths", { paths: wanted })
            .then(function () {
              if (wanted.length === 0) {
                said = "No folder is named now. Runs are given no documents.";
                return null;
              }
              return api("POST", "documents/build", {}).then(function (b) {
                said = "Read " + many(b.files, "file") + " into " + many(b.passages, "passage") + (b.leftOut ? ", " + count(b.leftOut) + " left out (listed below)" : "") + ".";
              });
            })
            .then(function () {
              return Promise.all([draw(), changed()]);
            })
            .then(null, function (e) {
              read.disabled = false;
              out.appendChild(message(e.message, "bad"));
            });
        });
        box.appendChild(
          h(
            "div",
            { class: "card" },
            h("h2", { text: "1. Where they are" }),
            h("label", { for: "doc-paths", text: "Folders (or single files), one on a line" }),
            paths,
            offer.firstChild ? h("p", { class: "muted", text: "Folders here that hold documents:" }) : null,
            offer.firstChild ? offer : null,
            h("p", {
              class: "muted",
              text: "A folder is inside this project (" + ((state && state.workspace) || "the workspace") + ") and is written relative to it. Documents kept elsewhere are copied into a folder here first. Read: " + d.formats.join(", ") + ", and an API document (OpenAPI 3 in .yaml, .yml or .json). A PDF is read from its text; a scanned page is a picture and is not read."
            }),
            h("div", { class: "row" }, read),
            out
          )
        );

        // -- 2. what was read --
        var card = h("div", { class: "card" }, h("h2", { text: "2. What is read" }));
        if (d.index)
          card.appendChild(
            h("p", { id: "doc-index" }, h("span", { class: "status done", text: "read" }), "  " + many(d.index.passages, "passage") + " from " + many(d.index.files, "file") + ", on " + when(d.index.built) + ".")
          );
        else card.appendChild(h("p", { id: "doc-index", class: "muted", text: d.noIndex || "The documents have not been read yet." }));
        if (d.outOfDate) card.appendChild(h("p", { class: "warn", role: "note", text: d.outOfDate }));
        for (var q = 0; q < d.problems.length; q++) card.appendChild(message(d.problems[q], "bad"));
        if (d.kinds.length > 0) {
          var kinds = h("tbody");
          for (var k = 0; k < d.kinds.length; k++)
            kinds.appendChild(h("tr", null, h("td", null, h("b", { text: d.kinds[k].name }), h("br"), h("span", { class: "muted", text: d.kinds[k].about })), h("td", null, cls(d.kinds[k].class)), h("td", { text: d.kinds[k].holds })));
          add(card, [
            h("div", { class: "scroll" }, h("table", { id: "sme-kinds" }, h("thead", null, h("tr", null, h("th", { text: "Source" }), h("th", { text: "Class" }), h("th", { text: "Read" }))), kinds)),
            h("p", { class: "muted", text: "A specified source says what the application should do." })
          ]);
        }
        if (d.files.length > 0) {
          var t = h("table", { id: "doc-files" }, h("tr", null, h("th", { text: "File" }), h("th", { text: "Text" }), h("th", { text: "Last changed" })));
          for (var f = 0; f < d.files.length; f++)
            t.appendChild(h("tr", null, h("td", { text: d.files[f].file }), h("td", { text: d.files[f].characters === 0 && /[.]pdf$/i.test(d.files[f].file) ? "known once it is read" : count(d.files[f].characters) + " characters" }), h("td", { text: when(d.files[f].modified) })));
          card.appendChild(h("div", { class: "scroll" }, t));
        }
        if (d.leftOut.length > 0) {
          var left = h("ul", { class: "checks", id: "doc-left" });
          for (var l = 0; l < d.leftOut.length; l++) left.appendChild(h("li", null, h("b", { text: d.leftOut[l].file }), " — " + d.leftOut[l].why));
          add(card, [h("p", { class: "label", text: "Left out" }), left]);
        }
        box.appendChild(card);

        // -- 3. try it --
        if (d.index) {
          var words = h("input", { type: "text", id: "doc-query", placeholder: "password length", autocomplete: "off" });
          var go = h("button", { type: "button", id: "doc-search", text: "Search" });
          var hits = h("div", { id: "doc-hits" });
          var look = function () {
            clear(hits);
            api("POST", "documents/search", { query: words.value }).then(
              function (r) {
                if (r.passages.length === 0) hits.appendChild(h("p", { class: "muted", text: "No passage has these words. Try the words a document would use." }));
                for (var p = 0; p < r.passages.length; p++) hits.appendChild(passageBox(r.passages[p], false));
              },
              function (e) {
                hits.appendChild(message(e.message, "bad"));
              }
            );
          };
          go.addEventListener("click", look);
          words.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") look();
          });
          box.appendChild(
            h(
              "div",
              { class: "card" },
              h("h2", { text: "3. Try a search" }),
              h("p", { class: "muted", text: "This is the search a run makes: by the words in the passages, best match first, five at most. If the passage you expect is not found here, a run will not find it either." }),
              h("div", { class: "row" }, words, go),
              hits
            )
          );
        }
      });
    }
    return draw();
  }

  // ---- A run being started ----

  function launch(id) {
    main.appendChild(h("h1", { text: "Starting the run" }));
    function poll() {
      return api("GET", "launches").then(function (r) {
        var mine = null;
        for (var i = 0; i < r.launches.length; i++) if (r.launches[i].launchId === id) mine = r.launches[i];
        if (!mine) {
          section("gone", 1, function () {
            return message("This page did not start that run. It may be in the list of runs.", "bad");
          });
          return;
        }
        if (mine.runId) {
          location.replace("#/run/" + mine.runId);
          return;
        }
        section("launch", mine, function (l) {
          return [
            h("p", { class: "sub", text: l.request }),
            l.state === "exited"
              ? message("The run ended before it started (exit code " + l.exitCode + "). What it said is below.", "bad")
              : h("p", { class: "muted", text: "Connecting to the tracker and the tools…" }),
            h("pre", { text: l.lines.join("\n") })
          ];
        });
        if (mine.state === "running") later(poll, 1000);
      });
    }
    return poll();
  }

  // ---- Runs ----

  function runs() {
    main.appendChild(h("div", { class: "row head" }, h("h1", { text: "Runs" }), h("a", { class: "button primary", href: "#/new", text: "New run" })));
    main.appendChild(h("p", { class: "sub", text: "Every run in this project, newest first." }));
    function poll() {
      return Promise.all([api("GET", "runs"), refreshState()]).then(function (got) {
        section("runs", got[0].runs, function (list) {
          if (list.length === 0)
            return h(
              "p",
              { class: "sub" },
              "No run has been recorded in " + state.ledgerRoot + " yet. ",
              h("a", { href: "#/new", text: "Start one" }),
              "."
            );
          var body = h("tbody");
          for (var i = 0; i < list.length; i++) {
            var r = list[i];
            var where;
            if (r.status === "running" && r.waiting > 0)
              where = [h("span", { class: "status waiting", text: "needs you" }), " " + String(r.now || "").replace(/^Waiting for you: /, "")];
            else if (r.status === "running") where = [status("running"), " " + (r.step || "")];
            else if (r.status === "done") where = "Finished";
            else where = [status(r.status), r.step ? " after: " + r.step : ""];
            var result = "";
            if (r.result)
              result = [
                status(r.result.green ? "passed" : "failed"),
                " " + count(r.result.passed) + " passed, " + count(r.result.failed) + " failed" + (r.result.skipped ? ", " + count(r.result.skipped) + " skipped" : "")
              ];
            body.appendChild(
              h(
                "tr",
                null,
                h("td", null, h("a", { href: "#/run/" + r.runId, text: r.story ? "Story " + r.story : short(r.request, 60) || r.runId }), r.story ? h("div", { class: "muted", text: short(r.request, 90) }) : null),
                h("td", { text: when(r.startedAt) || r.runId }),
                h("td", null, where),
                h("td", null, result)
              )
            );
          }
          return h(
            "div",
            { class: "card scroll" },
            h(
              "table",
              null,
              h("thead", null, h("tr", null, h("th", { text: "Story" }), h("th", { text: "Started" }), h("th", { text: "Where it is" }), h("th", { text: "Result" }))),
              body
            )
          );
        });
        later(poll, 5000);
      });
    }
    return poll();
  }

  // ---- Approvals: every decision that is waiting, and the last ones given ----

  function waited(iso) {
    var ms = Date.now() - new Date(iso).getTime();
    if (isNaN(ms) || ms < 60000) return "waiting since just now";
    var min = Math.floor(ms / 60000);
    return "waiting " + (min < 60 ? min + " min" : Math.floor(min / 60) + " h " + (min % 60) + " min");
  }
  function approvals() {
    main.appendChild(h("h1", { text: "Approvals" }));
    main.appendChild(
      h("p", { class: "sub", text: "Everything that is waiting for your decision, across all runs. A run stays paused until you answer." })
    );
    add(main, noticeControl());
    function poll() {
      return Promise.all([api("GET", "approvals"), refreshState()]).then(function (got) {
        section("waiting", [got[0].waiting, Math.floor(Date.now() / 60000)], function (d) {
          var list = d[0];
          if (list.length === 0) return h("p", { class: "sub", id: "none-waiting", text: "Nothing is waiting for you." });
          var out = [];
          for (var i = 0; i < list.length; i++) {
            var w = list[i];
            out.push(
              h(
                "div",
                { class: "card wait", "data-waiting": w.approvalId },
                h(
                  "div",
                  { class: "row" },
                  h("span", { class: "status waiting", text: waited(w.requestedAt) }),
                  h("b", { text: (w.story ? "Story " + w.story + " · " : "") + w.title }),
                  h("a", { class: "button primary decide", href: "#/run/" + w.runId, text: "Decide" })
                ),
                w.hint ? h("p", { class: "sub", text: w.hint }) : null
              )
            );
          }
          return out;
        });
        section("answered", got[0].answered, function (list) {
          if (list.length === 0) return null;
          var body = h("tbody");
          for (var i = 0; i < list.length; i++) {
            var a = list[i];
            body.appendChild(
              h(
                "tr",
                null,
                h("td", { text: when(a.at || a.requestedAt) }),
                h("td", null, h("a", { href: "#/run/" + a.runId, text: a.story ? "Story " + a.story : "the run" })),
                h("td", { text: short(a.title, 160) }),
                h("td", null, status(a.decision), a.by === "timeout" ? " nobody answered in time" : "", a.reason ? " “" + short(a.reason, 200) + "”" : "")
              )
            );
          }
          return [
            h("h2", { text: "Answered lately" }),
            h(
              "div",
              { class: "card scroll" },
              h("table", null, h("thead", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "Story" }), h("th", { text: "Question" }), h("th", { text: "Answer" }))), body)
            )
          ];
        });
        later(poll, 5000);
      });
    }
    return poll();
  }

  // ---- One run, and its approvals ----

  var KEYWORDS = /^(Given|When|Then|And|But)\b\s*/;
  function stepLine(text) {
    var m = KEYWORDS.exec(text);
    if (!m) return h("div", { class: "step", text: text });
    return h("div", { class: "step" }, h("b", { text: m[1] + " " }), text.slice(m[0].length));
  }
  function caseBox(c) {
    var box = h("div", { class: "case" });
    box.appendChild(
      h("p", { class: "casehead" }, h("b", { text: c.covers }), " ", h("span", { class: "status", text: c.kind }), " ", h("span", { class: "muted", text: c.id + (c.technique ? " · " + c.technique : "") }))
    );
    var k;
    if (c.steps && c.steps.length) {
      if (c.title) box.appendChild(h("p", { class: "scenario" }, h("b", { text: "Scenario: " }), c.title));
      for (k = 0; k < c.steps.length; k++) box.appendChild(stepLine(c.steps[k]));
      return box;
    }
    if (c.conditions.length) {
      box.appendChild(h("p", { class: "label", text: "What the test does" }));
      var ol = h("ol");
      for (k = 0; k < c.conditions.length; k++) ol.appendChild(h("li", { text: c.conditions[k] }));
      box.appendChild(ol);
    }
    box.appendChild(h("p", { class: "label", text: "What must then be true" }));
    box.appendChild(h("p", { class: "expected", text: c.expected }));
    return box;
  }
  function plainBlocks(blocks) {
    var out = [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      var k;
      if (b.heading) out.push(h("h4", { text: b.heading }));
      if (b.cases) for (k = 0; k < b.cases.length; k++) out.push(caseBox(b.cases[k]));
      if (b.items && b.items.length) {
        var ul = h("ul");
        for (k = 0; k < b.items.length; k++) ul.appendChild(h("li", { text: b.items[k] }));
        out.push(ul);
      }
      if (b.text) out.push(h("pre", { class: "prose", text: b.text }));
      if (b.change)
        out.push(
          h("div", { class: "diff" }, h("div", { class: "del", text: "now:   " + b.change.before }), h("div", { class: "add", text: "after: " + b.change.after }))
        );
      if (b.warning) out.push(h("p", { class: "warn", role: "note", text: b.warning }));
    }
    return out;
  }
  function scriptTest(t) {
    var box = h("div", { class: "case" });
    var meta = [t.story ? "story " + t.story : "", t.design || ""].filter(Boolean).join(" · ");
    box.appendChild(h("p", { class: "casehead" }, h("b", { text: t.title }), " ", t.kind ? h("span", { class: "status", text: t.kind }) : null, " ", h("span", { class: "muted", text: meta })));
    var k;
    if (t.steps.length) for (k = 0; k < t.steps.length; k++) box.appendChild(stepLine(t.steps[k]));
    else box.appendChild(h("p", { class: "muted", text: "No scenario of this name in the feature file." }));
    box.appendChild(h("p", { class: "label", text: t.checks.length ? "What the script checks (" + t.checks.length + ")" : "The script checks nothing" }));
    if (t.checks.length) {
      var ul = h("ul", { class: "checks" });
      for (k = 0; k < t.checks.length; k++) ul.appendChild(h("li", { class: "mono", text: t.checks[k] }));
      box.appendChild(ul);
    }
    return box;
  }
  function scriptBlocks(v) {
    var mine = [];
    var others = [];
    for (var i = 0; i < v.tests.length; i++) (v.tests[i].mine ? mine : others).push(v.tests[i]);
    var out = [
      h("h4", { text: "The tests as they are written now" }),
      h("p", {
        class: "sub",
        text:
          "Read each scenario and the checks its script makes" +
          (v.feature ? " (" + v.feature + ", " + v.spec + ")" : " (" + v.spec + ")") +
          ". If a scenario or a check is wrong, deny and say which: the run reads your reason and changes it before asking again."
      })
    ];
    var k;
    var first = mine.length ? mine : others;
    for (k = 0; k < first.length; k++) out.push(scriptTest(first[k]));
    if (mine.length && others.length) {
      var more = h("details", null, h("summary", { text: others.length + " test(s) of other stories in the same file, which run too" }));
      for (k = 0; k < others.length; k++) more.appendChild(scriptTest(others[k]));
      out.push(more);
    }
    return out;
  }
  function progressBar(p) {
    var ol = h("ol", { class: "steps", "aria-label": "Where the run is" });
    for (var i = 0; i < p.steps.length; i++)
      ol.appendChild(h("li", { class: p.steps[i].state, "aria-current": p.steps[i].state === "now" ? "step" : null, text: p.steps[i].name }));
    var out = [ol, p.now ? h("p", { class: "nowline", role: "status", text: p.now }) : null];
    if (p.needs && p.needs.length) {
      var box = h("div", { class: "card" }, h("h3", { text: "What needs a person" }));
      for (var k = 0; k < p.needs.length; k++) box.appendChild(h("p", { text: p.needs[k] }));
      out.push(box);
    }
    if (p.next && p.next.length) {
      var todo = h("ol", { id: "next-steps" });
      var setup = false;
      for (var n = 0; n < p.next.length; n++) {
        todo.appendChild(h("li", { text: p.next[n] }));
        if (p.next[n].indexOf("Set up screen") !== -1) setup = true;
      }
      out.push(
        h(
          "div",
          { class: "card" },
          h("h3", { text: "What you can do now" }),
          todo,
          h(
            "p",
            null,
            h("a", { class: "button primary", href: "#/new", id: "run-again", text: "Start a run" }),
            setup ? " " : null,
            setup ? h("a", { class: "button", href: "#/setup", id: "open-setup", text: "Open Set up" }) : null
          )
        )
      );
    }
    return out;
  }
  function resultsTable(r) {
    var many = false;
    var i;
    for (i = 0; i < r.rows.length; i++) if (r.rows[i].browsers.length > 1) many = true;
    var head = h("tr", null, h("th", { text: "Test" }), h("th", { text: many ? "In each browser" : "Result" }));
    var table = h("table", null, h("thead", null, head));
    var body = h("tbody");
    for (i = 0; i < r.rows.length; i++) {
      var row = r.rows[i];
      var cell = h("td");
      if (many && row.browsers.length) {
        for (var k = 0; k < row.browsers.length; k++) add(cell, [h("span", { class: "muted", text: row.browsers[k].name + " " }), status(row.browsers[k].status), "  "]);
      } else cell.appendChild(status(row.status));
      var name = h("td", null, row.title);
      if (row.message) name.appendChild(h("div", { class: "why", text: row.message }));
      body.appendChild(h("tr", null, name, cell));
    }
    table.appendChild(body);
    var line = count(r.passed) + " passed, " + count(r.failed) + " failed" + (r.skipped ? ", " + count(r.skipped) + " skipped" : "");
    if (r.runs > 1) line += " — the last of " + r.runs + " runs of the suite in this run";
    if (r.checksAfter) line += "; " + count(r.checksAfter) + " run(s) of one test alone came after it and are not counted here";
    return [
      h("h2", { text: "Test results" }),
      h("p", null, status(r.green ? "passed" : "failed"), " " + line),
      r.uncompiled ? h("p", { class: "warn", id: "uncompiled", text: "After this result the test file stopped compiling, so no test has run since: " + r.uncompiled.split("\n")[0] }) : null,
      h("div", { class: "scroll" }, table)
    ];
  }

  /** The link to Playwright's own report of the run, which opens beside the page. */
  function reportLink(href, id) {
    return h("a", { class: "button", id: id, href: href, target: "_blank", rel: "noopener noreferrer", text: "Open the Playwright report" });
  }
  /**
   * The person's own scenarios for a design that is waiting (the run says in
   * the approval when it takes them). What is typed and what was added is kept
   * in drafts, so a redraw of the screen loses nothing.
   */
  function ownScenarios(a, changed) {
    var d = drafts[a.approvalId] || (drafts[a.approvalId] = { list: [], open: false, covers: "", type: "", title: "", steps: "" });
    var box = h("div", { class: "own", "data-own": a.approvalId });
    function plainList() {
      var out = [];
      for (var i = 0; i < d.list.length; i++) out.push({ covers: d.list[i].covers, type: d.list[i].type, title: d.list[i].title, steps: d.list[i].steps });
      return out;
    }
    function check(list) {
      return api("POST", "runs/" + a.runId + "/approvals/" + a.approvalId + "/added", { added: list });
    }
    function coversWord(c) {
      return c === "story" ? "Not in the story" : c;
    }
    function draw(note, kind) {
      if (changed) changed();
      clear(box);
      box.appendChild(h("h4", { text: "Your own scenarios" }));
      box.appendChild(
        h("p", {
          class: "sub",
          text: "Add a test case the proposal does not have. It is checked like the proposed ones, approved with them when you press Approve, and written as a test."
        })
      );
      var i;
      for (i = 0; i < d.list.length; i++) {
        (function (at) {
          var s = d.list[at];
          var item = h("div", { class: "case", "data-added": s.id || "" });
          item.appendChild(
            h("p", { class: "casehead" }, h("b", { text: coversWord(s.covers) }), " ", h("span", { class: "status", text: s.type }), " ", h("span", { class: "muted", text: (s.id ? s.id + " · " : "") + "added by you" }))
          );
          item.appendChild(h("p", { class: "scenario" }, h("b", { text: "Scenario: " }), s.title));
          for (var k = 0; k < s.steps.length; k++) item.appendChild(stepLine(s.steps[k]));
          item.appendChild(
            h("button", {
              type: "button",
              class: "remove-own",
              text: "Remove",
              on: {
                click: function () {
                  d.list.splice(at, 1);
                  // The numbers of the ones that stay are the run's to give: ask again.
                  check(plainList()).then(
                    function (r) {
                      d.list = r.scenarios;
                      draw();
                    },
                    function () {
                      draw();
                    }
                  );
                }
              }
            })
          );
          box.appendChild(item);
        })(i);
      }
      if (!d.open) {
        box.appendChild(
          h("button", {
            type: "button",
            class: "add-own",
            text: "+ Add your own scenario",
            on: {
              click: function () {
                d.open = true;
                draw();
              }
            }
          })
        );
        if (note) box.appendChild(message(note, kind));
        return;
      }
      var covers = h("select", { id: "own-covers-" + a.approvalId });
      for (i = 0; i < a.adding.criteria.length; i++)
        covers.appendChild(h("option", { value: a.adding.criteria[i], selected: d.covers === a.adding.criteria[i], text: a.adding.criteria[i] }));
      covers.appendChild(h("option", { value: "story", selected: d.covers === "story", text: "Not in the story" }));
      var type = h("select", { id: "own-type-" + a.approvalId });
      for (i = 0; i < a.adding.kinds.length; i++)
        type.appendChild(h("option", { value: a.adding.kinds[i], selected: d.type === a.adding.kinds[i], text: a.adding.kinds[i] }));
      var title = h("input", { type: "text", id: "own-title-" + a.approvalId, placeholder: "A locked-out user is told why" });
      title.value = d.title;
      var steps = h("textarea", {
        id: "own-steps-" + a.approvalId,
        class: "mono",
        rows: "6",
        placeholder: "Given I am on the sign-in page\nWhen I sign in as \"locked_out_user\"\nThen the page displays \"Sorry, this user has been locked out.\""
      });
      steps.value = d.steps;
      function keep() {
        d.covers = covers.value;
        d.type = type.value;
        d.title = title.value;
        d.steps = steps.value;
      }
      covers.addEventListener("change", keep);
      type.addEventListener("change", keep);
      title.addEventListener("input", keep);
      steps.addEventListener("input", keep);
      keep();
      var out = h("div");
      var addBtn = h("button", {
        type: "button",
        class: "check-own",
        text: "Check and add",
        on: {
          click: function () {
            keep();
            var lines = d.steps.split("\n");
            var own = [];
            for (var n = 0; n < lines.length; n++) if (lines[n].trim()) own.push(lines[n].trim());
            var one = { covers: d.covers, type: d.type, title: d.title.trim(), steps: own };
            clear(out);
            if (!one.title || own.length === 0) {
              out.appendChild(message("Give the scenario a title and its steps, one line each.", "bad"));
              return;
            }
            addBtn.disabled = true;
            check(plainList().concat([one])).then(
              function (r) {
                var last = r.scenarios[r.scenarios.length - 1];
                addBtn.disabled = false;
                if (!last || last.left) {
                  clear(out);
                  out.appendChild(message("Not added: " + (last ? last.left : "the scenario could not be read"), "bad"));
                  return;
                }
                d.list = r.scenarios;
                d.open = false;
                d.title = "";
                d.steps = "";
                draw("Added as " + last.id + ". It is part of the design when you press Approve.", "good");
              },
              function (e) {
                addBtn.disabled = false;
                clear(out);
                out.appendChild(message(e.message, "bad"));
              }
            );
          }
        }
      });
      var cancel = h("button", {
        type: "button",
        text: "Cancel",
        on: {
          click: function () {
            d.open = false;
            d.title = "";
            d.steps = "";
            draw();
          }
        }
      });
      add(box, [
        h("label", { for: "own-covers-" + a.approvalId, text: "What it covers" }),
        covers,
        h("label", { for: "own-type-" + a.approvalId, text: "Kind of test" }),
        type,
        h("label", { for: "own-title-" + a.approvalId, text: "Scenario title" }),
        title,
        h("label", { for: "own-steps-" + a.approvalId, text: "Steps, one a line, each beginning Given, When, Then, And or But" }),
        steps,
        h("div", { class: "row" }, addBtn, cancel),
        out
      ]);
    }
    draw();
    return {
      el: box,
      list: plainList,
      unfinished: function () {
        return d.open && (d.title.trim() !== "" || d.steps.trim() !== "");
      }
    };
  }
  function approvalCard(a, redraw, report) {
    var card = h("div", { class: "card wait", "data-approval": a.approvalId });
    var p = a.plain || { title: a.summary, hint: "", blocks: [] };
    card.appendChild(h("p", { class: "ask", text: "Your decision" }));
    card.appendChild(h("h3", { text: p.title }));
    if (p.hint) card.appendChild(h("p", { class: "sub", text: p.hint }));
    add(card, plainBlocks(p.blocks));
    var own = a.adding && a.adding.kinds && a.adding.kinds.length ? ownScenarios(a, function () { if (out) clear(out); }) : null;
    if (own) card.appendChild(own.el);
    if (a.scripts) for (var s = 0; s < a.scripts.length; s++) add(card, scriptBlocks(a.scripts[s]));
    if (a.note) card.appendChild(h("details", null, h("summary", { text: "What the run adds for you" }), h("pre", { text: a.note })));
    if (report)
      card.appendChild(
        h("p", { class: "evidence" }, reportLink(report, null), h("span", { class: "muted", text: "  The last test run: each test's steps, and for a failed test its screenshot, video and trace." }))
      );
    var exact = h("details", null, h("summary", { text: "The exact request, as it is recorded" }), h("p", { class: "muted", text: a.summary }));
    for (var i = 0; i < a.calls.length; i++) {
      var c = a.calls[i];
      add(exact, [h("p", { class: "mono", text: c.toolName }), h("pre", { text: JSON.stringify(c.args, null, 2) })]);
    }
    card.appendChild(exact);
    var reason = h("textarea", { id: "reason-" + a.approvalId, placeholder: "Say why, so the run and later runs can read it" });
    reason.value = reasons[a.approvalId] || "";
    reason.addEventListener("input", function () {
      reasons[a.approvalId] = reason.value;
    });
    var out = h("div");
    function answer(decision) {
      return function () {
        if (decision === "approved" && own && own.unfinished()) {
          clear(out);
          out.appendChild(message("You have a scenario you have not added yet: press Check and add, or Cancel it.", "bad"));
          return;
        }
        var added = decision === "approved" && own ? own.list() : [];
        approve.disabled = true;
        deny.disabled = true;
        api("POST", "runs/" + a.runId + "/approvals/" + a.approvalId, {
          decision: decision,
          reason: decision === "denied" ? reason.value : undefined,
          added: added.length ? added : undefined
        }).then(
          function () {
            delete reasons[a.approvalId];
            delete drafts[a.approvalId];
            refreshState();
            redraw();
          },
          function (e) {
            approve.disabled = false;
            deny.disabled = false;
            clear(out);
            out.appendChild(message(e.message, "bad"));
          }
        );
      };
    }
    var approve = h("button", { type: "button", class: "primary", text: "Approve", on: { click: answer("approved") } });
    var deny = h("button", { type: "button", class: "deny", text: "Deny", on: { click: answer("denied") } });
    add(card, [
      h("label", { for: "reason-" + a.approvalId, text: "Reason for a denial (optional)" }),
      reason,
      h("div", { class: "row" }, approve, deny),
      out
    ]);
    return card;
  }

  function run(id) {
    var lastCount = 0;
    var waited = false;
    function poll() {
      // A run has its id a few seconds before it has written anything: while this page's own
      // launch of it is still going, "no such run" means "not yet".
      var view = api("GET", "runs/" + encodeURIComponent(id)).then(null, function (e) {
        return { notYet: e };
      });
      return Promise.all([view, refreshState()]).then(function (got) {
        var v = got[0];
        if (v.notYet) {
          var starting = null;
          for (var s = 0; s < state.launches.length; s++) if (state.launches[s].runId === id) starting = state.launches[s];
          if (!starting || starting.state !== "running") throw v.notYet;
          waited = true;
          section("starting", 1, function () {
            return [h("h1", { text: "Starting the run" }), h("p", { class: "muted", text: "Connecting to the tracker and the tools…" })];
          });
          later(poll, 1000);
          return;
        }
        if (waited)
          section("starting", null, function () {
            return null;
          });
        section("head", [v.request, v.status, v.project || null], function () {
          var where = "";
          if (v.project && v.project.commit)
            where = "  ·  project at " + String(v.project.commit).slice(0, 7) + (v.project.dirty ? ", with uncommitted changes" : "");
          return [
            h("h1", { text: v.request || v.runId }),
            h("p", { class: "sub" }, status(v.status), "  ", h("span", { class: "mono", text: v.runId }), "  ·  " + when(v.startedAt) + where)
          ];
        });
        section("progress", v.progress, progressBar);
        var mine = null;
        for (var i = 0; i < state.launches.length; i++) if (state.launches[i].runId === id) mine = state.launches[i];
        section("mine", mine ? [mine.state, mine.exitCode] : null, function () {
          if (!mine || mine.state !== "running") return null;
          return h(
            "div",
            { class: "row" },
            h("button", {
              type: "button",
              text: "Stop this run",
              on: {
                click: function () {
                  api("POST", "launches/" + mine.launchId + "/cancel", {}).then(poll, fail);
                }
              }
            }),
            h("span", { class: "muted", text: "Started from this page." })
          );
        });
        var open = [];
        var answered = [];
        for (var j = 0; j < v.approvals.length; j++) (v.approvals[j].decision === null ? open : answered).push(v.approvals[j]);
        section("approvals", [open, v.status], function () {
          if (open.length === 0) return null;
          if (v.status !== "running")
            return h("p", { class: "muted", text: open.length + " approval(s) were never answered; the run has ended." });
          var out = [];
          for (var k = 0; k < open.length; k++) out.push(approvalCard(open[k], poll, v.report));
          return out;
        });
        section("results", v.results || null, function (r) {
          return r ? resultsTable(r) : null;
        });
        section("evidence", v.report || null, function (href) {
          if (!href) return null;
          return h(
            "p",
            { class: "evidence" },
            reportLink(href, "report-link"),
            h("span", { class: "muted", text: "  Every test with its steps; a failed test with its screenshot, its video and its trace (the step-by-step recording). It opens in a new tab and is read from this computer." })
          );
        });
        section("tiles", v.stats, function (s) {
          function tile(n, label) {
            return h("div", { class: "tile" }, h("b", { text: count(n) }), h("span", { text: label }));
          }
          return h(
            "div",
            { class: "tiles" },
            tile(s.inferences, "model turns"),
            tile(s.calls, "tool calls"),
            tile(s.refusals, "refused by a rule"),
            tile(s.approvals, "approvals"),
            tile(s.tokensAgainstLimit, "tokens"),
            tile(Math.round(s.wallMs / 60000), "minutes")
          );
        });
        section("stages", v.stages, function (lines) {
          if (lines.length === 0) return null;
          return [h("h2", { text: "Stages, as the terminal shows them" }), h("pre", { id: "stages", text: lines.join("\n") })];
        });
        section("answered", answered, function (list) {
          if (list.length === 0) return null;
          var ul = h("ul");
          for (var k = 0; k < list.length; k++) {
            var a = list[k];
            ul.appendChild(
              h(
                "li",
                null,
                status(a.decision),
                " " + short(a.plain ? a.plain.title : a.summary, 240) + " — " + (a.by || "") + (a.at ? ", " + when(a.at) : "") + (a.reason ? ": " + a.reason : "")
              )
            );
          }
          return [h("h2", { text: "Approvals answered" }), ul];
        });
        var holder = section("events", 1, function () {
          return [
            h("h2", { text: "Everything the run recorded" }),
            h("p", { class: "muted", text: "Each line is one ledger event. Select a line to see the event itself." }),
            h("ul", { class: "events", id: "events" })
          ];
        });
        var ul = holder.querySelector("ul");
        for (var n = lastCount; n < v.lines.length; n++) ul.appendChild(eventLine(id, v.lines[n]));
        lastCount = v.lines.length;
        if (v.status === "running") later(poll, 2000);
      });
    }
    return poll();
  }
  function eventLine(runId, line) {
    var li = h("li");
    var key = runId + "#" + line.eventId;
    var box = null;
    function toggle() {
      if (box) {
        li.removeChild(box);
        box = null;
        delete openEvents[key];
        button.setAttribute("aria-expanded", "false");
        return;
      }
      box = h("pre", { text: "Loading…" });
      li.appendChild(box);
      openEvents[key] = true;
      button.setAttribute("aria-expanded", "true");
      var target = box;
      api("GET", "runs/" + encodeURIComponent(runId) + "/events/" + line.eventId).then(
        function (e) {
          target.textContent = JSON.stringify(e, null, 2);
        },
        function (e) {
          target.textContent = e.message;
        }
      );
    }
    var button = h(
      "button",
      { type: "button", "aria-expanded": "false", on: { click: toggle } },
      h("span", { class: "n", text: "#" + line.eventId }),
      h("span", { text: line.text })
    );
    li.appendChild(button);
    return li;
  }

  // ---- Coverage ----

  function coverage() {
    main.appendChild(h("h1", { text: "Coverage" }));
    main.appendChild(
      h("p", {
        class: "sub",
        text: "For each story: what its approved test design asked for, the test that implements each item, and its last recorded result."
      })
    );
    return api("GET", "coverage").then(function (r) {
      if (r.stories.length === 0) {
        main.appendChild(h("p", { class: "sub", text: "No run has an approved test design yet." }));
        return;
      }
      for (var i = 0; i < r.stories.length; i++) {
        var s = r.stories[i];
        var card = h("div", { class: "card" });
        card.appendChild(h("h2", { text: "Story " + s.story + (s.title ? " — " + s.title : "") }));
        if (s.designRun)
          card.appendChild(h("p", { class: "muted" }, "Design approved in run ", h("a", { href: "#/run/" + s.designRun, text: s.designRun })));
        var body = h("tbody");
        for (var j = 0; j < s.items.length; j++) {
          var it = s.items[j];
          body.appendChild(
            h(
              "tr",
              null,
              h("td", { class: "mono", text: it.id + (it.addedBy ? " · added by the reviewer" : "") }),
              h("td", { text: it.covers }),
              h("td", { text: it.type + " / " + it.technique }),
              h("td", { text: it.test ? it.test.title : it.scenario ? it.scenario.title : "" }),
              h(
                "td",
                null,
                it.result ? h("a", { href: "#/run/" + it.result.runId, text: it.result.status === "blocked" ? "needs a person" : it.result.status }) : ""
              ),
              h("td", null, status(it.state))
            )
          );
        }
        card.appendChild(
          h(
            "div",
            { class: "scroll" },
            h(
              "table",
              null,
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  h("th", { text: "Item" }),
                  h("th", { text: "Covers" }),
                  h("th", { text: "Kind / technique" }),
                  h("th", { text: "Test" }),
                  h("th", { text: "Last result" }),
                  h("th", { text: "State" })
                )
              ),
              body
            )
          )
        );
        if (s.uncoveredCriteria.length > 0)
          card.appendChild(h("p", null, status("missing"), " No test covers: " + s.uncoveredCriteria.join(", ")));
        if (s.outsideDesign.length > 0)
          card.appendChild(h("p", { class: "sub", text: "Scenarios outside the approved design: " + s.outsideDesign.join("; ") }));
        for (var k = 0; k < s.bugs.length; k++)
          card.appendChild(h("p", { class: "sub", text: "Bug " + s.bugs[k].id + " (" + s.bugs[k].state + "): " + s.bugs[k].title }));
        main.appendChild(card);
      }
    });
  }

  // ---- Evaluation ----

  function evaluation() {
    main.appendChild(h("h1", { text: "Evaluation" }));
    return api("GET", "eval").then(function (r) {
      if (!r.found) {
        main.appendChild(
          h("p", {
            class: "sub",
            text: "There is no evaluation result yet. aqa eval scores recorded runs against a gold file and writes eval.json; this screen shows it."
          })
        );
        main.appendChild(h("pre", { text: "aqa eval --gold gold.json --ledger " + state.ledgerRoot }));
        return;
      }
      main.appendChild(h("p", { class: "muted", text: "From " + r.file }));
      main.appendChild(h("iframe", { src: "/eval", title: "Evaluation result", sandbox: "allow-scripts" }));
    });
  }

  // ---- Memory ----

  var KIND_TITLES = {
    "flaky-test": "Tests whose result changed with nothing changed",
    "story-tests": "The tests each story had when its suite was last green",
    "repair-worked": "Repairs after which the test passed",
    "repair-denied": "Repairs a person denied"
  };
  function memory() {
    main.appendChild(h("h1", { text: "Memory" }));
    main.appendChild(
      h("p", {
        class: "msg",
        text: "A record for whoever maintains the tests. You do not need this screen to run a story or to answer a question."
      })
    );
    main.appendChild(
      h("p", {
        class: "sub",
        text:
          "What earlier runs observed, worked out from their ledgers each time this screen opens. No rule reads these; a run can ask for them only when it is started with memory."
      })
    );
    return api("GET", "memory").then(function (m) {
      main.appendChild(h("p", { class: "muted", text: m.facts.length + " fact(s) from " + m.runsRead + " run(s)." }));
      var kinds = [];
      var byKind = {};
      for (var i = 0; i < m.facts.length; i++) {
        var f = m.facts[i];
        if (!byKind[f.kind]) {
          byKind[f.kind] = [];
          kinds.push(f.kind);
        }
        byKind[f.kind].push(f);
      }
      for (var k = 0; k < kinds.length; k++) {
        main.appendChild(h("h2", { text: KIND_TITLES[kinds[k]] || kinds[k] }));
        var list = byKind[kinds[k]];
        for (var j = 0; j < list.length; j++) {
          var fact = list[j];
          var links = [];
          for (var n = 0; n < fact.runs.length; n++) {
            if (n > 0) links.push(", ");
            links.push(h("a", { href: "#/run/" + fact.runs[n], text: fact.runs[n] }));
          }
          main.appendChild(
            h(
              "div",
              { class: "card" },
              h("p", { text: fact.says }),
              h("p", { class: "sub", text: "Confirmed by " + fact.confirmedBy + "." }),
              h("p", { class: "muted" }, "Learned from ", links),
              h("details", null, h("summary", { text: "The ledger events behind it" }), h("pre", { text: fact.key + "\n" + fact.learnedFrom.join("\n") }))
            )
          );
        }
      }
    });
  }

  // ---- Settings ----

  function settings() {
    main.appendChild(h("h1", { text: "Settings" }));
    return Promise.all([api("GET", "settings"), refreshState()]).then(function (got) {
      var cfg = got[0];
      if (cfg.problem) {
        main.appendChild(message("The config cannot be read: " + cfg.problem, "bad"));
        return;
      }
      var v = cfg.values;
      if (flash) main.appendChild(message(flash, "ok"));
      flash = "";
      main.appendChild(h("p", { class: "sub" }, "These are written to ", h("span", { class: "mono", text: cfg.file }), "."));
      main.appendChild(
        h("p", {
          class: "muted",
          text: "Keys and passwords are not here and are never read by this page: they stay in the project's .env file."
        })
      );
      var form = h("form", { id: "settings" });
      var kinds = h("fieldset", { class: "card" }, h("legend", { text: "Kinds of test a design must cover" }));
      for (var i = 0; i < cfg.kinds.length; i++)
        kinds.appendChild(tick("kind", cfg.kinds[i], cfg.kinds[i], v.test_types.indexOf(cfg.kinds[i]) >= 0, false, ""));
      var laterKinds = state.kindsLater || [];
      for (var j = 0; j < laterKinds.length; j++)
        kinds.appendChild(tick("later", laterKinds[j], laterKinds[j], false, true, "in a later release"));
      form.appendChild(kinds);
      function number(id, label, value, note) {
        var input = h("input", { type: "number", id: id, min: 0, step: 1, value: value });
        return [h("label", { for: id, text: label }), input, note ? h("p", { class: "muted", text: note }) : null];
      }
      var budget = h("fieldset", { class: "card" }, h("legend", { text: "Budget of one run" }));
      add(budget, [
        number("steps", "Steps (model turns)", v.steps, ""),
        number("tokens", "Tokens", v.tokens, ""),
        number("reserve_steps", "Steps kept for repairs", v.reserve_steps, "The other stages stop this many steps short, so a broken locator still has turns to be repaired in. 0 keeps none."),
        number("reserve_tokens", "Tokens kept for repairs", v.reserve_tokens, "")
      ]);
      form.appendChild(budget);
      var approvals = h("fieldset", { class: "card" }, h("legend", { text: "What a person approves" }));
      approvals.appendChild(
        tick("design_scenarios", "1", "Show the test cases as Given / When / Then", v.design_scenarios, false, "each test case you approve is the scenario that will be written, step by step")
      );
      approvals.appendChild(
        tick("own_scenarios", "1", "Let me add my own scenarios at the approval", v.own_scenarios, false, "beside the proposed test cases you can write one more as Given / When / Then; needs the tick above")
      );
      approvals.appendChild(tick("approve_execution", "1", "Ask before the suite is run", v.approve_execution, false, ""));
      var repairs = h("select", { id: "approve_repairs" });
      var modes = [
        ["off", "Never ask about a locator repair"],
        ["on-disagreement", "Ask when the repair and the page disagree"],
        ["always", "Ask about every locator repair"]
      ];
      for (var m = 0; m < modes.length; m++)
        repairs.appendChild(h("option", { value: modes[m][0], selected: v.approve_repairs === modes[m][0], text: modes[m][1] }));
      add(approvals, [h("label", { for: "approve_repairs", text: "Locator repairs" }), repairs]);
      form.appendChild(approvals);
      var agents = h("fieldset", { class: "card" }, h("legend", { text: "Agents" }));
      agents.appendChild(
        tick(
          "agents_split",
          "1",
          "Divide the work among several agents",
          v.agents_split,
          false,
          "Off: one agent does the work, and a repair agent mends a broken locator. On: author, implement, execute and defect agents each have their own tools and steps, chosen from the run's record. Not yet tried with a paid model; try it on one story first."
        )
      );
      form.appendChild(agents);
      var review = h("button", { type: "submit", class: "primary", text: "Review the change" });
      form.appendChild(h("div", { class: "row" }, review));
      var out = h("div", { id: "change" });
      form.appendChild(out);
      function wanted() {
        function n(id) {
          var el = document.getElementById(id);
          return el.value.trim() === "" ? NaN : Number(el.value);
        }
        return {
          test_types: ticked(form, "kind"),
          steps: n("steps"),
          tokens: n("tokens"),
          reserve_steps: n("reserve_steps"),
          reserve_tokens: n("reserve_tokens"),
          approve_execution: ticked(form, "approve_execution").length > 0,
          approve_repairs: repairs.value,
          agents_split: ticked(form, "agents_split").length > 0,
          design_scenarios: ticked(form, "design_scenarios").length > 0,
          own_scenarios: ticked(form, "own_scenarios").length > 0
        };
      }
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        clear(out);
        var values = wanted();
        api("POST", "settings/preview", { values: values }).then(
          function (r) {
            if (r.changes.length === 0) {
              out.appendChild(message("Nothing would change.", ""));
              return;
            }
            var diff = h("div", { class: "diff mono", id: "diff" });
            for (var i = 0; i < r.changes.length; i++)
              diff.appendChild(
                h("div", { class: r.changes[i].sign === "+" ? "add" : "del", text: r.changes[i].sign + " " + r.changes[i].line })
              );
            var save = h("button", { type: "button", class: "primary", text: "Save to the config file" });
            save.addEventListener("click", function () {
              save.disabled = true;
              api("POST", "settings/save", { values: values, hash: cfg.hash }).then(
                function () {
                  flash = "Saved. The next run uses it.";
                  show();
                },
                function (e) {
                  save.disabled = false;
                  out.appendChild(message(e.message, "bad"));
                }
              );
            });
            add(out, [h("h3", { text: "This is what would change in the file" }), diff, h("div", { class: "row" }, save)]);
          },
          function (e) {
            out.appendChild(message(e.message, "bad"));
          }
        );
      });
      main.appendChild(form);
      main.appendChild(h("h2", { text: "Set in the file, shown here" }));
      main.appendChild(
        h(
          "div",
          { class: "card" },
          h("p", { text: "Model: " + cfg.model }),
          h("p", { text: "Stories in scope: " + (cfg.scope.work_items.join(", ") || "none") }),
          h("p", { text: "Application addresses: " + (cfg.scope.urls.join(", ") || "none") }),
          h("p", { text: "Project documents: " + (cfg.knowledge.join(", ") || "none") })
        )
      );
      main.appendChild(h("details", null, h("summary", { text: "The file as it is" }), h("pre", { text: cfg.text })));
    });
  }

  // ---- Set up ----

  var ROUTE_LABELS = {
    anthropic: "Anthropic (Claude)",
    openai: "OpenAI",
    "azure-openai": "Azure OpenAI",
    "claude-gateway": "Claude through a company gateway",
    gateway: "Company gateway (OpenAI-compatible)",
    copilot: "GitHub Copilot in VS Code"
  };
  var ROUTE_ORDER = ["anthropic", "openai", "azure-openai", "claude-gateway", "gateway", "copilot"];
  var KEY_NAMES = {
    anthropic: "ANTHROPIC_API_KEY",
    openai: "OPENAI_API_KEY",
    "azure-openai": "AZURE_OPENAI_API_KEY",
    "claude-gateway": "ANTHROPIC_AUTH_TOKEN",
    gateway: "AQA_GATEWAY_API_KEY"
  };
  function setup() {
    // The heading at once, as on every other screen; the form when its values have arrived.
    main.appendChild(h("h1", { text: "Set up this project" }));
    return Promise.all([api("GET", "setup"), refreshState()]).then(function (got) {
      var st = got[0];
      function saved(name) {
        return st.envSet.indexOf(name) >= 0;
      }
      // What the files say now, on a project that is set up: shown in the fields, so a
      // person sees what a run will use and changes only what should change. Never a key,
      // a token or a password: those show only that one is saved.
      var cur = st.current || null;
      var OF_TRACKER = { trackerUrl: 1, project: 1, email: 1, scope: 1 };
      var OF_MODEL = { modelName: 1, modelEndpoint: 1 };
      function shown(id, type) {
        if (!cur || type === "password" || typeof cur[id] !== "string") return "";
        if (OF_TRACKER[id] && tracker.value !== cur.tracker) return "";
        if (OF_MODEL[id] && model.value !== cur.model) return "";
        return cur[id];
      }
      function field(id, label, type, name, placeholder, hint) {
        var has = name && saved(name);
        var input = h("input", {
          type: type,
          id: id,
          autocomplete: type === "password" ? "new-password" : "off",
          placeholder: has ? "saved: leave empty to keep it" : placeholder || ""
        });
        var now = shown(id, type);
        if (now) input.value = now;
        return h(
          "div",
          null,
          h("label", { for: id }, label, has ? h("span", { class: "good", text: "  ✓ saved" }) : null),
          input,
          hint ? h("p", { class: "muted", text: hint }) : null
        );
      }
      function value(id) {
        var el = document.getElementById(id);
        return el ? el.value.trim() : "";
      }
      main.appendChild(
        h("p", {
          class: "sub",
          text:
            "Four parts; each can be tested before you go on. Keys are written to .env in this folder, which git ignores. They are never shown again and never leave this computer."
        })
      );
      if (flash) main.appendChild(message(flash, "ok"));
      if (flash && flashNext)
        main.appendChild(
          h(
            "p",
            { id: "setup-next" },
            "The project is set up. Next: ",
            h("a", { class: "button primary", href: "#/new", id: "next-run", text: "Start a run" }),
            "  or  ",
            h("a", { class: "button", href: "#/documents", id: "next-documents", text: "Add requirement documents" })
          )
        );
      flash = "";
      flashNext = false;

      var folder = h("div", { class: "card" }, h("h2", { text: "1. Project folder" }));
      folder.appendChild(
        h(
          "p",
          null,
          h("span", { class: "mono", text: st.workspace }),
          st.writable ? h("span", { class: "good", text: "  ✓ writable" }) : h("span", { class: "bad", text: "  ✗ not writable" }),
          st.ignoresMissing.length === 0
            ? h("span", { class: "good", text: "  ✓ .env is ignored by git" })
            : h("span", { class: "muted", text: "  .gitignore will be made to cover .env before anything is saved" })
        )
      );
      folder.appendChild(
        h("p", { class: "muted", text: "The folder you started attestqa in. To use another folder, start it there." })
      );
      main.appendChild(folder);

      var form = h("form", { id: "setup" });

      // -- the tracker --
      var tracker = h(
        "select",
        { id: "tracker" },
        h("option", { value: "ado", text: "Azure DevOps" }),
        h("option", { value: "jira", text: "Jira" })
      );
      if (saved("JIRA_BASE_URL") && !saved("AZURE_DEVOPS_ORG_URL")) tracker.value = "jira";
      if (cur) tracker.value = cur.tracker;
      var trackerFields = h("div", { class: "grid" });
      var trackerOut = h("span", { id: "test-tracker" });
      function drawTracker() {
        clear(trackerFields);
        var jira = tracker.value === "jira";
        add(
          trackerFields,
          jira
            ? [
                field("trackerUrl", "Jira address", "text", "JIRA_BASE_URL", st.examples.jira),
                field("email", "Your Jira email", "text", "JIRA_EMAIL", "you@company.com"),
                field("trackerToken", "API token", "password", "JIRA_API_TOKEN", "pasted once, then hidden", "From id.atlassian.com, Security, API tokens."),
                field("scope", "Project key it may work in", "text", "", "SHOP", "It refuses any story outside this project.")
              ]
            : [
                field("trackerUrl", "Organisation address", "text", "AZURE_DEVOPS_ORG_URL", st.examples.ado),
                field("project", "Project", "text", "AZURE_DEVOPS_PROJECT", "shop"),
                field("trackerToken", "Access token", "password", "AZURE_DEVOPS_PAT", "pasted once, then hidden", "Needs: read and write work items, read and write test management."),
                field("scope", "Stories it may work on", "text", "", "100-400", "One id or a range. It refuses any story outside this.")
              ]
        );
      }
      tracker.addEventListener("change", drawTracker);
      drawTracker();
      var testTracker = h("button", { type: "button", id: "do-test-tracker", text: "Test the connection" });
      add(form, [
        h(
          "div",
          { class: "card" },
          h("h2", { text: "2. Where the stories are" }),
          h("label", { for: "tracker", text: "Tracker" }),
          tracker,
          trackerFields,
          h("div", { class: "row" }, testTracker, trackerOut)
        )
      ]);

      // -- the model --
      var model = h("select", { id: "model" });
      for (var i = 0; i < ROUTE_ORDER.length; i++)
        if (st.routes.indexOf(ROUTE_ORDER[i]) >= 0)
          model.appendChild(h("option", { value: ROUTE_ORDER[i], text: ROUTE_LABELS[ROUTE_ORDER[i]] }));
      for (var r = 0; r < ROUTE_ORDER.length; r++)
        if (KEY_NAMES[ROUTE_ORDER[r]] && saved(KEY_NAMES[ROUTE_ORDER[r]])) {
          model.value = ROUTE_ORDER[r];
          break;
        }
      if (cur && st.routes.indexOf(cur.model) >= 0) model.value = cur.model;
      var modelFields = h("div", { class: "grid" });
      var modelOut = h("span", { id: "test-model" });
      function drawModel() {
        clear(modelFields);
        var m = model.value;
        if (m === "copilot") {
          modelFields.appendChild(
            h("p", {
              class: "muted",
              text: "Nothing to set here: stories are then run from VS Code, through the attestqa extension, and count against your Copilot plan."
            })
          );
          return;
        }
        var parts = [];
        if (m === "azure-openai") parts.push(field("modelEndpoint", "Azure OpenAI address", "text", "", st.examples.azureOpenai));
        if (m === "gateway") parts.push(field("modelEndpoint", "Gateway address", "text", "", st.examples.gateway));
        if (m === "claude-gateway")
          parts.push(field("modelEndpoint", "Gateway address", "text", "ANTHROPIC_BASE_URL", "the same as Claude Code's ANTHROPIC_BASE_URL"));
        parts.push(
          field(
            "modelName",
            m === "azure-openai" ? "Deployment name" : "Model",
            "text",
            "",
            m === "anthropic" || m === "claude-gateway" ? "claude-sonnet-4-6" : m === "openai" ? "e.g. gpt-5.5" : "",
            m === "anthropic" || m === "claude-gateway" ? "Leave empty for claude-sonnet-4-6." : ""
          )
        );
        parts.push(
          field("modelKey", m === "claude-gateway" ? "Gateway credential" : "API key", "password", KEY_NAMES[m], "pasted once, then hidden", m === "gateway" ? "Leave empty if the gateway takes no key." : "")
        );
        add(modelFields, parts);
      }
      model.addEventListener("change", drawModel);
      drawModel();
      var tokens = h("input", { type: "number", id: "tokens", min: 10000, step: 10000, value: cur ? cur.tokens : 1500000 });
      var testModel = h("button", { type: "button", id: "do-test-model", text: "Test the key" });
      form.appendChild(
        h(
          "div",
          { class: "card" },
          h("h2", { text: "3. The AI model" }),
          h("label", { for: "model", text: "Provider" }),
          model,
          modelFields,
          h("label", { for: "tokens", text: "Spend limit for one run (tokens)" }),
          tokens,
          h("p", { class: "muted", text: "The run stops when it reaches this." }),
          h("div", { class: "row" }, testModel, modelOut)
        )
      );

      // -- the application --
      var browsers = h("div", { class: "row" });
      for (var b = 0; b < st.browsers.length; b++)
        browsers.appendChild(tick("browser", st.browsers[b], st.browsers[b], true, false, ""));
      var appOut = h("span", { id: "test-app" });
      var testApp = h("button", { type: "button", id: "do-test-app", text: "Open the address" });
      form.appendChild(
        h(
          "div",
          { class: "card" },
          h("h2", { text: "4. The application under test" }),
          h(
            "div",
            { class: "grid" },
            field("appUrl", "Address", "text", "AQA_APP_URL", st.examples.app),
            field("appUser", "Test user", "text", "AQA_APP_USER", "a test account, never a real one"),
            field("appPass", "Test password", "password", "AQA_APP_PASS", "pasted once, then hidden")
          ),
          h("label", { text: "Browsers" }),
          browsers,
          st.hasPlaywrightConfig
            ? h("p", { class: "muted", text: "This folder has a Playwright config already: it is left as it is, and its browsers are the ones used." })
            : null,
          h("div", { class: "row" }, testApp, appOut)
        )
      );

      function values() {
        return {
          tracker: tracker.value,
          trackerUrl: value("trackerUrl"),
          project: value("project"),
          email: value("email"),
          trackerToken: value("trackerToken"),
          scope: value("scope"),
          model: model.value,
          modelName: value("modelName"),
          modelEndpoint: value("modelEndpoint"),
          modelKey: value("modelKey"),
          tokens: Number(tokens.value),
          appUrl: value("appUrl"),
          appUser: value("appUser"),
          appPass: value("appPass"),
          browsers: ticked(form, "browser")
        };
      }
      function tester(button, part, out) {
        button.addEventListener("click", function () {
          button.disabled = true;
          out.className = "muted";
          out.textContent = "Asking…";
          api("POST", "setup/test", { part: part, values: values() }).then(
            function (res) {
              button.disabled = false;
              out.className = res.ok === "yes" ? "good" : res.ok === "no" ? "bad" : "muted";
              out.textContent = (res.ok === "yes" ? "✓ " : res.ok === "no" ? "✗ " : "") + res.message;
            },
            function (e) {
              button.disabled = false;
              out.className = "bad";
              out.textContent = "✗ " + e.message;
            }
          );
        });
      }
      tester(testTracker, "tracker", trackerOut);
      tester(testModel, "model", modelOut);
      tester(testApp, "app", appOut);

      // -- what will be written --
      var replace = st.hasConfig ? tick("replaceConfig", "1", "Write the whole config file again from this screen", false, false, "unticked, only what you changed above is updated in it; ticked, changes made by hand or under Settings are lost") : null;
      var rows = h("table", null, h("tr", null, h("th", { text: "File" }), h("th", { text: "What" })));
      function row(file, what) {
        rows.appendChild(h("tr", null, h("td", { class: "mono", text: file }), h("td", { text: what })));
      }
      row(".env", "The keys and the addresses. A value already there is kept unless you type a new one; then the old file is kept beside it.");
      row("ai-quality.config.yaml", st.hasConfig ? "Exists: the model, the stories it may work on, the application's address and the spend limit are updated in it when you change them above. Everything else in the file stays as it is." : "Tracker, model, story range, spend limit. Asks you before the tests first run, before a locator is changed and before anything is written to the tracker.");
      row("playwright.config.ts", st.hasPlaywrightConfig ? "Exists: left as it is." : "The browsers above; a screenshot, a video and a step recording kept for every failed test.");
      row(".gitignore", st.ignoresMissing.length === 0 ? "Already covers .env and .aqa/." : ".env and .aqa/ added.");
      // One button, and it only saves. "Save and start the first run" read as if a paid run
      // began at once; what comes next is offered after the save, at the top of this screen.
      var saveButton = h("button", { type: "submit", class: "primary", id: "save", text: "Save" });
      var out = h("div", { id: "setup-out" });
      form.appendChild(
        h("div", { class: "card" }, h("h2", { text: "What will be written" }), h("div", { class: "scroll" }, rows), replace, h("div", { class: "row" }, saveButton), out)
      );
      // A refusal is said at the field it is about, and the page moves there: the form is
      // longer than a screen, and a line beside the button does not say which field it means.
      var marked = null;
      function unmark() {
        if (!marked) return;
        marked.input.removeAttribute("aria-invalid");
        if (marked.note.parentNode) marked.note.parentNode.removeChild(marked.note);
        marked = null;
      }
      function mark(id, text) {
        var input = document.getElementById(id);
        if (!input || !input.parentNode) return false;
        var note = h("p", { class: "bad", id: "field-problem", role: "alert", text: "Not saved: " + text + "." });
        input.setAttribute("aria-invalid", "true");
        input.parentNode.insertBefore(note, input.nextSibling);
        marked = { input: input, note: note };
        if (input.scrollIntoView) input.scrollIntoView({ block: "center" });
        input.focus();
        return true;
      }
      function save() {
        clear(out);
        unmark();
        saveButton.disabled = true;
        api("POST", "setup/save", { values: values(), replaceConfig: ticked(form, "replaceConfig").length > 0 }).then(
          function (res) {
            var said = [];
            if (res.written.length) said.push("Wrote " + res.written.join(", ") + ".");
            if (res.notes.length) said.push(res.notes.join(". ") + ".");
            if (res.missing.length) said.push("Still empty in .env: " + res.missing.join(", ") + ".");
            flash = said.join(" ") || "Nothing needed to change.";
            flashNext = res.missing.length === 0;
            refreshState().then(function () {
              // Opened with no screen named, the page was here only because nothing was set up.
              if (route().name === "setup") show();
              else location.hash = "#/setup";
              window.scrollTo(0, 0);
            });
          },
          function (e) {
            saveButton.disabled = false;
            var pointed = e.field ? mark(e.field, e.message) : false;
            out.appendChild(message(pointed ? "Not saved: " + e.message + "." : e.message, "bad"));
          }
        );
      }
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        save();
      });
      main.appendChild(form);
    });
  }

  window.addEventListener("hashchange", show);
  refreshState().then(show, function (e) {
    clear(main);
    fail(e);
  });
  setInterval(function () {
    refreshState().catch(function () {});
  }, 5000);
})();
`;
