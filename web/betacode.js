// Beta content: the demo disc's own stage / enemy code, one F10 option per module that differs from retail (default off).
// The worker side is betacode_w.js (+ betacode_data.js, made by GunSurvivor-App/tools/beta_patch/betarelink.py); what
// differs per module is in GunSurvivor-App/research/BETA_CODE_RELINK.md. Each option is a checkbox added next to the
// other Beta content controls (settings.js lists rows by control id), kept in localStorage under its id and sent to the
// worker as {type: 'betaCode', key, on}; gamevm.js puts betaCodeOn() in the start message. Loaded before settings.js.
(function () {
  const L = [
    ['S5', 'betaS5', 'beta 5: Mountain Road stage code',
      'Beta content (the demo disc\'s stage 5 code, 5/0 Mountain Road): the fog starts farther away (6500 instead of 5500) and ' +
      'ends farther away (8500 instead of 7500), and the door to 2/0 plays door animation 1 instead of 0 (INFERRED: both discs ' +
      'list the door animations in the same order, since their camera records are the same). Kept retail: three status bytes ' +
      'that retail added to the room setup are still cleared. Takes effect at the next load of stage 5. Off = the game'],
    ['S6', 'betaS6', 'beta 6: Coastline stage code',
      'Beta content (the demo disc\'s stage 6 code, 6/0 Coastline): the opening scene runs as the demo has it: one 419-frame ' +
      'wait and no pad rumble (retail rumbles through 310 + 107 frames), and the player is not placed again at its end (the ' +
      'arrival point already puts the player there). The fog ends at 8500 instead of 9500. The door to 2/0 plays door ' +
      'animation 1 instead of 0 (INFERRED, as in stage 5). The room setup hands the engine a table (0x800B4024) with the ' +
      'demo\'s numbers in one entry (what those numbers mean was not read). Takes effect at the next load of stage 6. Off = the game'],
    ['E1C', 'betaE1C', 'beta enemy E1C: leaping pack hunter',
      'Beta content (the demo disc\'s enemy record 0x1C, the leaping pack hunter of stages 1, 2, 4 and 16; which creature it is ' +
      'is not confirmed): 16 of its 34 changed functions run as the demo has them and 8 more get the demo\'s numbers. Measured ' +
      'differences: Attack B reaches 2800 instead of 2600; the hop moves 400 a step instead of 90 (INFERRED from the notes\' hop speed 90); two numbers in the combat ' +
      'loop are 2 and 341 instead of 1 and 161, and one in the flinch from behind is 1 instead of 2 (what they do was not ' +
      'read); in 16/9 the hunter placed after story bit 0x45 stands at X -2112 facing 1340 instead of 2662 facing 1024, and ' +
      'the demo sets bit 0x45 when it places it, while its leap landing sets no bit and starts no event (retail does both on ' +
      'landing); the side-step timer after an attack is not random (INFERRED: retail\'s random call ' +
      'there is not in the demo\'s code). Spawn ids keep retail\'s numbers (the two discs number the rooms\' ' +
      'spawns differently). Kept retail (they do not fit or read data retail does not have): the stuck test, the turn in ' +
      'place, the attack chooser, the landing, the 180-degree turn, the knock-back, the 1/3 room hook and three more. ' +
      'Takes effect at once, in either enemy bank. Off = the game'],
    ['E1E', 'betaE1E', 'beta enemy E1E: ranged pack enemy',
      'Beta content (the demo disc\'s enemy record 0x1E, the respawning pack enemy with the ranged attack of stages 5, 10, 14 ' +
      'and 17; which creature it is is not confirmed): 20 of its 42 changed functions run as the demo has them and 9 more ' +
      'get the demo\'s numbers. Measured differences: close-in and side-step reach 2300 / 2101 instead of 2200 / 2001; flank ' +
      'steering under 4600 instead of 4400; the player-dead approach under 2500 instead of 3000; side offsets 950 instead of ' +
      '600; several move steps are -120 / -60 / -40 / -240 / -20 instead of -160 / -80 / -160 / -100 / -80 (INFERRED: speeds); ' +
      'two numbers of the shot sprite are 1120 / 20 instead of 1248 / -32; the swooping variant\'s orbit radius ' +
      'starts at 1000 instead of 3000 (INFERRED from the notes); state 8 runs the ' +
      'recover state as state 9 does (retail added its own state 8); the idle / placement state has none of retail\'s story ' +
      'checks (flags 0x74 and 0xAC: the hidden 17/0 guard and the flag-0xAC walk-out are not held back). Kept retail (they do ' +
      'not fit or read data retail does not have): chase, recover, the respawn manager, the stage 5 swoop, the wall crossing ' +
      'test and eight more. Takes effect at once, in either enemy bank. Off = the game'],
  ];
  const get = id => { try { return localStorage.getItem(id) === '1'; } catch (e) { return false; } };
  window.BETACODE_ROWS = L.map(([, id, label]) => [id, label]);
  window.betaCodeOn = () => { const o = {}; for (const [k, id] of L) o[k] = get(id); return o; };
  const host = document.getElementById('betaDocs');
  const at = host && host.closest('label');
  if (!at) return;
  let after = at;
  for (const [k, id, label, tip] of L) {
    const lab = document.createElement('label'); lab.title = tip;
    const c = document.createElement('input'); c.type = 'checkbox'; c.id = id; c.checked = get(id);
    c.onchange = () => {
      try { localStorage.setItem(id, c.checked ? '1' : '0'); } catch (e) {}
      if (typeof GVM !== 'undefined' && GVM.worker) GVM.worker.postMessage({type: 'betaCode', key: k, on: c.checked});
    };
    lab.appendChild(c); lab.appendChild(document.createTextNode(' Beta content: ' + label));
    after.after(lab); after = lab;
  }
})();
