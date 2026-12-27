import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import type AuraPlugin from "./main";
import { LrcLine, activeLine, parseLrc } from "./logic";

export const NOW_VIEW = "aura-now-playing";

export class NowPlayingView extends ItemView {
  private lines: LrcLine[] = [];
  private synced = false;
  private rows: HTMLElement[] = [];
  private shown = "";
  private loaded = "";
  private current = -1;
  private holdUntil = 0;
  private frame = 0;
  private wordFrame = 0;
  private parts!: Record<"back" | "art" | "title" | "sub" | "elapsed" | "left" | "lyrics" | "offset" | "rating" | "next", HTMLElement>;
  private seek!: HTMLInputElement;
  private play!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private update = () => this.tick();

  constructor(leaf: WorkspaceLeaf, private p: AuraPlugin) { super(leaf); }
  getViewType() { return NOW_VIEW; }
  getDisplayText() { return "Aura Now Playing"; }
  getIcon() { return "disc-3"; }

  async onOpen() {
    const c = this.contentEl, p = this.p;
    c.empty(); c.addClass("aura-now"); c.tabIndex = 0;
    const back = c.createDiv({ cls: "aura-now-back", attr: { "aria-hidden": "true" } });
    const main = c.createDiv({ cls: "aura-now-main" });
    const art = main.createDiv({ cls: "aura-now-art" });
    const title = main.createDiv({ cls: "aura-track-title", attr: { "aria-live": "polite" } });
    const sub = main.createDiv({ cls: "aura-muted" });
    const rating = main.createDiv({ cls: "aura-stars" });
    this.canvas = main.createEl("canvas", { cls: "aura-visual", attr: { width: "600", height: "120", "aria-hidden": "true" } });
    this.seek = main.createEl("input", { cls: "aura-seek", attr: { type: "range", min: "0", step: "0.1", "aria-label": "Seek" } });
    this.seek.addEventListener("input", () => p.seekTo(Number(this.seek.value)));
    const times = main.createDiv({ cls: "aura-times" });
    const elapsed = times.createSpan(), left = times.createSpan();
    const controls = main.createDiv({ cls: "aura-controls" });
    const add = (label: string, icon: string, run: () => void, cls = "") => {
      const b = controls.createEl("button", { cls: `aura-btn ${cls}`, attr: { "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", run);
      return b;
    };
    add("Previous", "skip-back", () => void p.previous());
    this.play = add("Play or pause", "play", () => void p.togglePlayback(), "aura-play");
    add("Next", "skip-forward", () => void p.next());
    add("Mute or unmute", "volume-x", () => p.toggleMute());
    add("Bookmark", "bookmark", () => p.aura.bookmark());
    add("Lyrics editor", "file-pen", () => p.aura.editLyrics());
    add("Track details", "info", () => p.aura.details());
    const volume = main.createEl("input", { cls: "aura-volume", attr: { type: "range", min: "0", max: "1", step: "0.01", "aria-label": "Volume" } });
    volume.value = String(p.data.settings.volume);
    volume.addEventListener("input", () => p.setVolume(Number(volume.value)));
    const next = main.createDiv({ cls: "aura-muted" });

    const side = c.createDiv({ cls: "aura-now-side" });
    const tools = side.createDiv({ cls: "aura-section-actions" });
    const nudge = (label: string, by: number) => tools.createEl("button", { cls: "aura-chip", text: label }).addEventListener("click", () => {
      const path = p.data.currentTrack;
      if (!path) return;
      const ref = p.data.x.lyrics[path] || {};
      p.data.x.lyrics[path] = { ...ref, offset: Math.round(((ref.offset || 0) + by) * 10) / 10 };
      p.saveSoon(); this.current = -2; this.tick();
    });
    nudge("Lyrics earlier", -0.5);
    nudge("Later", 0.5);
    const offset = tools.createSpan({ cls: "aura-muted" });
    tools.createEl("button", { cls: "aura-chip", text: "Copy line link" }).addEventListener("click", () => p.timestampLink(this.lines[this.current]?.text));
    const lyrics = side.createDiv({ cls: "aura-lyrics" });
    // leave the list alone for a moment after the listener scrolls it
    ["wheel", "touchmove", "pointerdown"].forEach(type => lyrics.addEventListener(type, () => { this.holdUntil = Date.now() + 5000; }, { passive: true }));
    this.parts = { back, art, title, sub, elapsed, left, lyrics, offset, rating, next };

    this.registerDomEvent(c, "keydown", e => {
      if (e.target !== c) return; // never steal keys from controls
      const a = p.audio;
      if (e.key === " ") void p.togglePlayback();
      else if (e.key === "ArrowRight") p.seekBy(5);
      else if (e.key === "ArrowLeft") p.seekBy(-5);
      else if (e.key === "ArrowUp") p.setVolume(a.volume + 0.05);
      else if (e.key === "ArrowDown") p.setVolume(a.volume - 0.05);
      else return;
      e.preventDefault();
    });
    p.aura.listeners.add(this.update);
    this.shown = "";
    this.tick();
  }

  async onClose() {
    this.p.aura.listeners.delete(this.update);
    this.contentEl.win.cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** Reloads artwork, stars and lyrics when the song or its saved data changes. */
  reload() {
    if (this.signature() === this.loaded) return; // nothing on screen would change
    this.shown = ""; this.tick();
  }
  private signature() {
    const p = this.p, t = p.currentTrack, x = p.data.x, o = x.options;
    return JSON.stringify([t?.path, t?.title, t?.artist, t?.album, t && x.ratings[t.path], t && x.lyrics[t.path], o.artBackground, o.artFit, o.turntable, o.simple, o.visualizer, p.data.queue.slice(0, 3)]);
  }

  private async showTrack() {
    const p = this.p, t = p.currentTrack, o = p.data.x.options, parts = this.parts;
    const path = t?.path || "";
    this.loaded = this.signature();
    parts.title.setText(t?.title || "Choose a track");
    parts.sub.setText([t?.artist, t?.album].filter(Boolean).join(" · "));
    parts.rating.empty();
    if (t) [1, 2, 3, 4, 5].forEach(n => {
      const on = (p.data.x.ratings[path] || 0) >= n;
      const star = parts.rating.createEl("button", { cls: "aura-star", text: on ? "★" : "☆", attr: { "aria-label": `Rate ${n} of 5`, "aria-pressed": String(on) } });
      star.addEventListener("click", () => { if (p.data.x.ratings[path] === n) delete p.data.x.ratings[path]; else p.data.x.ratings[path] = n; p.saveSoon(); this.reload(); });
    });
    const upcoming = p.data.queue.slice(0, 3).map(q => p.findTrack(q)?.title).filter(Boolean);
    parts.next.setText(upcoming.length ? `Up next: ${upcoming.join(", ")}` : "");
    parts.art.empty(); parts.back.style.backgroundImage = ""; this.contentEl.style.removeProperty("--aura-art");
    parts.lyrics.empty(); this.lines = []; this.rows = []; this.current = -2;
    this.contentEl.toggleClass("is-simple", o.simple);
    if (!t) return;
    const src = await p.artFor(t).catch(() => "");
    if (path !== p.data.currentTrack) return;
    parts.art.empty();
    if (src) {
      const disc = parts.art.createDiv({ cls: o.simple ? "" : `aura-vinyl is-${o.turntable}` });
      const img = disc.createEl("img", { attr: { src, alt: `Artwork for ${t.title}` } });
      img.style.objectFit = o.artFit;
      if (!o.simple) parts.art.createDiv({ cls: "aura-arm", attr: { "aria-hidden": "true" } });
      if (!o.simple) {
        if (o.artBackground) parts.back.style.backgroundImage = `url("${src}")`;
        img.addEventListener("load", () => this.tint(img));
      }
    } else if (!o.simple) { parts.art.createDiv({ cls: `aura-vinyl is-blank is-${o.turntable}`, attr: { role: "img", "aria-label": "No artwork" } }); parts.art.createDiv({ cls: "aura-arm" }); }
    else setIcon(parts.art.createDiv({ cls: "aura-art-empty", attr: { role: "img", "aria-label": "No artwork" } }), "music");
    const text = await p.aura.lyrics(path).catch(() => "");
    if (path !== p.data.currentTrack) return;
    const parsed = parseLrc(text);
    this.lines = text.trim() ? parsed.lines : []; this.synced = parsed.synced;
    parts.lyrics.empty();
    if (!this.lines.length) parts.lyrics.createDiv({ cls: "aura-empty", text: "No lyrics. Use the lyrics editor to add or attach some." });
    this.rows = this.lines.map(line => {
      if (!this.synced) return parts.lyrics.createDiv({ cls: "aura-lyric", text: line.text || "\u00a0" });
      const row = parts.lyrics.createEl("button", { cls: "aura-lyric", text: line.text || "♪" });
      if (line.words) { row.empty(); line.words.forEach(w => row.createSpan({ cls: "aura-word", text: w.text })); }
      row.addEventListener("click", () => { p.audio.currentTime = Math.max(0, line.time + (p.data.x.lyrics[path]?.offset || 0)); });
      return row;
    });
    this.current = -2;
    this.tick();
  }

  /** Borrows an accent color from the artwork. */
  private tint(img: HTMLImageElement) {
    try {
      const canvas = createEl("canvas"); canvas.width = canvas.height = 1;
      const g = canvas.getContext("2d");
      if (!g) return;
      g.drawImage(img, 0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      this.contentEl.style.setProperty("--aura-art", `rgb(${r}, ${gr}, ${b})`);
    } catch { /* the image does not allow reading its colors */ }
  }

  private tick() {
    const p = this.p, a = p.audio, path = p.data.currentTrack;
    if (path !== this.shown) { this.shown = path; void this.showTrack(); }
    const length = p.length, time = p.position;
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    this.seek.max = String(length); this.seek.value = String(time);
    this.parts.elapsed.setText(clock(time)); this.parts.left.setText(`-${clock(Math.max(0, length - time))}`);
    const icon = p.playing ? "pause" : "play";
    if (this.play.dataset.icon !== icon) { this.play.dataset.icon = icon; setIcon(this.play, icon); }
    const offset = p.data.x.lyrics[path]?.offset || 0;
    this.parts.offset.setText(offset ? `${offset > 0 ? "+" : ""}${offset}s` : "");
    if (this.synced && this.rows.length) {
      const index = p.link?.el.isConnected ? -1 : activeLine(this.lines, time, offset); // local lyrics do not follow YouTube
      if (index !== this.current) {
        this.rows[this.current]?.removeClass("is-active"); this.rows[this.current]?.removeAttribute("aria-current");
        this.current = index;
        const row = this.rows[index];
        if (row) {
          row.addClass("is-active"); row.setAttribute("aria-current", "true");
          const box = this.parts.lyrics;
          if (Date.now() > this.holdUntil) box.scrollTo({ top: row.offsetTop - box.offsetTop - box.clientHeight / 2, behavior: this.still() ? "auto" : "smooth" });
        }
      }
    }
    this.parts.art.toggleClass("is-playing", p.playing);
    this.parts.art.toggleClass("is-still", this.still());
    this.sing();
    if (!this.frame) this.draw();
  }

  /** Lights up the words of the active line, frame by frame while playing. */
  private sing() {
    const line = this.lines[this.current], row = this.rows[this.current];
    if (this.wordFrame) this.contentEl.win.cancelAnimationFrame(this.wordFrame);
    this.wordFrame = 0;
    if (!this.synced || !line?.words || !row) return;
    const time = this.p.audio.currentTime - (this.p.data.x.lyrics[this.p.data.currentTrack]?.offset || 0);
    row.querySelectorAll(".aura-word").forEach((el, i) => el.classList.toggle("is-sung", (line.words?.[i]?.time ?? Infinity) <= time));
    if (!this.p.audio.paused && this.contentEl.isShown() && !this.contentEl.doc.hidden) this.wordFrame = this.contentEl.win.requestAnimationFrame(() => this.sing());
  }

  private still() {
    const o = this.p.data.x.options;
    return o.reduceMotion || o.simple || this.contentEl.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** Animates only while playing and on screen; otherwise it stops asking for frames. */
  private draw() {
    this.frame = 0;
    const o = this.p.data.x.options, canvas = this.canvas, mode = o.visualizer;
    canvas.style.display = mode === "off" || o.simple ? "none" : "";
    const g = canvas.getContext("2d");
    if (!g || mode === "off" || o.simple) return;
    const node = this.p.aura.engine.analyser, live = !!node && !this.p.audio.paused && !this.still();
    const data = new Uint8Array(node?.frequencyBinCount || 128);
    if (live && node) { if (mode === "wave") node.getByteTimeDomainData(data); else node.getByteFrequencyData(data); }
    else data.fill(mode === "wave" ? 128 : 12); // static fallback
    const { width, height } = canvas, count = 48;
    g.clearRect(0, 0, width, height);
    g.fillStyle = g.strokeStyle = this.contentEl.win.getComputedStyle(canvas).color;
    g.lineWidth = 3; g.beginPath();
    for (let i = 0; i < count; i++) {
      const v = data[Math.floor(i * data.length * 0.75 / count)] / 255;
      if (mode === "bars") g.rect(i * width / count, height - v * height - 2, width / count - 3, v * height + 2);
      else if (mode === "circle") {
        const angle = i / count * Math.PI * 2, r = height * 0.22, far = r + v * height * 0.26 + 2;
        g.moveTo(width / 2 + Math.cos(angle) * r, height / 2 + Math.sin(angle) * r);
        g.lineTo(width / 2 + Math.cos(angle) * far, height / 2 + Math.sin(angle) * far);
      } else g[i ? "lineTo" : "moveTo"](i * width / (count - 1), (data[Math.floor(i * data.length / count)] / 255) * height);
    }
    if (mode === "bars") g.fill(); else g.stroke();
    if (live && this.contentEl.isShown() && !this.contentEl.doc.hidden) this.frame = this.contentEl.win.requestAnimationFrame(() => this.draw());
  }
}
