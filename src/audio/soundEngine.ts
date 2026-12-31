import type { ClimateEventType } from '../sim/types';

export interface AmbienceState {
  activeEvent: ClimateEventType;
  rainfallMmHr: number;
  population: number;
  paused: boolean;
}

/**
 * Lightweight, zero-asset Web Audio API synthesizer for tactile SimCity 2000-style
 * interaction feedback plus subtle procedural city breeze, rain, and storm ambience.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private unlocked = false;

  // Procedural ambient soundscape nodes (created lazily after first user gesture)
  private ambientReady = false;
  private cityGain: GainNode | null = null;
  private cityFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private lastThunderMs = 0;
  private lastAmbience: AmbienceState = {
    activeEvent: 'clear',
    rainfallMmHr: 0,
    population: 0,
    paused: true,
  };

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyAmbienceGains();
  }

  /** Call on first user pointer/key gesture to safely unlock Web Audio without autoplay warnings. */
  public unlock(): void {
    this.unlocked = true;
    if (!this.muted) {
      this.ensureAmbienceNodes();
      this.applyAmbienceGains();
    }
  }

  private getCtx(requireUnlocked: boolean = false): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (requireUnlocked && !this.unlocked) return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number = 3): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Paul Kellet's warm pink-noise filter approximation
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private ensureAmbienceNodes(): void {
    if (this.ambientReady) return;
    const ctx = this.getCtx(true);
    if (!ctx) return;
    try {
      const noiseBuf = this.createPinkNoiseBuffer(ctx, 3);

      // 1. Subtle warm city murmur / garden breeze bed
      const citySrc = ctx.createBufferSource();
      citySrc.buffer = noiseBuf;
      citySrc.loop = true;
      const cityFilter = ctx.createBiquadFilter();
      cityFilter.type = 'lowpass';
      cityFilter.frequency.value = 340;
      const cityGain = ctx.createGain();
      cityGain.gain.value = 0.0001;
      citySrc.connect(cityFilter);
      cityFilter.connect(cityGain);
      cityGain.connect(ctx.destination);
      citySrc.start();

      // 2. Rain patter band-pass bed (spring drizzle -> cloudburst downpour)
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1150;
      rainFilter.Q.value = 0.7;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0.0001;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(ctx.destination);
      rainSrc.start();

      // 3. Low coastal storm wind bed
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 190;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.0001;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ctx.destination);
      windSrc.start();

      this.cityFilter = cityFilter;
      this.cityGain = cityGain;
      this.rainFilter = rainFilter;
      this.rainGain = rainGain;
      this.windGain = windGain;
      this.ambientReady = true;
    } catch {
      // Gracefully ignore restricted audio contexts (headless tests / locked browsers)
    }
  }

  private playDistantThunder(): void {
    const ctx = this.getCtx(true);
    if (!ctx) return;
    try {
      const buf = this.createPinkNoiseBuffer(ctx, 1.8);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 125;
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.055, now + 0.25);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 1.8);
    } catch {
      // ignore
    }
  }

  private applyAmbienceGains(): void {
    if (!this.ambientReady || !this.ctx || !this.cityGain || !this.rainGain || !this.windGain) return;
    const now = this.ctx.currentTime;
    const hidden = typeof document !== 'undefined' && document.hidden;
    const silent = this.muted || this.lastAmbience.paused || hidden;

    if (silent) {
      this.cityGain.gain.setTargetAtTime(0.0001, now, 0.2);
      this.rainGain.gain.setTargetAtTime(0.0001, now, 0.2);
      this.windGain.gain.setTargetAtTime(0.0001, now, 0.2);
      return;
    }

    const { activeEvent, rainfallMmHr, population } = this.lastAmbience;
    const popScale = Math.min(1, population / 1500);
    const cityTarget = 0.007 + popScale * 0.011;
    const isCloudburst = activeEvent === 'cloudburst';
    const isSurge = activeEvent === 'storm_surge';
    const isDrizzle = !isCloudburst && !isSurge && rainfallMmHr > 0;

    const rainTarget = isCloudburst ? 0.036 : isSurge ? 0.028 : isDrizzle ? 0.014 : 0.0001;
    const windTarget = isSurge ? 0.03 : isCloudburst ? 0.018 : 0.0001;

    this.cityFilter?.frequency.setTargetAtTime(280 + popScale * 180, now, 0.5);
    this.rainFilter?.frequency.setTargetAtTime(isCloudburst ? 1350 : 980, now, 0.4);
    this.cityGain.gain.setTargetAtTime(cityTarget, now, 0.4);
    this.rainGain.gain.setTargetAtTime(rainTarget, now, 0.35);
    this.windGain.gain.setTargetAtTime(windTarget, now, 0.45);

    if (isCloudburst) {
      const nowMs = Date.now();
      if (nowMs - this.lastThunderMs > 14000) {
        this.lastThunderMs = nowMs;
        this.playDistantThunder();
      }
    }
  }

  public updateAmbience(state: AmbienceState): void {
    this.lastAmbience = state;
    if (!this.muted && this.unlocked && !state.paused) {
      this.ensureAmbienceNodes();
    }
    this.applyAmbienceGains();
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak: number = 0.08,
    delay: number = 0,
    endFreq?: number
  ): void {
    this.unlocked = true;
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
