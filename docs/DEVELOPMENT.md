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
  "schemaVersion": 11,                   // 1 = class diagrams only; 2 adds architecture; 3 adds threads; 4 adds sequence and state diagrams; 5 adds thread groups; 6 adds architecture kinds, icons, protocol and port; 7 adds links on notes, lanes, states, thread groups and participants; 8 adds callback hand-offs; 9 adds reader help (summary, start here, scenarios); 10 adds unplaced elements and packages; 11 draws thread diagrams as a tree
  "savedAt": "2026-11-28T14:00:00.000Z",
  "app": "0.1.0",
  "project": {
    "id": "…", "name": "Yapper",
    "folders": [ { "id": "…", "name": "Backend", "parentId": null } ],   // nested through parentId
    "elements": [ { "id": "…", "kind": "class", "name": "ServerConnection", "attrs": [], "methods": [] },
                  { "id": "…", "kind": "database", "name": "Users DB", "attrs": [], "methods": [], "tech": "PostgreSQL 16", "description": "" } ],
    "relations": [ { "id": "…", "type": "dep", "from": "<element>", "to": "<element>", "label": "", "fromMult": "", "toMult": "" } ],
    "threads": [],                       // thread types: { id, name, kind, color }
    "diagrams": [ {
      "id": "…", "name": "Overview", "type": "class", "folderId": "<folder or null>",   // class | architecture | threads | sequence
      "view": { "x": 0, "y": 0, "k": 1 }, "settings": { "routing": "ortho", "showGroups": true },
      "nodes": [ { "id": "…", "elementId": "…", "x": 40, "y": 40, "z": 0 } ],
      "notes": [], "edges": [ { "id": "…", "relationId": "…", "z": 0 } ], "noteLinks": [], "groups": [],
      "messages": [], "frames": [],        // sequence diagrams
      "tree": { "objects": [], "branches": [], "calls": [], "lines": [], "check": [] }   // thread diagrams (format 11)
    } ]
  }
}
```

Thread diagrams (format 11): `project.threads` holds thread types once per project (`name`, `kind`: platform / virtual / edt / pool, `color`). A thread diagram keeps a `tree`. Time runs left to right. `objects` are instances of project classes (`elementId`, `name`, `count` such as "1 per client", `color`, `helper`, `bornAt`: the call that creates it, `collapsed`). Each `branch` is one thread (`threadId`, `objectId`: the object whose lifetime frame it runs in, `end`: "end" with a `reason`, "exit", or null). Branches of one thread type share its name, kind and colour. `calls` are the boxes on a branch, in order (`branchId`, `objectId`, `method`, `via: "callback"`, `guard`: how a shared call is kept thread-safe, and `dx` / `dy` when moved by hand). `lines` join them: `start` (call to branch), `handoff` (call to call) and `stop` (call to branch), each with an optional `how`. `check` is the "To check" list from the Java import. Older thread diagrams (lanes, steps, thread groups) are not read: a file that has them gives a short error. An empty thread diagram from format 10 still opens.

Sequence and state diagrams (format 4): a sequence diagram has `participants` (`kind`: element / thread / external, `ref` to a project element or thread type, so renames show everywhere) and `messages`, its rows from top to bottom: `msg` (`sync` / `async` / `return`, `from`, `to`, `label`), `note` (`over` one or two participants), and frame markers `begin` (`alt` / `loop` / `opt` with a `guard`), `else` and `end`. Activation bars are worked out when drawing (`src/core/sequence.ts`). A state diagram has `states` (`state`, `initial`, `final`) and `transition` links.

Thread trees are laid out by `src/core/threadTreeLayout.ts`: lanes follow the start tree (Main first, each object's frame one block, frames nest), calls sit on a shared column grid, and lines run in their own tracks between lanes and columns. The layout is deterministic. `src/core/threadTreeCheck.ts` checks the result for overlaps (the unit tests require none on the examples), `src/core/threadTreeInfo.ts` answers questions about the tree (order, frames, warnings) and `src/core/renderTree.ts` draws it. `src/core/threadRoute.ts` holds the shared track and label helpers.

Format 6: architecture elements may have `icon` (one of the built-in names in `src/core/elementIcons.ts`) and the kinds `system` and `queue`; architecture relations may have `protocol` and `port`. Architecture diagrams are routed like thread diagrams (around boxes, labels placed without overlap).

One model, many views (Phase 5): a diagram node points at a project element (`elementId`) and an arrow at a relation (`relationId`); several diagrams may point at the same ones, so a rename or an edit shows everywhere. In the editor, boxes and arrows carry these ids; pasting into another diagram keeps them (another view), pasting or duplicating within one diagram makes a copy. `src/model/usage.ts` answers where an element appears and what can be placed. Boxes, notes, states and participants may have `linkTo`, a diagram of the same project (links to missing diagrams are dropped when a file is opened).

Format 9 (help for a first-time reader): a diagram may have `summary` (the "What this shows" line above the canvas, also written as a comment on top of Mermaid and PlantUML exports), `startHere` (the id of one box or call, drawn with a "Start here" pill) and `scenarios` (`id`, `name`, `steps`: `ref` to a box, arrow, call, thread line or sequence message, and `text`); the player steps through them and skips steps whose item is gone (`src/core/scenario.ts`). Mermaid and PlantUML leave out scenarios, lifetime frames, where each object is born and the Start here marker; the export menu says so.

The guide (`src/editor/guide.ts`): the summary input, the Scenarios menu, the scenario editor and player (arrow keys, Escape), the project overview (a card per diagram with its summary and the diagrams it opens and is opened from; shown when a project opens unless turned off) and hover help on `[data-help]` items. The legend lists only what the current diagram uses, with "Show all" for everything.

Thread hints (Java import option, off by default): `src/java/threads.ts` reads the imported sources for thread starts (`new Thread`, `Thread.ofVirtual()`/`ofPlatform()`, `startVirtualThread`, executor `submit`/`execute`, `main`, `SwingUtilities.invokeLater`), queues, `volatile` / concurrent / `synchronized` fields, callbacks and stops (`interrupt()`, `cancel`, `close()`), and `src/java/threadDraft.ts` turns them into a draft thread tree. It only adds threads for thread starts it finds in the code; everything it is unsure of goes into the diagram's "To check" list, shown in the inspector. It runs in the page like the rest of the import.

Element kinds: `class`, `interface`, `abstract`, `enum`, `record` (class diagrams) and `component`, `container`, `database`, `external`, `person`, `machine` (architecture diagrams). Relation types: `inherit`, `realize`, `assoc`, `directed`, `aggr`, `comp`, `dep`, and for architecture `flow` (solid arrow) and `async` (dashed arrow). A file is written in the oldest format that can hold it (`neededSchemaVersion`), so older copies of the app still open class-only projects and refuse the rest with a clear message.

Elements and relations are defined once per project; diagrams hold views of them. Each schema change gets a migration step in `src/model/migrate.ts` (`MIGRATIONS[n]` upgrades version *n* to *n + 1*), and files from a newer version are refused with a clear message instead of being half-read.

## Security

Diagrams and project files may come from someone else, so everything read from a file is treated as untrusted:

- Opened files are checked field by field (`src/model/sanitize.ts`): ids that are not plain ids get fresh ones (references follow), kinds, colours and line types must be known values, numbers must be numbers. All text is escaped when drawn; nothing from a file is written to the page as markup.
- The built file carries a strict Content-Security-Policy: no network at all, images and fonts only from `data:`/`blob:`, and scripts only if their SHA-256 hash matches the app's own inline script (computed at build time by `scripts/add-csp.mjs`). An injected `<script>` or `onerror=` would not run. The build fails if the policy is missing or weaker.
- Zip imports are limited (100 MB archive, 20 000 entries, 5 MB per file, 50 MB of Java in total), and unpacking stops as soon as a limit is passed, so a zip bomb cannot freeze the tab. Project files over 50 MB are not opened.
- `tests/fixtures/malicious` holds files with HTML and script in every field; unit and browser tests check that nothing in them runs, on screen or in the SVG export.

Because of the policy, Playwright's `page.waitForFunction` (which evaluates a string in the page) cannot be used in the browser tests; use `waitInPage` from `tests/e2e/util.ts`.
