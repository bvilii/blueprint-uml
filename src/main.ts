import './styles/app.css';
import './styles/additions.css';
import './styles/sidebar.css';
import './styles/guide.css';
import fontCss from './styles/fonts.css?inline';
import { clearMeasureCache } from './core/measure';
import { ETYPES } from './core/vocab';
import { hooks, fitView, renderNow } from './editor/canvas';
import { buildInspector, initInspector } from './editor/inspector';
import { closeImport, importHooks, importOpen, initImport } from './editor/importJava';
import { closeMenus, initMenus, toggleZen, updateEdgeBtn, updateGroupToggle, updateRouteBtn } from './editor/menus';
import { initPointer, ui } from './editor/pointer';
import * as session from './editor/session';
import { initSidebar } from './editor/sidebar';
import { addFrame, addNote, addParticipant, deleteSeq, initSeq } from './editor/seq';
import { seqHooks, treeHooks } from './editor/canvas';
import { addBranch, addObject, deleteTree, initThreadEdit } from './editor/threadEdit';
import { applyType, initLegend } from './editor/legend';
import { afterRender, guideHooks, initGuide, projectOpened } from './editor/guide';
import { S, initRefs } from './editor/state';
import * as linking from './editor/linking';
import { SVG_CSS } from './core/render';
import { prefs } from './store/kv';
import { CLASS_KINDS } from './model/types';

/* Start-up: styles and fonts, wiring between the modules, then the last open project. */

// the embedded fonts live in their own <style> so PNG and SVG exports can carry them along
const fontStyle = document.createElement('style'); fontStyle.id = 'fontcss'; fontStyle.textContent = fontCss; document.head.appendChild(fontStyle);
const svgStyle = document.createElement('style'); svgStyle.textContent = SVG_CSS; document.head.appendChild(svgStyle);

const theme = prefs.get('theme'); if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
const em = prefs.get('edge'); if (em && em in ETYPES && em !== 'note') S.edgeMode = em as typeof S.edgeMode;

initRefs();
Object.assign(hooks, {
  allElements: () => session.currentProject().elements.map(e => ({ id: e.id, name: e.name, kind: e.kind })),
  threads: () => session.currentProject().threads.map(t => ({ id: t.id, name: t.name, color: t.color })),
  elements: () => session.currentProject().elements.filter(e => (CLASS_KINDS as string[]).includes(e.kind)).map(e => ({ id: e.id, name: e.name })),
  buildInspector, scheduleSave: session.scheduleSave, updateRouteBtn, updateEdgeBtn, updateGroupToggle, persistView: session.persistViewSoon,
});
Object.assign(ui, { closeMenus, closeImport, importOpen, toggleZen, saveToFile: () => void session.saveToFile() });
Object.assign(importHooks, { openNewDiagram: session.addDiagramFromDoc, openJsonFile: session.openJsonFile, addDraft: session.addDraftDiagram, open: (id: string) => session.openDiagram(id) });

initPointer();
initInspector();
initImport();
initMenus();
initSidebar();
initSeq();
initThreadEdit();
Object.assign(treeHooks, { add: (k: string) => (k === 'tobject' ? addObject() : k === 'thread' || k === 'lane' ? addBranch() : undefined), del: deleteTree });
Object.assign(seqHooks, { add: (k: string) => (k === 'participant' ? addParticipant() : k === 'note' ? addNote() : addFrame(k as 'alt')), del: deleteSeq });
initLegend();
session.treeHooks.applyType = applyType;
session.treeHooks.projectOpened = () => { projectOpened(); linking.syncDupBar(); };
Object.assign(guideHooks, { project: () => session.currentProject(), openDiagram: (id: string) => void session.openDiagram(id) });
hooks.afterRender = () => { afterRender(); linking.syncDetails(); };
initGuide();
// Phase 5: links between diagrams, back and forward
Object.assign(hooks, { project: () => session.currentProject(), openLink: (did: string, el?: string) => void session.followLink(did, el), projectSnap: session.projectSnap, restoreProject: session.restoreProject });
// linking: one element wherever it is shown
Object.assign(hooks, {
  boxMenu: linking.boxMenu, gotoMenu: linking.gotoMenu,
  nameCommitted: (id: string, before: string) => void linking.nameCommitted(id, before),
  mergeDuplicate: (id: string) => void linking.mergeDuplicate(id),
});
linking.initLinking();
// any change to the project (undo of a merge included) can add or end a duplicate name
{ const tree = session.treeHooks.changed; session.treeHooks.changed = () => { tree(); linking.syncDupBar(); }; }
document.getElementById('navBack')!.addEventListener('click', () => void session.goBack());
document.getElementById('navFwd')!.addEventListener('click', () => void session.goForward());
window.addEventListener('keydown', ev => {
  if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
  if (ev.key === 'ArrowLeft') { ev.preventDefault(); void session.goBack(); }
  else if (ev.key === 'ArrowRight') { ev.preventDefault(); void session.goForward(); }
});
updateEdgeBtn();

session.boot().then(() => {
  session.setSave('', 'Saved', '');
  // widths measured before the web fonts arrived are discarded and the diagram redrawn
  document.fonts?.ready.then(() => { clearMeasureCache(); renderNow(); if (!S.doc?.view) fitView(); });
  (window as any).__blueprintReady = true;
});
