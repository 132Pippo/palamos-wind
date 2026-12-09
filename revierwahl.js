// Revierauswahl: ein Knopf mit dem gewaehlten Revier, dahinter die Liste mit Favoriten (nur auf diesem Geraet)
const STYLE = `
  .rw-button { font: inherit; font-weight: 600; display: inline-flex; align-items: center; gap: 8px; min-height: 38px; padding: 6px 14px; border-radius: 9px; border: 1px solid #16232e; background: #16232e; color: #fff; cursor: pointer; white-space: nowrap; }
  dialog.rw { border: 1px solid #16232e2e; border-radius: 12px; padding: 10px; width: min(320px, 92vw); color: #16232e; font: 15px/1.4 system-ui, sans-serif; }
  dialog.rw::backdrop { background: #16232e66; }
  .rw-row { display: flex; gap: 6px; margin: 4px 0; }
  .rw-row button { font: inherit; color: inherit; border: 1px solid #16232e2e; border-radius: 9px; background: #fff; min-height: 44px; cursor: pointer; }
  .rw-row .rw-name { flex: 1; text-align: left; padding: 6px 12px; }
  .rw-row .rw-name[aria-current=true] { background: #16232e; color: #fff; font-weight: 600; }
  .rw-row .rw-star { width: 44px; font-size: 20px; }
  .rw-row .rw-star[aria-pressed=true] { color: #d99a00; }
  @media (prefers-color-scheme: dark) {
    .rw-button, .rw-row .rw-name[aria-current=true] { background: #d6e3ee; border-color: #d6e3ee; color: #0a0f14; }
    dialog.rw { background: #11181f; color: #e4ecf2; border-color: #ffffff33; }
    .rw-row button { background: #1b252e; border-color: #ffffff33; }
  }`;

function favourites() {
  try { return JSON.parse(localStorage.getItem('favoriten')) ?? []; } catch { return []; }
}

export function initRevierwahl(container, sites, current, go) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rw-button';
  button.innerHTML = `${current.name} <span aria-hidden="true">▾</span>`;
  button.setAttribute('aria-label', `Revier wählen, jetzt ${current.name}`);
  const dialog = document.createElement('dialog');
  dialog.className = 'rw';
  document.body.appendChild(dialog);

  function fill() {
    const marked = favourites();
    // Favoriten zuerst, sonst in der gewohnten Reihenfolge
    const order = [...sites].sort((a, b) => marked.includes(b.id) - marked.includes(a.id));
    dialog.innerHTML = '';
    for (const site of order) {
      const row = document.createElement('div');
      row.className = 'rw-row';
      row.innerHTML = `<button type="button" class="rw-name" aria-current="${site.id === current.id}">${site.name}</button>`
        + `<button type="button" class="rw-star" aria-pressed="${marked.includes(site.id)}" aria-label="${site.name} als Favorit">${marked.includes(site.id) ? '★' : '☆'}</button>`;
      row.children[0].onclick = () => { dialog.close(); if (site.id !== current.id) go(site); };
      row.children[1].onclick = () => {
        const next = marked.includes(site.id) ? marked.filter((id) => id !== site.id) : [...marked, site.id];
        try { localStorage.setItem('favoriten', JSON.stringify(next)); } catch { /* ohne Speicher keine Favoriten */ }
        fill();
      };
      dialog.appendChild(row);
    }
  }
  button.onclick = () => { fill(); dialog.showModal(); };
  dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };
  document.getElementById('rwVorab')?.remove();      // der Platzhalter aus der Seite weicht dem echten Knopf
  container.appendChild(button);
}
