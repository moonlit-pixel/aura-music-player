import { Platform } from "obsidian";
import type AuraPlugin from "./main";
import { BANDS } from "./logic";

/**
 * Optional Web Audio processing and crossfade around the plugin's single player element.
 * While effects and the visualizer are off, nothing here touches playback.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private pre: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private limiter: DynamicsCompressorNode | null = null;
  private tail: HTMLAudioElement | null = null;
  private timer: number | null = null;
  private moving = false;
  /** Blob URL still in use by the fading song. */
  held = "";

  constructor(private p: AuraPlugin) {}

  get supported() { return typeof AudioContext !== "undefined"; }
  /** Web Audio is silent for Obsidian's file URLs, so processed songs are loaded as blobs. */
  get needsBlob() {
    const o = this.p.data.x.options;
    return this.ctx !== null || (this.supported && (o.effects || o.visualizer !== "off"));
  }

  /** Builds or re-wires the graph. Call after a setting changes and when playback starts. */
  apply() {
    if (!this.needsBlob) return;
    const audio = this.p.audio;
    // never route a file URL into Web Audio: it would mute the player
    if (!this.ctx) {
      if (!audio.src.startsWith("blob:")) return;
      try {
        this.ctx = new AudioContext();
        this.source = this.ctx.createMediaElementSource(audio);
        this.pre = this.ctx.createGain();
        this.filters = BANDS.map((frequency, i) => {
          const f = (this.ctx as AudioContext).createBiquadFilter();
          f.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
          f.frequency.value = frequency;
          f.Q.value = 1.4;
          return f;
        });
        this.limiter = this.ctx.createDynamicsCompressor();
        this.limiter.threshold.value = -2; this.limiter.knee.value = 0; this.limiter.ratio.value = 20; this.limiter.attack.value = 0.003;
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 256;
      } catch { return; }
    }
    void this.ctx.resume();
    const o = this.p.data.x.options, source = this.source as MediaElementAudioSourceNode, pre = this.pre as GainNode, analyser = this.analyser as AnalyserNode;
    [source, pre, ...this.filters, this.limiter as AudioNode, analyser].forEach(n => n.disconnect());
    let chain: AudioNode[] = [source];
    if (o.effects && !o.bypass) chain = [...chain, pre, ...this.filters, ...(o.limiter ? [this.limiter as AudioNode] : [])];
    chain.push(analyser, this.ctx.destination);
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    this.filters.forEach((f, i) => { f.gain.value = o.bands[i]; });
    const track = this.p.currentTrack, gain = o.normalize ? (o.albumGain ? track?.albumGain ?? track?.gain : track?.gain) : undefined;
    pre.gain.value = Math.pow(10, ((gain ?? 0) + o.preamp) / 20);
  }

  /** Starts the next song shortly before this one ends and fades between them. */
  tick() {
    const p = this.p, audio = p.audio, o = p.data.x.options, fade = o.crossfade || (o.gapless ? 0.5 : 0);
    if (!fade || this.tail || this.moving || audio.paused || Platform.isIosApp || p.fading || p.link?.el.isConnected) return;
    const left = audio.duration - audio.currentTime;
    if (!(audio.duration > fade * 3) || left > fade || left < 0.1) return;
    if ((p.data.settings.repeat === "one" && !p.data.queue.length) || !p.hasNext()) return;
    void this.cross(Math.min(fade, left));
  }

  private async cross(seconds: number) {
    const p = this.p, audio = p.audio, from = p.data.currentTrack, done = p.currentTrack;
    const tail = new Audio();
    this.tail = tail; this.held = audio.src.startsWith("blob:") ? audio.src : "";
    tail.src = audio.src; tail.currentTime = audio.currentTime; tail.playbackRate = audio.playbackRate; tail.volume = audio.volume; tail.muted = audio.muted;
    try {
      await tail.play();
      if (this.tail !== tail || p.data.currentTrack !== from || audio.paused) { this.cut(); return; }
      if (this.ctx && this.filters.length) this.ctx.createMediaElementSource(tail).connect(this.ctx.destination);
      this.moving = true;
      audio.volume = 0;
      await p.next(true);
    } catch { this.moving = false; this.cut(); return; }
    this.moving = false;
    if (done) delete done.at; // it finished, so it must not resume near its end
    const began = Date.now();
    this.timer = window.setInterval(() => {
      const k = Math.min(1, (Date.now() - began) / (seconds * 1000)), volume = p.data.settings.volume;
      audio.volume = volume * Math.sin(k * Math.PI / 2); tail.volume = volume * Math.cos(k * Math.PI / 2); tail.muted = audio.muted;
      if (k === 1) this.cut();
    }, 50);
  }

  /** Ends a crossfade at once: used on pause, stop, seek and manual song changes. */
  cut() {
    if (this.moving || !this.tail) return;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.tail.pause(); this.tail.removeAttribute("src"); this.tail.load(); this.tail = null;
    if (this.held && this.p.audio.src !== this.held) URL.revokeObjectURL(this.held);
    this.held = "";
    this.p.audio.volume = this.p.data.settings.volume;
  }

  dispose() {
    this.moving = false;
    this.cut();
    void this.ctx?.close();
    this.ctx = null;
  }
}
