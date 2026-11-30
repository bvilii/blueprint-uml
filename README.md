# Blueprint UML

Blueprint turns Java source code into UML class diagrams you can edit: boxes, arrows, groups and notes, laid out for you and easy to rearrange.

**It is one HTML file.** Download it, double-click it, and it opens in your browser. No install, no account, no server, no cookies, and it never connects to the internet. Your work is saved automatically in the browser.

## Download and use

1. Download **[blueprint.html](https://github.com/bvilii/blueprint-uml/releases/latest/download/blueprint.html)** from the [latest release](https://github.com/bvilii/blueprint-uml/releases/latest). Only download it from there: the release notes list its SHA-256 checksum.
2. Double-click the file. It opens in your browser and works offline, from any folder.
3. Drop `.java` files, a source folder or a `.zip` on the window to import a project, or start drawing.

- **Projects, folders, diagram types:** the sidebar (Ctrl+B) holds your projects, each with its own nested folders and diagrams. Create, rename, move (drag and drop), duplicate and delete them there; right-click or the ⋯ button shows every action. With nothing selected, the arrow keys open the previous or next diagram of the project. A diagram is a class, architecture or thread diagram, and the legend button (bottom left) explains its shapes and lines.
- **Architecture diagrams:** a small set of generic kinds (person, software system, external system, container / service, component, database / storage, queue / broker, network node) with a technology line (“reverse proxy · nginx”), an optional description and an optional built-in icon (proxy, load balancer, firewall, DNS, CDN, cache, cloud, server, phone, browser). Arrows are solid or dashed and carry a label, protocol and port (“connects (TLS 1.3 · TCP 9099)”); boundaries (a VM, a Docker network) nest.
- **Thread diagrams:** drawn as a tree, with time running left to right. Each thread is a branch (platform, virtual, Swing EDT or pool), and each call is a box on it, in order. An object (an instance of a class, say “ClientHandler · 1 per client”) has a colour, and the threads it starts run inside its dashed lifetime frame. A started thread sits below the thread that starts it, or above it: drag the thread (or one of its boxes) over its parent. Drag a call left or right along its thread line, also back past the box that hands work to it; drag it over another call of the same thread and they swap places. A thread is as long as its rightmost call needs. Drag the Call button onto a thread to add a call there; drag the Thread button onto a box or a thread to start the new thread from it. Three kinds of line join the branches: *start* (`execute`, `submit`, `new Thread`), *hand-off* (a queue, `invokeLater`, a signal) and *stop* (`interrupt()`, `cancel(true)`, `close()`). A branch ends with a reason or runs until the app exits. A call made through a callback is marked *via callback*. Each box has one dot on its right. Where you drop it decides the line: in empty space above or below the box, it starts a new thread there; on a box on another thread, it hands work over; on another thread's line, it stops that thread. While you drag, a label says which one it will be. Select a hand-off and drag one of its ends along the sides of its box; the line follows. One call box starts one thread: to start a second thread from the same method, a copy of the box is added right after it. The thread started last sits nearest its parent. Deleting a call box also deletes the threads it starts, and everything they start in turn. A new thread starts from the middle of its call box; select its start line and drag its dot along the box to move it (the thread follows). In a call's inspector, type its *Class*: an existing class puts the call on that object, a new name makes a new object. *Object* adds a dashed frame and nothing else: drag it under the threads it stands for and size it by its corners (it starts no thread). The layout is automatic and keeps boxes and lines apart. Classes in class diagrams get small tags in the colours of the threads they run on.
- **Linked boxes:** every box is independent, even when another diagram has one of the same name. To make two boxes one, select a box and press *Link* in its inspector: pick a diagram from the project's folders, then the box (or thread object) to link with. If the two differ, you choose whose content stays. Linked class boxes share everything (name, kind, fields, methods); a class box linked with a thread object shares its name. Press *Link* again to unlink: the box keeps what it has and becomes independent. *Existing…* also puts a linked box on the diagram (its relationships come along). Pasting and Java import make independent boxes. A box with a link badge opens another diagram, and ← / → (Alt+←/→) go back and forward. Tick *Draft thread diagram* in the import dialog to also get a draft thread tree from the thread patterns in the code (thread starts, executors, queues, callbacks, stops, shared fields), with a short summary and a “To check” list for anything uncertain. Like the rest of the import, this happens in your browser.
- **Reading someone else's diagram:** each diagram can say in one line what it shows, and mark one box *Start here*. *Scenarios* walk through a diagram one step at a time (← / → to step, Esc to stop). Hover a box, badge or arrow for a short explanation; the legend lists only what the diagram uses.
- **Autosave:** every change is kept in this browser. Browser data can be cleared, so Blueprint reminds you when a project has not been saved to a file for a while.
- **Save to file:** *Save to file* in the diagram menu, or **Ctrl+S**, writes a `.blueprint.json` project file you can keep next to your code. *Open file…* opens one again.
- **Chrome asks once:** after you reopen Blueprint, the first Ctrl+S asks for permission to save to the same file again. Choose **Allow on every visit**, and later saves go straight to the file without asking. This is expected and comes from the browser. In browsers without this feature, Save downloads the file instead.
- **Import and export:** the File menu has two parts. *Import* opens a project file or Java code. *Export* saves this diagram as PNG, SVG or a `.blueprint.json` file.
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
