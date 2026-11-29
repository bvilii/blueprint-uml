# Blueprint UML

Blueprint turns Java source code into UML class diagrams you can edit: boxes, arrows, groups and notes, laid out for you and easy to rearrange.

**It is one HTML file.** Download it, double-click it, and it opens in your browser. No install, no account, no server, no cookies, and it never connects to the internet. Your work is saved automatically in the browser.

## Download and use

1. Download **[blueprint.html](https://github.com/bvilii/blueprint-uml/releases/latest/download/blueprint.html)** from the [latest release](https://github.com/bvilii/blueprint-uml/releases/latest). Only download it from there: the release notes list its SHA-256 checksum.
2. Double-click the file. It opens in your browser and works offline, from any folder.
3. Drop `.java` files, a source folder or a `.zip` on the window to import a project, or start drawing.

- **Projects, folders, diagram types:** the sidebar (Ctrl+B) holds your projects, each with its own nested folders and diagrams. Create, rename, move (drag and drop), duplicate and delete them there; right-click or the ⋯ button shows every action. A diagram is a class, architecture, thread or sequence diagram, and the legend button (bottom left) explains its shapes and lines.
- **Architecture diagrams:** a small set of generic kinds (person, software system, external system, container / service, component, database / storage, queue / broker, network node) with a technology line (“reverse proxy · nginx”), an optional description and an optional built-in icon (proxy, load balancer, firewall, DNS, CDN, cache, cloud, server, phone, browser). Arrows are solid or dashed and carry a label, protocol and port (“connects (TLS 1.3 · TCP 9099)”); boundaries (a VM, a Docker network) nest. Copy them as a Mermaid flowchart from the export menu.
- **Thread diagrams:** drawn as a tree, with time running left to right. Each thread is a branch (platform, virtual, Swing EDT or pool), and each call is a box on it, in order. An object (an instance of a class, say “ClientHandler · 1 per client”) has a colour, and the threads it starts run inside its dashed lifetime frame; a frame folds into one box. Three kinds of line join the branches: *start* (`execute`, `submit`, `new Thread`), *hand-off* (a queue, `invokeLater`, a signal) and *stop* (`interrupt()`, `cancel(true)`, `close()`). A branch ends with a reason or runs until the app exits. A call made through a callback is marked *via callback*, and a shared call can say how it is kept thread-safe (BlockingQueue, synchronized, volatile…). The layout is automatic and keeps boxes and lines apart; *File → Samples* adds two chat examples (server and client). Classes in class diagrams get small tags in the colours of the threads they run on. Mermaid and PlantUML exports say what they leave out.
- **Sequence and state diagrams:** participants (a class or component, a thread in its colour, or anything outside) with lifelines; drag from one lifeline to another to send a call, an async message or a return. Activation bars follow the calls, and selected messages can be wrapped in alt / loop / opt frames. State diagrams show a lifecycle: states, start and end, and the transitions between them. Both export to Mermaid (sequenceDiagram, stateDiagram-v2).
- **One model, many views:** a class or architecture element exists once per project. Put it on more diagrams with *Existing…* (its relationships come along), and renaming or editing it anywhere changes it everywhere; the inspector lists the other diagrams it is on. Any box can open another diagram (the small link badge), and ← / → (Alt+←/→) go back and forward. Java import reuses the classes the project already has. Tick *Draft thread diagram* in the import dialog to also get a draft thread tree from the thread patterns in the code (thread starts, executors, queues, callbacks, stops, shared fields), with a short summary and a “To check” list for anything uncertain. Like the rest of the import, this happens in your browser.
- **Reading someone else's diagram:** each diagram can say in one line what it shows, and mark one box *Start here*. A project opens on an overview with one card per diagram, its summary and the diagrams it opens. *Scenarios* walk through a diagram one step at a time (← / → to step, Esc to stop); a sequence diagram makes one from its messages. Hover a box, badge or arrow for a short explanation; the legend lists only what the diagram uses.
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
