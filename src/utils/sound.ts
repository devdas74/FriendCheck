let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioContext) {
      sharedAudioContext = new Ctx();
    }
    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume();
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function playTone(kind: 'correct' | 'wrong' | 'finish', muted: boolean): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  const triggerNote = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + startOffset);
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  if (kind === 'correct') {
    triggerNote(523.25, 0, 0.14, 0.06);
    triggerNote(659.25, 0.08, 0.18, 0.055);
  } else if (kind === 'wrong') {
    triggerNote(260, 0, 0.16, 0.05);
    triggerNote(220, 0.09, 0.2, 0.045);
  } else {
    triggerNote(523.25, 0, 0.16, 0.055);
    triggerNote(659.25, 0.1, 0.16, 0.055);
    triggerNote(783.99, 0.2, 0.28, 0.065);
  }
}
