// NOT THE GAME: movies in the headset (from the Quest v6 build's questvr.js, 2026-10-26; user 2026-11-25: "take our
// latest developments for the VR mode ... integrate into the VR mode ... for the latest PC build"). The game's movies
// (gamevm.js gvmMovie: a <video>), the Capcom still, their subtitle canvases (z 61 / 62) and the loading lines
// (gvmLoadText) are page overlays, which an immersive session never shows: the headset saw black through every movie.
// qvMovie (called from xr.js xrHud while the session runs) draws them onto the HUD panel, fitted like object-fit: contain,
// at up to 30 updates a second. A/B/X/Y skips a movie (as Space / Enter / click on the page). Only while in VR: the flat
// game never calls it. Quest's own "skip movies" worker switch is not taken (the PC plays every movie).
(function () {
  const QV = {t: 0, drew: false, pads: {}};
  window.QV = QV;

  function overlays() {
    const L = [];
    if (typeof GVM !== 'undefined' && GVM.movie && GVM.movie.isConnected) L.push(GVM.movie);
    if (typeof LOAD_TEXT !== 'undefined' && LOAD_TEXT.c && LOAD_TEXT.c.isConnected) L.push(LOAD_TEXT.c);
    if (!L.length) return L;
    for (const c of document.querySelectorAll('body > canvas')) if (c.style.zIndex === '61' || c.style.zIndex === '62') L.push(c);
    return L.sort((a, b) => (+a.style.zIndex || 0) - (+b.style.zIndex || 0));
  }

  // A/B/X/Y (xr-standard buttons 4 and 5) pressed: the movie ends as on Space
  function skipPressed() {
    const s = typeof renderer !== 'undefined' && renderer.xr && renderer.xr.getSession && renderer.xr.getSession();
    if (!s) return false;
    let hit = false;
    for (const src of s.inputSources) {
      const g = src.gamepad; if (!g) continue;
      const on = [4, 5].some(i => g.buttons[i] && g.buttons[i].pressed), k = src.handedness;
      if (on && !QV.pads[k]) hit = true;
      QV.pads[k] = on;
    }
    return hit;
  }

  // xr.js xrHud: true = the panel shows the page's movie overlays this frame (the normal 2D layer waits)
  window.qvMovie = function (H, now) {
    const L = overlays();
    if (!L.length) {
      if (QV.drew) { QV.drew = false; H.src = null; }               // the 2D layer redraws at once
      for (const k in QV.pads) QV.pads[k] = false;
      return false;
    }
    if (GVM.movieEnd && L[0] === GVM.movie && skipPressed()) GVM.movieEnd();
    H.fade.material.opacity = 1; H.fade.visible = true;
    H.panel.visible = true; H.empty = false;
    if (QV.drew && now - QV.t < 33) return true;
    QV.drew = true; QV.t = now; H.src = null;
    const g = H.g; g.clearRect(0, 0, 640, 480); g.imageSmoothingEnabled = true;
    for (const el of L) {
      const w = el.videoWidth || el.width, h = el.videoHeight || el.height;
      let a = 1, bg = '';
      try { const cs = getComputedStyle(el); a = +cs.opacity; bg = cs.backgroundColor; } catch (e) {}
      if (!(a > 0.002)) continue;
      g.globalAlpha = a;
      if (bg && !/transparent|rgba\([^)]*,\s*0\)/.test(bg)) { g.fillStyle = bg; g.fillRect(0, 0, 640, 480); }
      if (w && h && (!el.readyState || el.readyState >= 2)) {
        const k = Math.min(640 / w, 480 / h), dw = w * k, dh = h * k;
        g.imageSmoothingEnabled = el.tagName === 'VIDEO';
        try { g.drawImage(el, (640 - dw) / 2, (480 - dh) / 2, dw, dh); } catch (e) {}
      }
    }
    g.globalAlpha = 1;
    H.tex.needsUpdate = true;
    return true;
  };
})();
