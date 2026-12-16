// Quiet, locally synthesized chord beds. Only created after an explicit click.
export function ambience() {
  const ctx = new AudioContext(),
    out = ctx.createGain();
  out.gain.value = 0.45;
  out.connect(ctx.destination);
  const scales = [
    [146.83, 220, 293.66, 440],
    [110, 164.81, 220, 329.63],
    [130.81, 196, 261.63, 329.63],
    [146.83, 220, 329.63, 392],
  ];
  let timer = 0,
    track: GainNode | undefined;
  function play(wing: number) {
    clearInterval(timer);
    track?.gain.setTargetAtTime(0, ctx.currentTime, 0.22);
    const channel = ctx.createGain();
    track = channel;
    channel.connect(out);
    function phrase() {
      if (document.hidden) return;
      scales[wing + 1]!.forEach((freq, i) => {
        const tone = ctx.createOscillator(),
          gain = ctx.createGain(),
          start = ctx.currentTime + i * 0.54;
        tone.frequency.value = freq;
        tone.type = i === 2 ? 'triangle' : 'sine';
        gain.gain.setValueAtTime(0.00001, start);
        gain.gain.exponentialRampToValueAtTime(0.052 / (i + 1), start + 0.68 + i * 0.17);
        gain.gain.exponentialRampToValueAtTime(0.00001, start + 9);
        tone.connect(gain).connect(channel);
        tone.start(start);
        tone.stop(start + 9.1);
      });
    }
    phrase();
    timer = window.setInterval(phrase, 7600);
  }
  const visibility = () => {
    void (document.hidden ? ctx.suspend() : ctx.resume());
  };
  document.addEventListener('visibilitychange', visibility);
  visibility();
  return {
    play,
    stop() {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      void ctx.close();
    },
  };
}
