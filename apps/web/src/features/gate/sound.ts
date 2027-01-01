let audio: AudioContext | null = null;

/** Must first run on a tap: phones keep sound off until then. */
export function unlockSound(): void {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    /* no sound on this device */
  }
}

/** One high note: come in. Two low notes: stop. Audible without looking at the screen. */
export function playResult(ok: boolean): void {
  if (!audio || audio.state !== 'running') return;
  for (const [at, hz] of ok
    ? [[0, 1046]]
    : [
        [0, 220],
        [0.18, 196],
      ]) {
    const t = audio.currentTime + at!;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = hz!;
    tone.type = ok ? 'sine' : 'square';
    gain.gain.setValueAtTime(ok ? 0.25 : 0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    tone.connect(gain).connect(audio.destination);
    tone.start(t);
    tone.stop(t + 0.16);
  }
}
