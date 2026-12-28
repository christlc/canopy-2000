/**
 * Lightweight, zero-asset Web Audio API synthesizer for tactile SimCity 2000-style
 * interaction feedback (placement clicks, zone chimes, tram bells, bulldoze thuds).
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private getCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak: number = 0.08,
    delay: number = 0,
    endFreq?: number
  ): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playPlace(): void {
    this.tone(420, 0.08, 'triangle', 0.07, 0, 560);
  }

  public playZoneStamp(): void {
    this.tone(523.25, 0.11, 'sine', 0.06, 0);
    this.tone(659.25, 0.14, 'sine', 0.06, 0.055);
  }

  public playTransitBell(): void {
    this.tone(659.25, 0.16, 'sine', 0.07, 0);
    this.tone(830.61, 0.22, 'sine', 0.07, 0.07);
  }

  public playBulldoze(): void {
    this.tone(150, 0.14, 'sawtooth', 0.06, 0, 62);
  }

  public playError(): void {
    this.tone(210, 0.12, 'triangle', 0.06, 0, 145);
  }

  public playAlert(): void {
    this.tone(587.33, 0.12, 'sine', 0.055, 0);
    this.tone(440, 0.18, 'sine', 0.05, 0.09);
  }
}

export const soundEngine = new SoundEngine();
