// Knoepfe am Kartenrand zum An- und Ausschalten der Ebenen, dazu der Abspielknopf am Zeitregler.
// Die Knoepfe bedienen die vorhandenen Schalter in den Reitern und zeigen deren Stand.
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
  { label: 'Linien', on: () => $('wLines').checked && !onCurrent(), show: () => true, toggle: wind('wLines') },
  { label: 'Farben', on: () => $('wColors').checked && !onCurrent(), show: () => true, toggle: wind('wColors') },
  { label: 'Unruhe', on: () => $('wTurb').checked && !onCurrent(), show: () => available($('wTurb')), toggle: wind('wTurb') },
  { label: 'Strom', on: onCurrent, show: () => !$('tabCurrent').hidden, toggle: () => (onCurrent() ? tab('wind') : tab('current')).click() },
  { label: 'Bahn', on: () => $('rShow').checked, show: () => true, toggle: () => $('rShow').click() },
  { label: 'Gebiete', on: () => $('areas').checked, show: () => available($('areas')), toggle: () => $('areas').click() },
];

export function initLayers() {
  const box = $('layers');
  const buttons = LAYERS.map((layer) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = layer.label;
    button.onclick = () => { layer.toggle(); sync(); };
    box.appendChild(button);
    return button;
  });
  function sync() {
    LAYERS.forEach((layer, i) => {
      buttons[i].hidden = !layer.show();
      buttons[i].setAttribute('aria-pressed', String(!!layer.on()));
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
