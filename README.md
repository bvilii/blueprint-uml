# Blueprint UML

A diagram editor for Java projects that ships as **one HTML file**. Download `blueprint.html`, double-click it, and it opens in the browser: no server, no install, no account, no cookies and no network requests. Work is saved automatically in the browser, and whole projects can be saved to and opened from `.blueprint.json` files.

## Using it

- **Open:** double-click `blueprint.html`. It works offline and from any folder.
- **Autosave:** every change is stored in this browser (IndexedDB, or localStorage where IndexedDB is unavailable). Browser storage can be cleared, so a reminder appears if a project has not been saved to a file for 30 minutes.
- **Save / Open file:** in the diagram menu (▾ next to the names) or with **Ctrl+S**. A `.blueprint.json` file holds exactly one project, so it can live next to the code it describes (for example `docs/yapper.blueprint.json`). In Chrome and Edge later saves go to the same file; in other browsers Save downloads the file.
- **Older diagrams:** `.json` files exported by the previous single-file version open with *Open file…* or by dropping them on the window. Diagrams the previous version left in this browser (`tervrajz.v1.*` or `blueprint-uml.v1.*`) are offered for import on start.
- **Java import:** drop `.java` files, a source folder or a `.zip` on the window.

> Where browser data lives when the file is opened from disk: Chrome and Edge share one storage for all files opened from disk, so moving or renaming `blueprint.html` keeps the autosave. Firefox may tie it to the file's location. Either way, *Save to file* keeps a copy you control.

## Developing

Only Node.js (18+) is needed.

```bash
npm install
npm run dev        # live development server
npm test           # unit tests (data model, migrations, your fixtures, Java parser, exports)
npm run build      # type check + single-file build + self-contained check → dist/blueprint.html
npm run test:e2e   # build, then open dist/blueprint.html from file:// in Edge, Chrome and Firefox
```

`npm run build` fails if `dist/` holds anything but `blueprint.html`, or if that file references anything outside itself (scripts, stylesheets, fonts, web addresses, network calls). The end-to-end tests block and count every network request and expect none.

Firefox for the end-to-end tests is Playwright's own build: `npx playwright install firefox` once. Edge and Chrome use the browsers installed on the machine. The comparison with the old app (`tests/e2e/same-as-old.spec.ts`) uses `legacy/index.html`, which is kept out of git; it is skipped when that file is missing.

### Project structure

```
blueprint.html        entry page (top bar, canvas, dialogs)
src/
  main.ts             start-up and wiring
  model/              persisted data model, file format, migrations, import of old data
  core/               geometry, arrow routing, SVG drawing, layout (no DOM state)
  editor/             canvas interaction, inspector, menus, Java import dialog, projects and saving
  java/               Java source reader and .zip reader
  export/             PNG/SVG and Mermaid/PlantUML
  store/              browser storage and files
  styles/             design tokens and styles (unchanged from the single-file version), fonts
scripts/check-single-file.mjs
tests/unit, tests/e2e, tests/fixtures/legacy
```

### Data format

A `.blueprint.json` file:

```jsonc
{
  "format": "blueprint-project",
  "schemaVersion": 1,
  "savedAt": "2026-11-28T14:00:00.000Z",
  "app": "0.1.0",
  "project": {
    "id": "…", "name": "Yapper",
    "folders": [],                       // Phase 1
    "elements": [ { "id": "…", "kind": "class", "name": "ServerConnection", "attrs": [], "methods": [] } ],
    "relations": [ { "id": "…", "type": "dep", "from": "<element>", "to": "<element>", "label": "", "fromMult": "", "toMult": "" } ],
    "threads": [],                       // Phase 3
    "diagrams": [ {
      "id": "…", "name": "Overview", "type": "class", "folderId": null,
      "view": { "x": 0, "y": 0, "k": 1 }, "settings": { "routing": "ortho", "showGroups": true },
      "nodes": [ { "id": "…", "elementId": "…", "x": 40, "y": 40, "z": 0 } ],
      "notes": [], "edges": [ { "id": "…", "relationId": "…", "z": 0 } ], "noteLinks": [], "groups": [],
      "lanes": [], "messages": [], "frames": []   // Phases 3–4
    } ]
  }
}
```

Elements and relations are defined once per project; diagrams hold views of them. Each schema change gets a migration step in `src/model/migrate.ts` (`MIGRATIONS[n]` upgrades version *n* to *n + 1*), and files from a newer version are refused with a clear message instead of being half-read.

## Licences

Fonts: IBM Plex Sans and IBM Plex Mono, © IBM Corp., SIL Open Font License 1.1 (`OFL.txt`).
