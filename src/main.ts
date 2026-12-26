import {
  App, ItemView, MarkdownPostProcessorContext, MarkdownRenderChild, Notice,
  Modal, Plugin, PluginSettingTab, Setting, TFile, WorkspaceLeaf, setIcon
} from "obsidian";

const VIEW_TYPE = "aura-player-view";
const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac", "webm"]);

type RepeatMode = "off" | "one" | "all";
interface Track { path: string; title: string; artist?: string; duration?: number; favorite?: boolean; plays?: number; lastPlayed?: number; }
interface Playlist { name: string; tracks: string[]; }
interface AuraSettings {
  volume: number; speed: number; autoplay: boolean; rememberPosition: boolean;
  repeat: RepeatMode; audioFolder: string; showStatusBar: boolean; sleepMinutes: number;
}
interface AuraData {
  settings: AuraSettings; tracks: Track[]; playlists: Playlist[]; currentTrack: string;
  position: number; favorites: string[]; history: string[]; queue: string[];
  shuffle: boolean;
}
const DEFAULT_SETTINGS: AuraSettings = {
  volume: 0.75, speed: 1, autoplay: false, rememberPosition: true,
  repeat: "all", audioFolder: "", showStatusBar: true, sleepMinutes: 0
};
const DEFAULT_DATA: AuraData = {
  settings: DEFAULT_SETTINGS, tracks: [], playlists: [{ name: "All Music", tracks: [] }, { name: "Focus", tracks: [] }],
  currentTrack: "", position: 0, favorites: [], history: [], queue: [], shuffle: false
};

function cloneData<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const sec = Math.floor(value);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
function titleFromPath(path: string): string {
  const name = path.split("/").pop() || path;
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
}
function makeButton(parent: HTMLElement, label: string, icon: string, cls: string, action: () => void): HTMLButtonElement {
  const button = parent.createEl("button", { cls: `aura-btn ${cls}`, attr: { "aria-label": label, title: label } });
  setIcon(button, icon);
  button.addEventListener("click", action);
  return button;
}

class AuraModal extends Modal {
  constructor(app: App, private heading: string, private build: (el: HTMLElement, close: () => void) => void) { super(app); }
  onOpen() {
    this.modalEl.addClass("aura-modal");
    this.titleEl.setText(this.heading);
    this.build(this.contentEl, () => this.close());
  }
  onClose() { this.contentEl.empty(); }
}
function askName(app: App, heading: string, initial: string, submit: (name: string) => void) {
  new AuraModal(app, heading, (el, close) => {
    const input = el.createEl("input", { cls: "aura-search", attr: { type: "text", placeholder: "Playlist name", "aria-label": "Playlist name" } });
    input.value = initial;
    const save = () => { const name = input.value.trim(); if (name) { close(); submit(name); } };
    input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) save(); });
    el.createEl("button", { cls: "aura-action", text: "Save" }).addEventListener("click", save);
    window.setTimeout(() => input.focus(), 0);
  }).open();
}

export default class AuraPlugin extends Plugin {
  data: AuraData = cloneData(DEFAULT_DATA);
  audio!: HTMLAudioElement;
  sleepTimer: number | null = null;
  statusEl: HTMLElement | null = null;
  statusInterval: number | null = null;
  private saveTimer: number | null = null;
  private isUnloading = false;

  async onload() {
    await this.loadDataSafe();
    this.audio = new Audio();
    this.audio.preload = "metadata";
    this.audio.volume = this.data.settings.volume;
    this.audio.defaultPlaybackRate = this.data.settings.speed;
    this.audio.playbackRate = this.data.settings.speed;
    this.audio.loop = this.data.settings.repeat === "one";
    this.data.settings.sleepMinutes = 0; // timers do not survive a restart
    this.registerAudioEvents();

    this.registerView(VIEW_TYPE, (leaf) => new AuraView(leaf, this));
    this.addRibbonIcon("audio-lines", "Open Aura Music Player", () => this.activateView());
    this.addCommand({ id: "open-player", name: "Open Aura player", callback: () => this.activateView() });
    this.addCommand({ id: "play-pause", name: "Play / pause", callback: () => this.togglePlayback() });
    this.addCommand({ id: "stop", name: "Stop playback", callback: () => this.stop() });
    this.addCommand({ id: "next", name: "Next track", callback: () => this.next() });
    this.addCommand({ id: "previous", name: "Previous track", callback: () => this.previous() });
    this.addCommand({ id: "scan", name: "Scan vault for audio", callback: () => this.scanVault() });
    this.addCommand({ id: "shuffle", name: "Toggle shuffle", callback: () => { this.data.shuffle = !this.data.shuffle; this.refreshViews(); this.saveSoon(); new Notice(`Aura shuffle ${this.data.shuffle ? "on" : "off"}`); } });
    this.addCommand({ id: "repeat", name: "Cycle repeat mode", callback: () => this.cycleRepeat() });

    this.registerMarkdownCodeBlockProcessor("aura-player", (source, el, ctx) => this.renderEmbed(source, el, ctx));
    // Friendly one-line wikilink embed: ![[Aura: Music-player]]
    // Obsidian renders wikilinks as .internal-embed elements; replace only this reserved target.
    this.registerMarkdownPostProcessor((el) => this.mountWikilinks(el));
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; this.mountWikilinks(activeDocument.body); });
    });
    observer.observe(activeDocument.body, { childList: true, subtree: true });
    this.register(() => { observer.disconnect(); window.cancelAnimationFrame(frame); activeDocument.querySelectorAll(".aura-wikilink-embed").forEach(e => e.remove()); });
    this.app.workspace.onLayoutReady(() => this.mountWikilinks(activeDocument.body));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.movePath(oldPath, file.path)));
    this.registerEvent(this.app.vault.on("delete", file => this.removePath(file.path)));
    this.addSettingTab(new AuraSettingTab(this.app, this));
    if (this.data.settings.showStatusBar) this.createStatusBar();
    if (this.data.currentTrack) {
      const track = this.findTrack(this.data.currentTrack);
      if (track) {
        this.audio.src = this.app.vault.adapter.getResourcePath(track.path);
        this.audio.currentTime = this.data.settings.rememberPosition ? Math.max(0, this.data.position || 0) : 0;
        if (this.data.settings.autoplay) void this.audio.play().catch(() => new Notice("Aura: press Play to start audio (autoplay may be blocked)."));
      }
    }
    this.refreshViews();
  }

  onunload() {
    this.isUnloading = true;
    this.persistPosition();
    if (this.sleepTimer !== null) window.clearTimeout(this.sleepTimer);
    if (this.statusInterval !== null) window.clearInterval(this.statusInterval);
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  private async loadDataSafe() {
    const saved = await this.loadData() as Partial<AuraData> | null;
    this.data = {
      ...cloneData(DEFAULT_DATA), ...(saved || {}),
      settings: { ...DEFAULT_SETTINGS, ...(saved?.settings || {}) },
      tracks: Array.isArray(saved?.tracks) ? saved.tracks : [],
      playlists: Array.isArray(saved?.playlists) ? saved.playlists : cloneData(DEFAULT_DATA.playlists),
      favorites: Array.isArray(saved?.favorites) ? saved.favorites : [],
      history: Array.isArray(saved?.history) ? saved.history : [],
      queue: Array.isArray(saved?.queue) ? saved.queue : []
    };
  }

  saveSoon() {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => { this.saveTimer = null; void this.saveData(this.data); }, 350);
  }
  private persistPosition() {
    if (this.data.settings.rememberPosition && this.audio && Number.isFinite(this.audio.currentTime)) {
      this.data.position = this.audio.currentTime;
      void this.saveData(this.data);
    }
  }
  private registerAudioEvents() {
    this.audio.addEventListener("timeupdate", () => { this.persistPositionThrottled(); this.refreshProgressDisplays(); });
    this.audio.addEventListener("play", () => this.refreshViews());
    this.audio.addEventListener("pause", () => { this.persistPosition(); this.refreshViews(); });
    this.audio.addEventListener("ended", () => { if (this.data.settings.repeat === "one") return; void this.next(true); });
    this.audio.addEventListener("loadedmetadata", () => this.refreshViews());
    this.audio.addEventListener("error", () => { if (this.audio.src) new Notice("Aura: unable to play this audio file. Check its format and path."); this.refreshViews(); });
  }
  private lastPositionWrite = 0;
  private persistPositionThrottled() {
    const now = Date.now();
    if (now - this.lastPositionWrite > 5000) { this.lastPositionWrite = now; this.data.position = this.audio.currentTime; this.saveSoon(); }
  }
  findTrack(path: string) { return this.data.tracks.find(t => t.path === path); }
  get currentTrack() { return this.findTrack(this.data.currentTrack); }
  get currentIndex() { return this.data.tracks.findIndex(t => t.path === this.data.currentTrack); }

  async scanVault() {
    const folder = this.data.settings.audioFolder.trim().replace(/^\/+|\/+$/g, "");
    const files = this.app.vault.getFiles().filter(f => AUDIO_EXTENSIONS.has(f.extension.toLowerCase()) && (!folder || f.path.startsWith(folder + "/")));
    const existing = new Set(this.data.tracks.map(t => t.path));
    let added = 0;
    for (const file of files) {
      if (!existing.has(file.path)) { this.data.tracks.push({ path: file.path, title: titleFromPath(file.path), plays: 0 }); added++; }
    }
    // only forget files that no longer exist, even if they are outside the scan folder
    const valid = new Set(this.app.vault.getFiles().filter(f => AUDIO_EXTENSIONS.has(f.extension.toLowerCase())).map(f => f.path));
    this.data.tracks = this.data.tracks.filter(t => valid.has(t.path));
    const all = this.data.playlists.find(p => p.name === "All Music");
    if (all) all.tracks = this.data.tracks.map(t => t.path);
    this.data.playlists.forEach(p => { p.tracks = p.tracks.filter(path => valid.has(path)); });
    this.data.favorites = this.data.favorites.filter(p => valid.has(p));
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura: scanned ${files.length} audio files; added ${added}.`);
  }

  /** Search every supported audio file in the vault, not only the last scanned library. */
  searchVault(query: string): TFile[] {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return this.app.vault.getFiles()
      .filter(file => AUDIO_EXTENSIONS.has(file.extension.toLowerCase()))
      .map(file => ({ file, title: titleFromPath(file.path).toLocaleLowerCase(), path: file.path.toLocaleLowerCase() }))
      .filter(item => item.title.includes(q) || item.path.includes(q))
      .sort((a, b) => {
        const aExact = a.title === q ? 0 : a.title.startsWith(q) ? 1 : 2;
        const bExact = b.title === q ? 0 : b.title.startsWith(q) ? 1 : 2;
        return aExact - bExact || a.title.localeCompare(b.title);
      })
      .slice(0, 50)
      .map(item => item.file);
  }

  private ensureTrack(file: TFile): Track {
    let track = this.findTrack(file.path);
    if (!track) {
      track = { path: file.path, title: titleFromPath(file.path), plays: 0 };
      this.data.tracks.push(track);
      const all = this.data.playlists.find(p => p.name === "All Music");
      if (all && !all.tracks.includes(file.path)) all.tracks.push(file.path);
      this.saveSoon();
    }
    return track;
  }

  private renderVaultSearch(root: HTMLElement) {
    const searchWrap = root.createDiv({ cls: "aura-vault-search" });
    const input = searchWrap.createEl("input", {
      cls: "aura-search",
      attr: { type: "search", placeholder: "Search music anywhere in this vault…", "aria-label": "Search music in vault" }
    });
    const results = searchWrap.createDiv({ cls: "aura-search-results" });
    const render = () => {
      results.empty();
      const query = input.value.trim();
      if (!query) {
        results.createDiv({ cls: "aura-empty", text: "Type a song or artist name to search your vault." });
        return;
      }
      const matches = this.searchVault(query);
      if (!matches.length) {
        results.createDiv({ cls: "aura-empty", text: "No matching audio found. Check the name or add an audio file to your vault." });
        return;
      }
      matches.forEach(file => {
        const row = results.createDiv({ cls: "aura-track-row" });
        const info = row.createDiv({ cls: "aura-track-info" });
        info.createDiv({ cls: "aura-track-name", text: titleFromPath(file.path) });
        info.createDiv({ cls: "aura-muted aura-path", text: file.path });
        makeButton(row, "Play this track", "play", "aura-tiny", () => {
          this.ensureTrack(file);
          void this.playTrack(file.path);
        });
      });
    };
    input.addEventListener("input", render);
    render();
  }

  async playTrack(path: string) {
    let track = this.findTrack(path);
    if (!track) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile && AUDIO_EXTENSIONS.has(file.extension.toLowerCase())) {
        track = this.ensureTrack(file);
      }
    }
    if (!track) { new Notice("Aura: track not found. Scan your vault for audio."); return; }
    const changed = this.data.currentTrack !== path;
    this.data.currentTrack = path;
    if (changed) {
      this.audio.src = this.app.vault.adapter.getResourcePath(path);
      this.audio.currentTime = 0;
      this.audio.playbackRate = this.data.settings.speed;
      this.audio.loop = this.data.settings.repeat === "one";
      track.plays = (track.plays || 0) + 1;
      track.lastPlayed = Date.now();
      this.data.history = [path, ...this.data.history.filter(p => p !== path)].slice(0, 100);
      this.data.position = 0;
    }
    try { await this.audio.play(); }
    catch { new Notice("Aura: playback was blocked. Press Play again or check the audio file."); }
    this.saveSoon(); this.refreshViews();
  }
  async togglePlayback() {
    if (this.audio.paused) {
      if (!this.audio.src && this.data.tracks.length) await this.playTrack(this.data.tracks[0].path);
      else { try { await this.audio.play(); } catch { new Notice("Aura: press Play again to allow audio."); } }
    } else this.audio.pause();
    this.refreshViews();
  }
  stop() { this.audio.pause(); try { this.audio.currentTime = 0; } catch { /* no track is loaded yet */ } this.data.position = 0; this.saveSoon(); this.refreshViews(); }
  async next(fromEnded = false) {
    const queue = this.data.queue.filter(p => !!this.findTrack(p));
    let target = "";
    if (queue.length) { target = queue[0]; this.data.queue = queue.slice(1); }
    else if (this.data.shuffle && this.data.tracks.length > 1) {
      const choices = this.data.tracks.filter(t => t.path !== this.data.currentTrack);
      target = choices[Math.floor(Math.random() * choices.length)]?.path || "";
    } else {
      const idx = this.currentIndex;
      if (idx < this.data.tracks.length - 1) target = this.data.tracks[idx + 1]?.path || "";
      else if (this.data.settings.repeat === "all" && this.data.tracks.length) target = this.data.tracks[0].path;
    }
    if (target) await this.playTrack(target);
    else if (!fromEnded) new Notice("Aura: no next track.");
    else this.refreshViews();
  }
  async previous() {
    if (this.audio.currentTime > 3) { this.audio.currentTime = 0; return; }
    const idx = this.currentIndex;
    const target = this.data.tracks[idx - 1]?.path || (this.data.settings.repeat === "all" ? this.data.tracks[this.data.tracks.length - 1]?.path : "");
    if (target) await this.playTrack(target);
  }
  cycleRepeat() {
    const modes: RepeatMode[] = ["off", "one", "all"];
    const i = modes.indexOf(this.data.settings.repeat);
    this.data.settings.repeat = modes[(i + 1) % modes.length];
    this.audio.loop = this.data.settings.repeat === "one";
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura repeat: ${this.data.settings.repeat}`);
  }
  setVolume(value: number) { this.audio.volume = Math.max(0, Math.min(1, value)); this.data.settings.volume = this.audio.volume; this.saveSoon(); }
  setSpeed(value: number) { this.audio.defaultPlaybackRate = value; this.audio.playbackRate = value; this.data.settings.speed = value; this.saveSoon(); }
  setSleep(minutes: number) {
    if (this.sleepTimer !== null) window.clearTimeout(this.sleepTimer);
    this.sleepTimer = null; this.data.settings.sleepMinutes = minutes;
    if (minutes > 0) this.sleepTimer = window.setTimeout(() => { this.stop(); this.sleepTimer = null; new Notice("Aura sleep timer finished."); }, minutes * 60 * 1000);
    this.saveSoon(); this.refreshViews();
  }
  addToQueue(path: string) { if (this.findTrack(path)) { this.data.queue.push(path); this.saveSoon(); this.refreshViews(); } }
  toggleFavorite(path: string) {
    const set = new Set(this.data.favorites);
    if (set.has(path)) set.delete(path); else set.add(path);
    this.data.favorites = [...set];
    const t = this.findTrack(path); if (t) t.favorite = set.has(path);
    this.saveSoon(); this.refreshViews();
  }
  createPlaylist(name: string) {
    const clean = name.trim();
    if (!clean || this.data.playlists.some(p => p.name.toLowerCase() === clean.toLowerCase())) { new Notice("Aura: playlist name is empty or already exists."); return; }
    this.data.playlists.push({ name: clean, tracks: [] }); this.saveSoon(); this.refreshViews();
  }
  addToPlaylist(name: string, path: string) {
    const p = this.data.playlists.find(x => x.name === name);
    if (p && !p.tracks.includes(path)) { p.tracks.push(path); this.saveSoon(); this.refreshViews(); }
  }
  renamePlaylist(oldName: string, name: string) {
    const p = this.data.playlists.find(x => x.name === oldName);
    if (!p || name === oldName) return;
    if (this.data.playlists.some(x => x !== p && x.name.toLowerCase() === name.toLowerCase())) { new Notice("Aura: that playlist name already exists."); return; }
    p.name = name; this.saveSoon(); this.refreshViews();
  }
  deletePlaylist(name: string) { this.data.playlists = this.data.playlists.filter(p => p.name !== name); this.saveSoon(); this.refreshViews(); }
  clearQueue() { this.data.queue = []; this.saveSoon(); this.refreshViews(); }
  private movePath(from: string, to: string) {
    const swap = (p: string) => p === from ? to : p.startsWith(from + "/") ? to + p.slice(from.length) : p;
    this.data.tracks.forEach(t => { const next = swap(t.path); if (next !== t.path) { t.path = next; t.title = titleFromPath(next); } });
    this.data.playlists.forEach(p => { p.tracks = p.tracks.map(swap); });
    this.data.favorites = this.data.favorites.map(swap);
    this.data.history = this.data.history.map(swap);
    this.data.queue = this.data.queue.map(swap);
    this.data.currentTrack = swap(this.data.currentTrack);
    this.saveSoon(); this.refreshViews();
  }
  private removePath(path: string) {
    const keep = (p: string) => p !== path && !p.startsWith(path + "/");
    if (this.data.currentTrack && !keep(this.data.currentTrack)) { this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load(); this.data.currentTrack = ""; this.data.position = 0; }
    this.data.tracks = this.data.tracks.filter(t => keep(t.path));
    this.data.playlists.forEach(p => { p.tracks = p.tracks.filter(keep); });
    this.data.favorites = this.data.favorites.filter(keep);
    this.data.history = this.data.history.filter(keep);
    this.data.queue = this.data.queue.filter(keep);
    this.saveSoon(); this.refreshViews();
  }
  async playPlaylist(name: string) {
    const p = this.data.playlists.find(x => x.name === name);
    const path = p?.tracks.find(x => !!this.findTrack(x));
    if (path) await this.playTrack(path); else new Notice("Aura: this playlist is empty.");
  }
  refreshProgressDisplays() {
    activeDocument.querySelectorAll<HTMLElement>(".aura-embed, .aura-sidebar-card").forEach(el => this.updateEmbed(el));
  }
  refreshViews() {
    this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach(leaf => {
      const view = leaf.view;
      if (view instanceof AuraView) view.render();
    });
    this.statusEl?.setText(this.audio?.paused ? "Aura · Paused" : `Aura · ${this.currentTrack?.title || "Playing"}`);
    activeDocument.querySelectorAll<HTMLElement>(".aura-embed").forEach(el => this.updateEmbed(el));
  }
  async activateView() {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
  private createStatusBar() {
    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("aura-statusbar");
    this.statusEl.setText("Aura · Ready");
    this.statusEl.addEventListener("click", () => void this.activateView());
  }

  private renderEmbed(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    const options: Record<string, string> = {};
    source.split(/\r?\n/).forEach(line => {
      const match = line.match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
      if (match) options[match[1].toLowerCase()] = match[2];
    });
    const wrapper = el.createDiv({ cls: "aura-embed" });
    wrapper.dataset.playlist = options.playlist || "";
    wrapper.dataset.title = options.title || "Aura Player";
    wrapper.dataset.compact = options.compact || "false";
    const child = new MarkdownRenderChild(wrapper);
    ctx.addChild(child);
    this.buildPlayer(wrapper, options.compact === "true");
    if (options.title) {
      const eyebrow = wrapper.querySelector<HTMLElement>(".aura-eyebrow");
      if (eyebrow) eyebrow.setText(options.title);
    }
    if (options.playlist) {
      const launch = wrapper.createEl("button", { cls: "aura-action aura-embed-playlist", text: `Play playlist: ${options.playlist}` });
      launch.addEventListener("click", () => void this.playPlaylist(options.playlist));
    }
  }
  private mountWikilinks(root: HTMLElement) {
    root.querySelectorAll<HTMLElement>(".internal-embed").forEach(embed => {
      let target = (embed.getAttribute("src") || "").trim();
      try { target = decodeURIComponent(target); } catch { /* keep as written */ }
      if (target.replace(/\.md$/i, "").toLowerCase() !== "aura: music-player") return;
      if (embed.querySelector(":scope > .aura-wikilink-embed")) return;
      embed.empty();
      embed.addClass("aura-host");
      const wrapper = embed.createDiv({ cls: "aura-embed aura-wikilink-embed" });
      // keep clicks on the player from opening or editing the link
      ["click", "mousedown", "touchstart"].forEach(type => wrapper.addEventListener(type, e => e.stopPropagation()));
      this.buildPlayer(wrapper, false);
    });
  }

  private updateEmbed(el: HTMLElement) {
    const track = this.currentTrack;
    const title = el.querySelector<HTMLElement>(".aura-track-title");
    const artist = el.querySelector<HTMLElement>(".aura-track-subtitle");
    const play = el.querySelector<HTMLButtonElement>("[data-action='play']");
    const progress = el.querySelector<HTMLInputElement>("[data-action='seek']");
    const time = el.querySelector<HTMLElement>(".aura-time");
    if (title) title.setText(track?.title || "Choose a track");
    if (artist) artist.setText(track?.path || "Your vault music library");
    const icon = this.audio.paused ? "play" : "pause";
    if (play && play.dataset.icon !== icon) { play.dataset.icon = icon; play.empty(); setIcon(play, icon); }
    if (progress) { progress.max = String(this.audio.duration || 0); progress.value = String(this.audio.currentTime || 0); }
    if (time) time.setText(formatTime(this.audio.duration));
    el.querySelector<HTMLElement>(".aura-elapsed")?.setText(formatTime(this.audio.currentTime));
    const status = el.querySelector<HTMLElement>(".aura-state");
    if (status) status.setText(this.audio.paused ? "PAUSED" : "NOW PLAYING");
  }
  buildPlayer(root: HTMLElement, compact: boolean) {
    root.empty();
    root.addClass("aura-card");
    if (compact) root.addClass("is-compact");
    const head = root.createDiv({ cls: "aura-card-head" });
    head.createDiv({ cls: "aura-eyebrow", text: "YOUR PERSONAL SOUNDSPACE" });
    head.createDiv({ cls: "aura-state", text: this.audio.paused ? "READY" : "NOW PLAYING" });
    root.createDiv({ cls: "aura-track-title", text: this.currentTrack?.title || "Choose a track" });
    root.createDiv({ cls: "aura-track-subtitle", text: this.currentTrack?.path || "Your vault music library" });
    this.renderVaultSearch(root);
    const seek = root.createEl("input", { cls: "aura-seek", attr: { type: "range", min: "0", max: String(this.audio.duration || 0), step: "0.1", "aria-label": "Seek" } });
    seek.dataset.action = "seek"; seek.value = String(this.audio.currentTime || 0);
    seek.addEventListener("input", () => { this.audio.currentTime = Number(seek.value); });
    const times = root.createDiv({ cls: "aura-times" });
    times.createSpan({ cls: "aura-elapsed" });
    times.createSpan({ cls: "aura-time" });
    const controls = root.createDiv({ cls: "aura-controls" });
    makeButton(controls, "Previous", "skip-back", "aura-small", () => void this.previous());
    const play = makeButton(controls, "Play or pause", this.audio.paused ? "play" : "pause", "aura-play", () => void this.togglePlayback());
    play.dataset.action = "play";
    makeButton(controls, "Next", "skip-forward", "aura-small", () => void this.next());
    makeButton(controls, "Stop", "square", "aura-small", () => this.stop());
    const extras = root.createDiv({ cls: "aura-extras" });
    const volume = extras.createEl("input", { attr: { type: "range", min: "0", max: "1", step: "0.01", "aria-label": "Volume" }, cls: "aura-volume" });
    volume.value = String(this.audio.volume); volume.addEventListener("input", () => this.setVolume(Number(volume.value)));
    const speed = extras.createEl("select", { cls: "aura-select", attr: { "aria-label": "Playback speed" } });
    [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].forEach(v => speed.createEl("option", { value: String(v), text: `${v}×` }));
    speed.value = String(this.audio.playbackRate); speed.addEventListener("change", () => this.setSpeed(Number(speed.value)));
    makeButton(extras, "Shuffle", "shuffle", this.data.shuffle ? "is-active" : "", () => { this.data.shuffle = !this.data.shuffle; this.saveSoon(); this.refreshViews(); });
    makeButton(extras, `Repeat ${this.data.settings.repeat}`, "repeat", "aura-repeat", () => this.cycleRepeat());
    const sleep = extras.createEl("select", { cls: "aura-select", attr: { "aria-label": "Sleep timer" } });
    [0, 5, 10, 15, 30, 45, 60, 90].forEach(v => sleep.createEl("option", { value: String(v), text: v === 0 ? "Sleep off" : `${v} min` }));
    sleep.value = String(this.data.settings.sleepMinutes); sleep.addEventListener("change", () => this.setSleep(Number(sleep.value)));
    this.updateEmbed(root);
  }
}

class AuraView extends ItemView {
  plugin: AuraPlugin;
  constructor(leaf: WorkspaceLeaf, plugin: AuraPlugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Aura Music Player"; }
  getIcon() { return "audio-lines"; }
  async onOpen() { this.render(); }
  async onClose() {}
  render() {
    const c = this.contentEl;
    const searches = () => Array.from(c.querySelectorAll<HTMLInputElement>("input[type='search']"));
    const before = searches().map(i => ({ value: i.value, focused: i === activeDocument.activeElement }));
    const scroll = c.scrollTop;
    c.empty(); c.addClass("aura-view");
    const header = c.createDiv({ cls: "aura-view-header" });
    header.createDiv({ cls: "aura-eyebrow", text: "YOUR PERSONAL SOUNDSPACE" });
    header.createEl("h2", { text: "AURA" });
    header.createDiv({ cls: "aura-muted", text: "Music for your workspace." });
    const player = c.createDiv({ cls: "aura-card aura-sidebar-card" });
    this.plugin["buildPlayer"](player, false);
    const actions = c.createDiv({ cls: "aura-section-actions" });
    const scan = actions.createEl("button", { text: "Scan vault for audio", cls: "aura-action" });
    scan.addEventListener("click", () => void this.plugin.scanVault());
    const add = actions.createEl("button", { text: "New playlist", cls: "aura-action" });
    add.addEventListener("click", () => {
      askName(this.plugin.app, "New playlist", "", name => this.plugin.createPlaylist(name));
    });
    c.createEl("h3", { text: "Playlists", cls: "aura-section-title" });
    this.plugin.data.playlists.forEach(p => {
      const row = c.createDiv({ cls: "aura-list-row" });
      const info = row.createDiv({ cls: "aura-list-info" });
      info.createDiv({ text: p.name, cls: "aura-list-title" });
      info.createDiv({ text: `${p.tracks.length} tracks`, cls: "aura-muted" });
      makeButton(row, "Play playlist", "play", "aura-tiny", () => void this.plugin.playPlaylist(p.name));
      if (p.name === "All Music") return;
      makeButton(row, "Rename playlist", "pencil", "aura-tiny", () => askName(this.plugin.app, "Rename playlist", p.name, name => this.plugin.renamePlaylist(p.name, name)));
      makeButton(row, "Delete playlist", "trash-2", "aura-tiny", () => new AuraModal(this.plugin.app, `Delete "${p.name}"?`, (el, close) => {
        el.createEl("p", { text: "Your audio files stay in the vault." });
        el.createEl("button", { cls: "mod-warning", text: "Delete playlist" }).addEventListener("click", () => { close(); this.plugin.deletePlaylist(p.name); });
      }).open());
    });
    c.createEl("h3", { text: "Music library", cls: "aura-section-title" });
    const search = c.createEl("input", { cls: "aura-search", attr: { type: "search", placeholder: "Search your music…" } });
    const list = c.createDiv({ cls: "aura-track-list" });
    const renderTracks = (query = "") => {
      list.empty();
      const files = query.trim()
        ? this.plugin.searchVault(query)
        : this.plugin.data.tracks.map(t => this.plugin.app.vault.getAbstractFileByPath(t.path)).filter((f): f is TFile => f instanceof TFile);
      if (!files.length) list.createDiv({ cls: "aura-empty", text: query.trim() ? "No matching audio found in your vault." : "No tracks yet. Scan your vault to find audio files." });
      files.forEach(file => {
        const track = this.plugin.findTrack(file.path) || { path: file.path, title: titleFromPath(file.path), plays: 0 };
        const row = list.createDiv({ cls: `aura-track-row ${track.path === this.plugin.data.currentTrack ? "is-current" : ""}` });
        const text = row.createDiv({ cls: "aura-track-info" });
        text.createDiv({ cls: "aura-track-name", text: track.title });
        text.createDiv({ cls: "aura-muted aura-path", text: track.path });
        makeButton(row, "Play track", "play", "aura-tiny", () => void this.plugin.playTrack(file.path));
        makeButton(row, this.plugin.data.favorites.includes(track.path) ? "Unfavorite" : "Favorite", "heart", this.plugin.data.favorites.includes(track.path) ? "is-active aura-tiny" : "aura-tiny", () => this.plugin.toggleFavorite(track.path));
        makeButton(row, "Add to queue", "list-plus", "aura-tiny", () => this.plugin.addToQueue(track.path));
        makeButton(row, "Add to playlist", "folder-plus", "aura-tiny", () => {
          const names = this.plugin.data.playlists.map(p => p.name).filter(n => n !== "All Music");
          new AuraModal(this.plugin.app, "Add to playlist", (el, close) => {
            if (!names.length) el.createDiv({ cls: "aura-empty", text: "Create a playlist first with New playlist." });
            names.forEach(name => el.createEl("button", { cls: "aura-action", text: name }).addEventListener("click", () => {
              close(); this.plugin.addToPlaylist(name, track.path); new Notice(`Aura: added to ${name}.`);
            }));
          }).open();
        });
      });
    };
    search.addEventListener("input", () => renderTracks(search.value));
    renderTracks();
    c.createEl("h3", { text: "Up next", cls: "aura-section-title" });
    const queue = c.createDiv({ cls: "aura-queue" });
    if (this.plugin.data.queue.length) queue.createEl("button", { cls: "aura-action", text: "Clear queue" }).addEventListener("click", () => this.plugin.clearQueue());
    if (!this.plugin.data.queue.length) queue.createDiv({ cls: "aura-empty", text: "Your queue is empty." });
    this.plugin.data.queue.forEach((path, i) => queue.createDiv({ cls: "aura-queue-row", text: `${i + 1}. ${this.plugin.findTrack(path)?.title || titleFromPath(path)}` }));
    const stats = c.createDiv({ cls: "aura-stats" });
    const totalPlays = this.plugin.data.tracks.reduce((sum, t) => sum + (t.plays || 0), 0);
    stats.setText(`${this.plugin.data.tracks.length} tracks · ${totalPlays} plays · ${this.plugin.data.favorites.length} favorites`);
    searches().forEach((input, i) => {
      if (!before[i]) return;
      input.value = before[i].value;
      input.dispatchEvent(new Event("input"));
      if (before[i].focused) input.focus();
    });
    c.scrollTop = scroll;
  }
}

class AuraSettingTab extends PluginSettingTab {
  plugin: AuraPlugin;
  constructor(app: App, plugin: AuraPlugin) { super(app, plugin); this.plugin = plugin; }
  private rows() {
    return [
      { name: "Default volume", desc: "Volume from 0 to 100%.", render: (setting: Setting) => { setting.addSlider(s => s.setLimits(0, 1, 0.01).setValue(this.plugin.data.settings.volume).onChange(v => { this.plugin.data.settings.volume = v; this.plugin.audio.volume = v; this.plugin.saveSoon(); })); } },
      { name: "Playback speed", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ "0.5": "0.5×", "0.75": "0.75×", "1": "1×", "1.25": "1.25×", "1.5": "1.5×", "1.75": "1.75×", "2": "2×" }).setValue(String(this.plugin.data.settings.speed)).onChange(v => { this.plugin.setSpeed(Number(v)); })); } },
      { name: "Default repeat mode", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ off: "Off", one: "One track", all: "All tracks" }).setValue(this.plugin.data.settings.repeat).onChange(v => { this.plugin.data.settings.repeat = v as RepeatMode; this.plugin.audio.loop = v === "one"; this.plugin.saveSoon(); this.plugin.refreshViews(); })); } },
      { name: "Autoplay on plugin load", desc: "May be blocked by Obsidian or the operating system.", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.autoplay).onChange(v => { this.plugin.data.settings.autoplay = v; this.plugin.saveSoon(); })); } },
      { name: "Remember playback position", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.rememberPosition).onChange(v => { this.plugin.data.settings.rememberPosition = v; this.plugin.saveSoon(); })); } },
      { name: "Show status bar", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.showStatusBar).onChange(v => { this.plugin.data.settings.showStatusBar = v; this.plugin.saveSoon(); new Notice("Reload Obsidian to update the status bar item."); })); } },
      { name: "Audio folder", desc: "Optional folder for organizing music. Leave blank to scan the whole vault.", render: (setting: Setting) => { setting.addText(t => t.setPlaceholder("System/Music").setValue(this.plugin.data.settings.audioFolder).onChange(v => { this.plugin.data.settings.audioFolder = v.trim(); this.plugin.saveSoon(); })); } },
      { name: "Sleep timer", desc: "Current timer duration in minutes; choose 0 to disable.", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ "0": "Off", "5": "5 minutes", "10": "10 minutes", "15": "15 minutes", "30": "30 minutes", "45": "45 minutes", "60": "60 minutes", "90": "90 minutes" }).setValue(String(this.plugin.data.settings.sleepMinutes)).onChange(v => this.plugin.setSleep(Number(v)))); } },
      { name: "Scan vault", desc: "Find supported audio files in your vault and add them to All Music.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Scan now").onClick(() => void this.plugin.scanVault())); } },
      { name: "Export library data", desc: "Download playlists, favorites, and track metadata as JSON.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Export JSON").onClick(() => {
      const blob = new Blob([JSON.stringify(this.plugin.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob); const a = createEl("a"); a.href = url; a.download = "aura-library.json"; a.click(); URL.revokeObjectURL(url);
    })); } },
      { name: "Import library data", desc: "Import an Aura JSON backup. This replaces current Aura library data.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Import JSON").onClick(() => {
      const input = createEl("input"); input.type = "file"; input.accept = "application/json";
      input.onchange = async () => {
        const file = input.files?.[0]; if (!file) return;
        try {
          const parsed = JSON.parse(await file.text()) as Partial<AuraData>;
          if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.playlists)) throw new Error("Invalid Aura backup");
          this.plugin.data = { ...this.plugin.data, ...parsed, settings: { ...this.plugin.data.settings, ...(parsed.settings || {}) } };
          await this.plugin.saveData(this.plugin.data); this.plugin.refreshViews(); new Notice("Aura library imported.");
        } catch { new Notice("Aura: invalid JSON backup."); }
      };
      input.click();
    })); } },
    ];
  }
  // Obsidian 1.13+ renders from this list and includes it in settings search.
  getSettingDefinitions() { return this.rows(); }
  // Older versions call display().
  display() {
    this.containerEl.empty();
    for (const row of this.rows()) {
      const setting = new Setting(this.containerEl).setName(row.name);
      if (row.desc) setting.setDesc(row.desc);
      row.render(setting);
    }
  }
}
