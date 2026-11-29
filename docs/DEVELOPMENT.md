# Developing Blueprint UML

Only Node.js (18+) is needed.

```bash
npm install
npm run dev        # live development server
npm test           # unit tests (data model, migrations, your fixtures, Java parser, exports)
npm run build      # type check + single-file build + self-contained check → dist/blueprint.html
npm run test:e2e   # build, then open dist/blueprint.html from file:// in Playwright's Chromium
npm run test:e2e -- threads   # only the test files whose name contains "threads"
npm run test:e2e:nobuild -- linking   # the same without building first
```

`npm run build` fails if `dist/` holds anything but `blueprint.html`, or if that file references anything outside itself (scripts, stylesheets, fonts, web addresses, network calls). The end-to-end tests block and count every network request and expect none.

The end-to-end tests use Playwright's bundled Chromium (run `npx playwright install chromium` once). The comparison with the old app (`tests/e2e/same-as-old.spec.ts`) uses `legacy/index.html`, which is kept out of git; it is skipped when that file is missing.

## Project structure

```
blueprint.html        entry page (top bar, canvas, dialogs)
src/
  main.ts             start-up and wiring
  model/              persisted data model, file format, migrations, import of old data,
                      tree.ts: folder and diagram operations behind the sidebar (pure, unit-tested)
  core/               geometry, arrow routing, SVG drawing, layout (no DOM state)
  editor/             canvas interaction, inspector, menus, Java import dialog, projects and saving,
                      sidebar (projects / folders / diagrams), legend and diagram types, confirmation dialog
  java/               Java source reader and .zip reader; threads.ts finds thread hints, threadDraft.ts turns them into a draft diagram
  export/             PNG/SVG and Mermaid/PlantUML
  store/              browser storage and files
  styles/             design tokens and styles (unchanged from the single-file version), fonts
scripts/add-csp.mjs     adds the Content-Security-Policy to the built file
scripts/check-single-file.mjs   fails the build unless the file is self-contained and the policy is strict
tests/unit, tests/e2e, tests/fixtures/legacy (real diagrams), tests/fixtures/malicious,
tests/fixtures/java (a small chat server and client with common thread patterns, for thread hints)
```

## Data format

A `.blueprint.json` file:

```jsonc
{
  "format": "blueprint-project",
  "schemaVersion": 9,                    // 1 = class diagrams only; 2 adds architecture; 3 adds threads; 4 adds sequence and state diagrams; 5 adds thread groups; 6 adds architecture kinds, icons, protocol and port; 7 adds links on notes, lanes, states, thread groups and participants; 8 adds callback hand-offs and steps run via a callback; 9 adds reader help (summary, start here, scenarios, lane order, folded groups, how a spawn starts)
  "savedAt": "2026-11-28T14:00:00.000Z",
  "app": "0.1.0",
  "project": {
    "id": "…", "name": "Yapper",
    "folders": [ { "id": "…", "name": "Backend", "parentId": null } ],   // nested through parentId
    "elements": [ { "id": "…", "kind": "class", "name": "ServerConnection", "attrs": [], "methods": [] },
                  { "id": "…", "kind": "database", "name": "Users DB", "attrs": [], "methods": [], "tech": "PostgreSQL 16", "description": "" } ],
    "relations": [ { "id": "…", "type": "dep", "from": "<element>", "to": "<element>", "label": "", "fromMult": "", "toMult": "" } ],
    "threads": [],                       // Phase 3
    "diagrams": [ {
      "id": "…", "name": "Overview", "type": "class", "folderId": "<folder or null>",   // class | architecture | threads | sequence
      "view": { "x": 0, "y": 0, "k": 1 }, "settings": { "routing": "ortho", "showGroups": true },
      "nodes": [ { "id": "…", "elementId": "…", "x": 40, "y": 40, "z": 0 } ],
      "notes": [], "edges": [ { "id": "…", "relationId": "…", "z": 0 } ], "noteLinks": [], "groups": [],
      "lanes": [], "messages": [], "frames": []   // Phases 3–4
    } ]
  }
}
```

Thread diagrams (format 3): `project.threads` holds thread types once per project (`name`, `kind`: platform / virtual / edt / pool, `multiplicity`: app / per / pool with `of`, `color`, `startedBy`, `endsWhen`). A thread diagram has `lanes` (`threadId` and a rectangle), steps and shared objects as `nodes` with `role: "step" | "shared"` pointing at project elements (`member` is the method or field; steps have `laneId`, shared objects have `badge` and `owner`, the lane each of whose threads has its own copy), and `links`: hand-offs (`spawn`, `queue`, `invokeLater`, `signal`, `sharedVar`, `wait`) and access arrows (`reads`, `writes`, `readwrite`). Thread groups (format 5) are `tgroups` (`name`, `multiplicity`, `of`, `color`, two `instances` names, a rectangle); lanes, steps and shared objects belong to the group they sit in, which then sets how many there are. Links with `instance: true` belong to the instance view and end at `"<id>~A"` / `"<id>~B"`; `src/core/instances.ts` builds that view.

Sequence and state diagrams (format 4): a sequence diagram has `participants` (`kind`: element / thread / external, `ref` to a project element or thread type, so renames show everywhere) and `messages`, its rows from top to bottom: `msg` (`sync` / `async` / `return`, `from`, `to`, `label`), `note` (`over` one or two participants), and frame markers `begin` (`alt` / `loop` / `opt` with a `guard`), `else` and `end`. Activation bars are worked out when drawing (`src/core/sequence.ts`). A state diagram has `states` (`state`, `initial`, `final`) and `transition` links.

Thread diagrams are routed by `src/core/threadRoute.ts` (also used for state diagrams): arrows go around boxes, lane arrows attach to the lane header, access arrows into one shared object are bundled, and labels are placed where nothing overlaps. `tests/e2e/thread-layout.spec.ts` checks this on the examples.

Format 6: architecture elements may have `icon` (one of the built-in names in `src/core/elementIcons.ts`) and the kinds `system` and `queue`; architecture relations may have `protocol` and `port`. Architecture diagrams are routed like thread diagrams (around boxes, labels placed without overlap).

One model, many views (Phase 5): a diagram node points at a project element (`elementId`) and an arrow at a relation (`relationId`); several diagrams may point at the same ones, so a rename or an edit shows everywhere. In the editor, boxes and arrows carry these ids; pasting into another diagram keeps them (another view), pasting or duplicating within one diagram makes a copy. `src/model/usage.ts` answers where an element appears and what can be placed. Boxes, notes, lanes, states, thread groups and participants may have `linkTo`, a diagram of the same project (links to missing diagrams are dropped when a file is opened).

Format 8: a thread hand-off may be `callback` (a method reference or Runnable given to another object, e.g. `this::disconnect`; the code runs on the thread that calls it). A step may have `via: "callback"`, meaning it runs in its lane because another object calls it back. The step method field offers the methods of the step's class; renaming a method in a class diagram renames it in the steps that use it.

Format 9 (help for a first-time reader): a diagram may have `summary` (the "What this shows" line above the canvas, also written as a comment on top of Mermaid and PlantUML exports), `startHere` (the id of one box, drawn with a "Start here" pill) and `scenarios` (`id`, `name`, `steps`: `ref` to a box, arrow or sequence message, and `text`); the player steps through them and skips steps whose item is gone (`src/core/scenario.ts`). On thread diagrams a `spawn` link may have `how` (`thread`, `virtual`, `startVirtual`, `submit`, `execute`, or free text) and `executor` (for `submit` / `execute`; when it names a pool lane, the arrow ends in that lane). Lanes follow the start tree built from the spawn arrows (parent left, its children right after it, `src/core/threadView.ts`) until the user drags a lane past another; then `laneOrder: "manual"` keeps their order and the start tree panel offers to put it back. A thread group may be `collapsed`: it is drawn as one small box with a summary, and arrows to anything inside end at the box. Mermaid and PlantUML leave out scenarios, the start tree, folding and the Start here marker; the export menu says so.

The guide (`src/editor/guide.ts`): the summary input, the start tree panel (a click selects a lane and fades everything it does not touch), the Scenarios menu, the scenario editor and player (arrow keys, Escape), the project overview (a card per diagram with its summary and the diagrams it opens and is opened from; shown when a project opens unless turned off) and hover help on `[data-help]` items. The legend lists only what the current diagram uses, with "Show all" for everything.

Thread hints (Java import option, off by default): `src/java/threads.ts` reads the imported sources for thread starts (`new Thread`, `Thread.ofVirtual()`/`ofPlatform()`, `startVirtualThread`, executor `submit`/`execute`, `main`, `SwingUtilities.invokeLater`), queues, `volatile` / concurrent / `synchronized` fields and callbacks, and `src/java/threadDraft.ts` draws a draft thread diagram. It only adds lanes for thread starts it finds in the code; everything it is unsure of goes into a "To check" note on the draft. It runs in the page like the rest of the import.

Element kinds: `class`, `interface`, `abstract`, `enum`, `record` (class diagrams) and `component`, `container`, `database`, `external`, `person`, `machine` (architecture diagrams). Relation types: `inherit`, `realize`, `assoc`, `directed`, `aggr`, `comp`, `dep`, and for architecture `flow` (solid arrow) and `async` (dashed arrow). A file is written in the oldest format that can hold it (`neededSchemaVersion`), so older copies of the app still open class-only projects and refuse the rest with a clear message.

Elements and relations are defined once per project; diagrams hold views of them. Each schema change gets a migration step in `src/model/migrate.ts` (`MIGRATIONS[n]` upgrades version *n* to *n + 1*), and files from a newer version are refused with a clear message instead of being half-read.

## Security

Diagrams and project files may come from someone else, so everything read from a file is treated as untrusted:

- Opened files are checked field by field (`src/model/sanitize.ts`): ids that are not plain ids get fresh ones (references follow), kinds, colours and line types must be known values, numbers must be numbers. All text is escaped when drawn; nothing from a file is written to the page as markup.
- The built file carries a strict Content-Security-Policy: no network at all, images and fonts only from `data:`/`blob:`, and scripts only if their SHA-256 hash matches the app's own inline script (computed at build time by `scripts/add-csp.mjs`). An injected `<script>` or `onerror=` would not run. The build fails if the policy is missing or weaker.
- Zip imports are limited (100 MB archive, 20 000 entries, 5 MB per file, 50 MB of Java in total), and unpacking stops as soon as a limit is passed, so a zip bomb cannot freeze the tab. Project files over 50 MB are not opened.
- `tests/fixtures/malicious` holds files with HTML and script in every field; unit and browser tests check that nothing in them runs, on screen or in the SVG export.

Because of the policy, Playwright's `page.waitForFunction` (which evaluates a string in the page) cannot be used in the browser tests; use `waitInPage` from `tests/e2e/util.ts`.
