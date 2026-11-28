# Blueprint UML

Blueprint turns Java source code into UML class diagrams you can edit: boxes, arrows, groups and notes, laid out for you and easy to rearrange.

**It is one HTML file.** Download it, double-click it, and it opens in your browser. No install, no account, no server, no cookies, and it never connects to the internet. Your work is saved automatically in the browser.

## Download and use

1. Download **[blueprint.html](https://github.com/bvilii/blueprint-uml/releases/latest/download/blueprint.html)** from the [latest release](https://github.com/bvilii/blueprint-uml/releases/latest). Only download it from there: the release notes list its SHA-256 checksum.
2. Double-click the file. It opens in your browser and works offline, from any folder.
3. Drop `.java` files, a source folder or a `.zip` on the window to import a project, or start drawing.

- **Projects, folders, diagram types:** the sidebar (Ctrl+B) holds your projects, each with its own nested folders and diagrams. Create, rename, move (drag and drop), duplicate and delete them there; right-click or the ⋯ button shows every action. A diagram is a class, architecture, thread or sequence diagram, and the legend button (bottom left) explains its shapes and lines.
- **Architecture diagrams:** a small set of generic kinds (person, software system, external system, container / service, component, database / storage, queue / broker, network node) with a technology line (“reverse proxy · nginx”), an optional description and an optional built-in icon (proxy, load balancer, firewall, DNS, CDN, cache, cloud, server, phone, browser). Arrows are solid or dashed and carry a label, protocol and port (“connects (TLS 1.3 · TCP 9099)”); boundaries (a VM, a Docker network) nest. Copy them as a Mermaid flowchart from the export menu.
- **Thread diagrams:** one lane per thread type (platform, virtual, Swing EDT or pool; 1 per app, 1 per client, a pool) with the code that runs on it as steps, shared objects with a thread-safety badge (and a warning when several threads use one without), and typed hand-offs: spawn, queue, invokeLater, signal, callback, shared variable, wait. A callback (say `this::disconnect` given to the writer) runs on the thread that calls it, so Blueprint offers to add the called method as a step in that lane; a step’s method field suggests the methods of its class, and renaming a method in a class diagram renames it in those steps. Thread groups (e.g. “client connection · 1 per client”) hold the lanes and objects that come together, and set how many there are. *Instances* shows two named examples (say Alice and Bob) of each “1 per X” group or lane, so you can draw how client A's reader reaches client B's writer. Classes in class diagrams get small tags in the colours of the threads they run on.
- **Sequence and state diagrams:** participants (a class or component, a thread in its lane colour, or anything outside) with lifelines; drag from one lifeline to another to send a call, an async message or a return. Activation bars follow the calls, and selected messages can be wrapped in alt / loop / opt frames. State diagrams show a lifecycle: states, start and end, and the transitions between them. Both export to Mermaid (sequenceDiagram, stateDiagram-v2).
- **One model, many views:** a class or architecture element exists once per project. Put it on more diagrams with *Existing…* (its relationships come along), and renaming or editing it anywhere changes it everywhere; the inspector lists the other diagrams it is on. Any box can open another diagram (the small link badge), and ← / → (Alt+←/→) go back and forward. Java import reuses the classes the project already has. Tick *Draft thread diagram* in the import dialog to also get a draft thread diagram from the thread patterns in the code (thread starts, executors, queues, callbacks, shared fields), with a short summary and a “To check” note for anything uncertain. Like the rest of the import, this happens in your browser.
- **Reading someone else's diagram:** each diagram can say in one line what it shows, and mark one box *Start here*. A project opens on an overview with one card per diagram, its summary and the diagrams it opens. On thread diagrams the start tree (top left) shows who starts whom and how (`new Thread`, `startVirtualThread()`, `pool.submit()`); the lanes follow it until you drag one, and a click on a thread fades everything it does not touch. Thread groups fold into one box. *Scenarios* walk through a diagram one step at a time (← / → to step, Esc to stop); a sequence diagram makes one from its messages. Hover a lane, badge or arrow for a short explanation; the legend lists only what the diagram uses.
- **Autosave:** every change is kept in this browser. Browser data can be cleared, so Blueprint reminds you when a project has not been saved to a file for a while.
- **Save to file:** *Save to file* in the diagram menu, or **Ctrl+S**, writes a `.blueprint.json` project file you can keep next to your code. *Open file…* opens one again.
- **Chrome asks once:** after you reopen Blueprint, the first Ctrl+S asks for permission to save to the same file again. Choose **Allow on every visit**, and later saves go straight to the file without asking. This is expected and comes from the browser. In browsers without this feature, Save downloads the file instead.
- **Export:** PNG, SVG, Mermaid and PlantUML from the export menu. The Mermaid and PlantUML text starts with the diagram's summary; the menu says what it leaves out (scenarios, the start tree, folding, Start here), which the `.blueprint.json` file keeps.
- **Older diagrams:** `.json` files from the earlier single-file version open with *Open file…* or by dropping them on the window.

Blueprint is tested in Chrome and Edge.

## Build from source

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm run build      # → dist/blueprint.html
npm test           # unit tests
npm run test:e2e   # builds, then opens dist/blueprint.html from file:// in Chrome
```

The build fails if the result is anything but one self-contained file with a strict Content-Security-Policy. More in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Licences

Blueprint UML: © 2026 Vilmos Babó, [MIT License](LICENSE).

Fonts: IBM Plex Sans and IBM Plex Mono, © IBM Corp., SIL Open Font License 1.1 ([OFL.txt](OFL.txt)), embedded in the file.
