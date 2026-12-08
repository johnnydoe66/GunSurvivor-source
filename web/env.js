// Environment: the scene background as a plain colour, an image (equirectangular panorama as a skybox) or an HDRI
// (.hdr, Radiance RGBE, through three's RGBELoader). The colour and the mode are remembered (localStorage); a picked
// image lives only for the session - the browser gives the page no path to reopen it. Game mode's door scene forces
// black for as long as it runs (envBlack), then the choice comes back.
// A room (or cutscene) shown in the viewer gets the game's black too while the environment is still the untouched
// default colour (BUGS 10, F/000): the game fills the frame buffer with black every frame (DRAWENV rgb 0,0,0 in every
// state checked, the frame's empty pixels measure 0,0,0), and where a room has no polygon - F/000's ceiling between the
// beams - that black is what shows. The lamp quads there are opaque with near-black corners (CLUT word 0x0001 / 0x0400),
// round soft glows on the game's black, black-edged squares on the viewer's grey.
'use strict';
const ENV = {mode: 'colour', colour: '#1b1d22', tex: null, name: '', black: false, picked: false};

const envRoomShown = () => typeof cur !== 'undefined' && !!cur && cur.kind === 'cat' && !!cur.d && /^(ROOM|CUT)_/.test(cur.d.id);
function envApply() {
  if (ENV.black || (ENV.mode === 'colour' && !ENV.picked && envRoomShown())) { scene.background = new THREE.Color(0x000000); return; }
  if (ENV.mode !== 'colour' && ENV.tex) scene.background = ENV.tex;
  else scene.background = new THREE.Color(ENV.colour);
}
function envBlack(on) { if (ENV.black !== on) { ENV.black = on; envApply(); } }
function envSave() { ENV.picked = true; try { localStorage.setItem('reTyrantEnv', JSON.stringify({mode: ENV.mode, colour: ENV.colour})); } catch (e) {} }

function envFile(f) {
  if (!f) return;
  const url = URL.createObjectURL(f), hdr = /\.hdr$/i.test(f.name);
  const done = t => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    if (ENV.tex) ENV.tex.dispose();
    ENV.tex = t; ENV.name = f.name; ENV.mode = hdr ? 'hdri' : 'image';
    URL.revokeObjectURL(url); envUi(); envApply(); envSave();
  };
  const fail = () => { URL.revokeObjectURL(url); alert('could not read ' + f.name); };
  if (hdr) {
    if (!THREE.RGBELoader) { fail(); return; }
    new THREE.RGBELoader().setDataType(THREE.UnsignedByteType).load(url, t => {
      // r128: an RGBE texture needs decoding to show as a background; PMREM does it and gives a proper skybox
      const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromEquirectangular(t);
      t.dispose(); pm.dispose(); done(rt.texture);
    }, undefined, fail);
  } else new THREE.TextureLoader().load(url, t => { t.encoding = THREE.sRGBEncoding; done(t); }, undefined, fail);
}

function envUi() {
  const m = document.getElementById('envMode'), c = document.getElementById('envColour'), n = document.getElementById('envName');
  if (!m) return;
  m.value = ENV.mode; c.value = ENV.colour; c.style.display = ENV.mode === 'colour' ? '' : 'none';
  n.textContent = ENV.mode === 'colour' ? '' : ENV.tex ? ENV.name : '(pick a file)';
}

(function envInit() {
  try { const s = JSON.parse(localStorage.getItem('reTyrantEnv') || 'null'); if (s) { ENV.colour = s.colour || ENV.colour; ENV.picked = true; } } catch (e) {}
  const m = document.getElementById('envMode'), c = document.getElementById('envColour'), f = document.getElementById('envFile');
  if (!m) return;
  m.onchange = () => {
    ENV.mode = m.value;
    if (ENV.mode !== 'colour' && (!ENV.tex || (ENV.mode === 'hdri') !== /\.hdr$/i.test(ENV.name))) { f.accept = ENV.mode === 'hdri' ? '.hdr' : 'image/*'; f.click(); }
    envUi(); envApply(); envSave();
  };
  c.oninput = () => { ENV.colour = c.value; ENV.mode = 'colour'; envUi(); envApply(); envSave(); };
  f.onchange = () => { envFile(f.files[0]); f.value = ''; };
  // drop an image or .hdr anywhere on the view
  renderer.domElement.addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) e.preventDefault(); });
  renderer.domElement.addEventListener('drop', e => {
    const x = [...e.dataTransfer.files].find(x => /\.(hdr|png|jpe?g|webp)$/i.test(x.name));
    if (x) { e.preventDefault(); envFile(x); }
  });
  envUi(); envApply();
})();
