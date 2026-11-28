/* ------------------------------------------------------------------------------------------------
   A small confirmation dialog for deleting things. Built with DOM calls and textContent only, so
   names from files can never turn into markup. Escape or Cancel says no; the safe button has focus.
   ------------------------------------------------------------------------------------------------ */

/** built-in icons (inline SVG: the same on every machine, no fonts, no network) */
const ICON = {
  ok: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 8.3l2 2 4-4.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.2 6.3a1.9 1.9 0 113 1.6c-.7.4-1.2.8-1.2 1.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11.6" r=".9" fill="currentColor"/></svg>',
};

/** a short report (e.g. what Java import found) with one or two buttons; resolves with the button's value */
export function reportDialog(o: { title: string; lines: { ok: boolean; text: string }[]; note?: string; ok: string; other?: string }): Promise<'ok' | 'other' | null> {
  return new Promise(resolve => {
    const el = (tag: string, cls?: string, text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const modal = el('div', 'modal confirm'), sheet = el('div', 'sheet small report');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
    const head = el('header'); head.append(el('h2', '', o.title));
    const body = el('div', 'sbody'), list = el('ul', 'rlist');
    for (const l of o.lines) { const li = el('li', l.ok ? 'ok' : 'tocheck'); li.innerHTML = l.ok ? ICON.ok : ICON.check; li.append(el('span', '', l.text)); list.append(li); }
    body.append(list);
    if (o.note) body.append(el('p', 'muted', o.note));
    const foot = el('footer');
    const done = (v: 'ok' | 'other' | null) => { modal.remove(); window.removeEventListener('keydown', key, true); resolve(v); };
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); done(null); } };
    if (o.other) { const b = el('button', 'btn', o.other) as HTMLButtonElement; b.dataset.report = 'other'; b.onclick = () => done('other'); foot.append(b); }
    const ok = el('button', 'btn primary', o.ok) as HTMLButtonElement; ok.dataset.report = 'ok'; ok.onclick = () => done('ok'); foot.append(ok);
    sheet.append(head, body, foot); modal.append(sheet);
    window.addEventListener('keydown', key, true);
    document.body.append(modal); ok.focus();
  });
}

export interface ConfirmOptions { title: string; message: string; detail?: string; ok: string; danger?: boolean }

let openDialog: HTMLElement | null = null;
export const dialogOpen = (): boolean => !!openDialog;

export function confirmDialog(o: ConfirmOptions): Promise<boolean> {
  if (openDialog) openDialog.remove();
  return new Promise(resolve => {
    const el = (tag: string, cls?: string, text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const modal = el('div', 'modal confirm');
    const sheet = el('div', 'sheet small');
    sheet.setAttribute('role', 'alertdialog'); sheet.setAttribute('aria-modal', 'true');
    const head = el('header'), h = el('h2', '', o.title); h.id = 'confirmTitle'; head.append(h);
    const body = el('div', 'sbody'), msg = el('p', '', o.message); msg.id = 'confirmMsg'; body.append(msg);
    if (o.detail) body.append(el('p', 'muted', o.detail));
    sheet.setAttribute('aria-labelledby', 'confirmTitle'); sheet.setAttribute('aria-describedby', 'confirmMsg');
    const foot = el('footer');
    const cancel = el('button', 'btn', 'Cancel') as HTMLButtonElement;
    const ok = el('button', 'btn ' + (o.danger ? 'dangerous' : 'primary'), o.ok) as HTMLButtonElement;
    cancel.dataset.confirm = 'no'; ok.dataset.confirm = 'yes';
    foot.append(cancel, ok);
    sheet.append(head, body, foot); modal.append(sheet);
    const before = document.activeElement as HTMLElement | null;
    const done = (yes: boolean) => {
      modal.remove(); openDialog = null; window.removeEventListener('keydown', onKey, true);
      before?.focus?.();
      resolve(yes);
    };
    const onKey = (ev: KeyboardEvent) => {
      // the dialog owns the keyboard while it is open
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); done(false); return; }
      if (ev.key === 'Tab') { ev.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); }
      ev.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    cancel.onclick = () => done(false);
    ok.onclick = () => done(true);
    modal.addEventListener('pointerdown', ev => { if (ev.target === modal) done(false); });
    document.body.append(modal); openDialog = modal;
    cancel.focus();
  });
}
