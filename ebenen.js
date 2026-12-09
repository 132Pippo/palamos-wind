// Knopf "Ebenen" am Kartenrand mit der Liste zum An- und Ausschalten, dazu der Abspielknopf am Zeitregler.
// Die Liste bedient die (ausgeblendeten) Haekchen in den Reitern und zeigt deren Stand.
const $ = (id) => document.getElementById(id);
const available = (el) => el && !el.closest('label')?.hidden;
const tab = (name) => document.querySelector(`#tabs [data-tab="${name}"]`);
const onCurrent = () => tab('current')?.getAttribute('aria-pressed') === 'true' || !$('radarBadge').hidden;

// Windebenen sind nur zu sehen, wenn die Karte den Wind zeigt: sonst erst dorthin wechseln
const wind = (id) => () => {
  if (onCurrent()) { tab('wind').click(); if ($(id).checked) return; }
  $(id).click();
};
const LAYERS = [
  { label: 'Windlinien', on: () => $('wLines').checked && !onCurrent(), show: () => true, toggle: wind('wLines') },
  { label: 'Windfarben', on: () => $('wColors').checked && !onCurrent(), show: () => true, toggle: wind('wColors') },
  { label: 'Unruhe', on: () => $('wTurb').checked && !onCurrent(), show: () => available($('wTurb')), toggle: wind('wTurb') },
  { label: 'Bahn', on: () => $('rShow').checked, show: () => true, toggle: () => $('rShow').click() },
  { label: 'Risikozonen', on: () => $('rShow').checked && $('rZones').checked, show: () => true,
    toggle: () => { if (!$('rShow').checked) { $('rShow').click(); if ($('rZones').checked) return; } $('rZones').click(); } },
  { label: 'Luftbild', on: () => $('sat').checked, show: () => available($('sat')), toggle: () => $('sat').click() },
  { label: 'Straßen', on: () => $('roads').checked, show: () => available($('roads')), toggle: () => $('roads').click() },
  { label: 'Gebiete', on: () => $('areas').checked, show: () => available($('areas')), toggle: () => $('areas').click() },
];

export function initLayers() {
  const box = $('layers');
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.textContent = 'Ebenen';
  const list = document.createElement('div');
  list.className = 'liste';
  box.append(opener, list);
  const open = (yes) => {
    list.hidden = !yes;
    opener.setAttribute('aria-expanded', String(yes));
    opener.setAttribute('aria-pressed', String(yes));
  };
  open(false);
  opener.onclick = () => { open(list.hidden); sync(); };
  addEventListener('pointerdown', (e) => { if (!box.contains(e.target)) open(false); }, true);   // Tipp daneben schliesst
  const buttons = LAYERS.map((layer) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'switch');
    button.textContent = layer.label;
    button.onclick = () => { layer.toggle(); sync(); };
    list.appendChild(button);
    return button;
  });
  function sync() {
    LAYERS.forEach((layer, i) => {
      buttons[i].hidden = !layer.show();
      buttons[i].setAttribute('aria-checked', String(!!layer.on()));
    });
  }
  sync();
  setInterval(sync, 500);          // die Schalter aendern sich auch aus den Reitern und beim Laden

  // Abspielen: Stunde fuer Stunde durch die Vorhersage
  const play = $('wPlay'), slider = $('wSlider');
  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; play.textContent = '▶'; play.setAttribute('aria-label', 'Zeit abspielen'); };
  play.onclick = () => {
    if (timer) return stop();
    play.textContent = '❚❚';
    play.setAttribute('aria-label', 'Anhalten');
    timer = setInterval(() => {
      slider.value = +slider.value >= +slider.max ? slider.min : +slider.value + 1;
      slider.dispatchEvent(new Event('input'));
    }, 800);
    return undefined;
  };
  slider.addEventListener('pointerdown', stop);
}
