// The recording bus for the video button (capture.js capRec; user 2026-11-02: "I need video record button, optimal size to
// post on discord"). Loaded before every other script: whatever any module connects to an AudioContext's speakers
// (the game's PCM worklet, room sounds, music, Steam Audio) is also connected to that context's MediaStreamDestination,
// so a recording hears exactly what plays. A disconnect from the speakers drops the bus link too; disconnect() with no
// argument drops both by itself. Costs nothing while not recording (an unread stream destination).
const RECBUS = {map: new Map()};
(function () {
  if (typeof AudioNode === 'undefined' || typeof AudioDestinationNode === 'undefined') return;
  const C0 = AudioNode.prototype.connect, D0 = AudioNode.prototype.disconnect;
  RECBUS.bus = ctx => {
    let d = RECBUS.map.get(ctx);
    if (!d && ctx.createMediaStreamDestination) { d = ctx.createMediaStreamDestination(); RECBUS.map.set(ctx, d); }
    return d;
  };
  AudioNode.prototype.connect = function (dst, ...rest) {
    const r = C0.call(this, dst, ...rest);
    if (dst instanceof AudioDestinationNode) { try { const b = RECBUS.bus(this.context); if (b) C0.call(this, b, rest[0] || 0); } catch (e) {} }
    return r;
  };
  AudioNode.prototype.disconnect = function (dst, ...rest) {
    const r = D0.call(this, dst, ...rest);
    if (dst instanceof AudioDestinationNode) { try { const b = RECBUS.map.get(this.context); if (b) D0.call(this, b); } catch (e) {} }
    return r;
  };
})();
