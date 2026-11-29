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

/** one way out of a choice dialog; the first is the default (it has focus, Enter picks it) */
export interface Choice { id: string; label: string; primary?: boolean; danger?: boolean }
/** a choice between two versions of something (a merge conflict): 'a' is picked unless the user switches */
export interface PickRow { key: string; label: string; a: string; b: string }
export interface ChoiceOptions {
  title: string; message: string; detail?: string; choices: Choice[];
  /** a text field (e.g. a new name); its value comes back with the choice */
  input?: { label: string; value: string; placeholder?: string; required?: string[] };
  /** rows of two versions to pick from */
  picks?: { a: string; b: string; rows: PickRow[] };
}
export interface ChoiceResult { id: string; value: string; picks: Record<string, 'a' | 'b'> }

/**
 * A dialog with a few named buttons (and optionally a text field or a list of "which version?" rows).
 * Escape or Cancel resolves with null. Built with textContent only.
 */
export function choiceDialog(o: ChoiceOptions): Promise<ChoiceResult | null> {
  if (openDialog) openDialog.remove();
  return new Promise(resolve => {
    const el = (tag: string, cls?: string, text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const modal = el('div', 'modal confirm'), sheet = el('div', 'sheet small choice');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
    const head = el('header'), h = el('h2', '', o.title); h.id = 'choiceTitle'; head.append(h);
    sheet.setAttribute('aria-labelledby', 'choiceTitle');
    const body = el('div', 'sbody'); body.append(el('p', '', o.message));
    if (o.detail) body.append(el('p', 'muted', o.detail));
    let input: HTMLInputElement | null = null;
    const picks: Record<string, 'a' | 'b'> = {};
    if (o.input) {
      const lab = el('label', 'fld'); lab.append(el('span', '', o.input.label));
      input = el('input', 'in') as HTMLInputElement; input.id = 'choiceInput'; input.spellcheck = false; input.value = o.input.value;
      if (o.input.placeholder) input.placeholder = o.input.placeholder;
      lab.append(input); body.append(lab);
    }
    if (o.picks?.rows.length) {
      const tbl = el('div', 'picks');
      const hd = el('div', 'pickrow head'); hd.append(el('span', '', ''), el('span', '', o.picks.a), el('span', '', o.picks.b)); tbl.append(hd);
      o.picks.rows.forEach((r, i) => {
        picks[r.key] = 'a';
        const row = el('div', 'pickrow'); row.append(el('span', 'muted', r.label));
        for (const side of ['a', 'b'] as const) {
          const lab = el('label', 'pick'), rb = el('input') as HTMLInputElement;
          rb.type = 'radio'; rb.name = 'pick' + i; rb.checked = side === 'a'; rb.dataset.pick = r.key + ':' + side;
          rb.onchange = () => { if (rb.checked) picks[r.key] = side; };
          lab.append(rb, el('code', '', side === 'a' ? r.a : r.b)); row.append(lab);
        }
        tbl.append(row);
      });
      body.append(tbl);
    }
    const err = el('p', 'err'); err.hidden = true; body.append(err);
    const foot = el('footer');
    const cancel = el('button', 'btn', 'Cancel') as HTMLButtonElement; cancel.dataset.choice = 'cancel';
    foot.append(cancel);
    const buttons = o.choices.map(c => { const b = el('button', 'btn' + (c.danger ? ' dangerous' : c.primary ? ' primary' : ''), c.label) as HTMLButtonElement; b.dataset.choice = c.id; return b; });
    foot.append(...[...buttons].reverse());
    sheet.append(head, body, foot); modal.append(sheet);
    const before = document.activeElement as HTMLElement | null;
    const done = (r: ChoiceResult | null) => { modal.remove(); openDialog = null; window.removeEventListener('keydown', onKey, true); before?.focus?.(); resolve(r); };
    const pick = (c: Choice) => {
      const value = input ? input.value.trim() : '';
      if (input && c.id !== 'cancel') {
        const bad = !value ? 'Type a name first.' : o.input!.required?.includes(value) ? 'That one is taken: type a different one.' : '';
        if (bad) { err.textContent = bad; err.hidden = false; input.focus(); return; }
      }
      done({ id: c.id, value, picks });
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); done(null); return; }
      if (ev.key === 'Enter' && (document.activeElement === input || !(document.activeElement instanceof HTMLButtonElement))) { ev.preventDefault(); ev.stopImmediatePropagation(); pick(o.choices[0]); return; }
      if (ev.key === 'Tab') {
        const f = [...(input ? [input] : []), ...sheet.querySelectorAll<HTMLElement>('input[type=radio]'), ...foot.querySelectorAll<HTMLElement>('button')];
        const i = f.indexOf(document.activeElement as HTMLElement);
        ev.preventDefault(); f[(i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
      ev.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    cancel.onclick = () => done(null);
    buttons.forEach((b, i) => { b.onclick = () => pick(o.choices[i]); });
    modal.addEventListener('pointerdown', ev => { if (ev.target === modal) done(null); });
    document.body.append(modal); openDialog = modal;
    if (input) { input.focus(); input.select(); } else buttons[0]?.focus();
  });
}
