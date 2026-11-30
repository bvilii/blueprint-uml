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
  export/             PNG and SVG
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
  "schemaVersion": 15,                   // 1 = class diagrams only; 2 adds architecture; 3 adds threads; 4 adds sequence and state diagrams; 5 adds thread groups; 6 adds architecture kinds, icons, protocol and port; 7 adds links on notes, lanes, states, thread groups and participants; 8 adds callback hand-offs; 9 adds reader help (summary, start here, scenarios); 10 adds unplaced elements (and packages, removed in 14); 11 draws thread diagrams as a tree; 12 lets a thread sit above the thread that starts it; 13 lets a start line leave its box anywhere along it; 14 lets the user link boxes across diagrams; 15 adds free object frames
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
      "id": "…", "name": "Overview", "type": "class", "folderId": "<folder or null>",   // class | architecture | threads
      "view": { "x": 0, "y": 0, "k": 1 }, "settings": { "routing": "ortho", "showGroups": true },
      "nodes": [ { "id": "…", "elementId": "…", "x": 40, "y": 40, "z": 0 } ],
      "notes": [], "edges": [ { "id": "…", "relationId": "…", "z": 0 } ], "noteLinks": [], "groups": [],
      "tree": { "objects": [], "branches": [], "calls": [], "lines": [], "check": [] }   // thread diagrams (format 11)
    } ]
  }
}
```

Thread diagrams (format 11): `project.threads` holds thread types once per project (`name`, `kind`: platform / virtual / edt / pool, `color`). A thread diagram keeps a `tree`. Time runs left to right. `objects` are instances of project classes (`elementId`, `name`, `count` such as "1 per client", `color`, `helper`, `bornAt`: the call that creates it, `collapsed`). Each `branch` is one thread (`threadId`, `objectId`: the object whose lifetime frame it runs in, `end`: "end" with a `reason`, "exit", or null). Branches of one thread type share its name, kind and colour. `calls` are the boxes on a branch, in order (`branchId`, `objectId`, `method`, `via: "callback"`, `guard`: how a shared call is kept thread-safe, and `dx` when moved by hand along its line; an old `dy` is ignored). `lines` join them: `start` (call to branch), `handoff` (call to call) and `stop` (call to branch), each with an optional `how`. `check` is the "To check" list from the Java import. Older thread diagrams (lanes, steps, thread groups) are not read: a file that has them gives a short error. An empty thread diagram from format 10 still opens.

Format 12: a branch may have `side: "above"`. That thread, with what it starts, sits over the thread that starts it; without it, it sits below. A file is saved as 12 only when a branch uses it. In the lane order (`startTreeOrder`) each subtree stays one block, and two lanes of different families (neither parent and child nor siblings) get extra room (`TL.SEP`), so threads above one lane never touch threads below the next. A hand-off or stop line may also have `fromSide: "right"` (it leaves the right side of its box) and a hand-off `toSide: "top" | "bottom"` (it comes into the top or bottom of its target), and `fromAt` / `toAt` (0..1, where along that side); a file is saved as 12 when one does.

Format 13: a start line may have `fromAt` (0..1): where along the bottom (or top) of its box it leaves. Without it, the start lines of a box share slots around its middle. A file is saved as 13 only when a start line has it.

Format 14: boxes are independent unless the user linked them. Reading an older file (`MIGRATIONS[13]`, `splitShared` in `src/model/links.ts`) gives every diagram elements of its own: an element shown on several diagrams stays with the first, every other diagram gets a copy, and the relations each diagram draws follow its copies. Element `package` is dropped. After that, an element shown on more than one diagram is a link the user made with the *Link* button (`linkElements`, undone with `unlinkNode`), and a file that has one is saved as 14 (`hasLinks`), so it is not split again on reading. The old merge of same-named elements is gone.

Format 15: a thread object may have `box: { x, y, w, h }`: a free frame, placed and sized by hand, drawn behind the threads. It is laid out around nothing (`framed` in `indexTree` leaves it out), has no birth mark, and no thread has to run in it. The *Object* button makes one, and starts no thread. A file is saved as 15 only when an object has a `box`.

A hand-off's target box sits right of its source until it is moved by hand (`dx`); a box moved by hand may go left of the source (the line then runs back), but never left of the box before it on its own thread.

One call box starts at most one thread (`freeStarter` in `threadTreeInfo.ts`): when a second start would leave the same box, the editor and the Java import add a copy of the box right after it and start from that. Older files may still have two starts on one box; they are drawn, just less neatly. In the lane order the thread started last sits nearest its parent, on both sides, so an earlier start line passes threads that begin further right; every start line is then one slanted curve (`curveOf`), with no straight part.

Sequence and state diagrams (format 4) were removed. When a file is read, diagrams of those types are left out, and links that pointed at them are dropped. Older copies of the app still open the files we write.

Thread trees are laid out by `src/core/threadTreeLayout.ts`: lanes follow the start tree (Main first, each object's frame one block, frames nest), calls sit on a shared column grid, and lines run in their own tracks between lanes and columns. The layout is deterministic. `src/core/threadTreeCheck.ts` checks the result for overlaps (the unit tests require none on the examples), `src/core/threadTreeInfo.ts` answers questions about the tree (order, frames, colours) and `src/core/renderTree.ts` draws it. `src/core/threadRoute.ts` holds the shared track and label helpers.

Format 6: architecture elements may have `icon` (one of the built-in names in `src/core/elementIcons.ts`) and the kinds `system` and `queue`; architecture relations may have `protocol` and `port`. Architecture diagrams are routed like thread diagrams (around boxes, labels placed without overlap).

One model, many views (Phase 5): a diagram node points at a project element (`elementId`) and an arrow at a relation (`relationId`); several diagrams point at the same ones only when the user linked them (the *Link* button in the inspector, or *Existing…*), and then a rename or an edit shows on all of them. A class box linked with a thread object shares one element too; the thread diagram shows only its name. Pasting, duplicating, the Java import and its thread draft always make new elements. `src/model/usage.ts` answers where an element appears and what can be placed. Boxes and notes may have `linkTo`, a diagram of the same project (links to missing diagrams are dropped when a file is opened).

Format 9 (help for a first-time reader): a diagram may have `summary` (the "What this shows" line above the canvas), `startHere` (the id of one box or call, drawn with a "Start here" pill) and `scenarios` (`id`, `name`, `steps`: `ref` to a box, arrow, call or thread line, and `text`); the player steps through them and skips steps whose item is gone (`src/core/scenario.ts`).

The guide (`src/editor/guide.ts`): the summary input, the Scenarios menu, the scenario editor and player (arrow keys, Escape) and hover help on `[data-help]` items. The legend lists only what the current diagram uses, with "Show all" for everything.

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
