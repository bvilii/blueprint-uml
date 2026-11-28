/* ------------------------------------------------------------------------------------------------
   A small confirmation dialog for deleting things. Built with DOM calls and textContent only, so
   names from files can never turn into markup. Escape or Cancel says no; the safe button has focus.
   ------------------------------------------------------------------------------------------------ */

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
