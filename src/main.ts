import {
  App, ItemView, MarkdownPostProcessorContext, MarkdownRenderChild, Notice, Platform,
  Plugin, PluginSettingTab, Setting, TFile, TFolder, Vault, WorkspaceLeaf, setIcon
} from "obsidian";
import { AuraModal, Features, SMART, pickFiles } from "./features";
import { NOW_VIEW, NowPlayingView } from "./nowplaying";
import { Extra, Meta, appendUnder, cleanExtra, fill, mapPaths, readGain, readMore } from "./logic";
export { AudioEngine } from "./engine";
export * from "./logic";
export { Features, NowPlayingView };

const VIEW_TYPE = "aura-player-view";
const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "opus", "flac", "webm"]);

const EXT = "ext:";
interface Dirent { name: string; isDirectory(): boolean; isFile(): boolean; }
interface FileHandle { read(into: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>; close(): Promise<void>; }
interface NodeFs {
  statSync(path: string): unknown;
  existsSync(path: string): boolean;
  readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  promises: {
    readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
    readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>;
    open(path: string, flags: string): Promise<FileHandle>;
  };
}
interface NodePath { join(...parts: string[]): string; }
interface NodeOs { homedir(): string; userInfo(): { username: string }; }
const nodeRequire = <T,>(name: string): T => (window as unknown as { require(n: string): unknown }).require(name) as T;
const G = "\u0000"; // marks built-in lists, so no playlist name can collide with them
const FAVORITES = `${G}Favorites`, RECENT = `${G}recent`, PAGE = 100;
type RepeatMode = "off" | "one" | "all";
export interface Track extends Meta { albumGain?: number; path: string; tagged?: number; mtime?: number; at?: number; duration?: number; favorite?: boolean; plays?: number; lastPlayed?: number; added?: number; }
interface Playlist { name: string; tracks: string[]; folder?: string; }
interface AuraSettings {
  volume: number; speed: number; autoplay: boolean; rememberPosition: boolean;
  repeat: RepeatMode; audioFolder: string; showStatusBar: boolean; sleepMinutes: number; log: boolean; logFolder: string; resumeMinutes: number;
}
interface AuraData {
  settings: AuraSettings; tracks: Track[]; playlists: Playlist[]; currentTrack: string;
  position: number; favorites: string[]; history: string[]; queue: string[];
  shuffle: boolean; context: string; schema?: number; x: Extra;
}
const DEFAULT_SETTINGS: AuraSettings = {
  volume: 0.75, speed: 1, autoplay: false, rememberPosition: true,
  repeat: "all", audioFolder: "", showStatusBar: true, sleepMinutes: 0, log: false, logFolder: "", resumeMinutes: 10
};
const DEFAULT_DATA: AuraData = {
  settings: DEFAULT_SETTINGS, tracks: [], playlists: [{ name: "All Music", tracks: [] }, { name: "Focus", tracks: [] }],
  currentTrack: "", position: 0, favorites: [], history: [], queue: [], shuffle: false, context: "", x: cleanExtra({})
};

function cloneData<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }

const MIME: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", webm: "audio/webm" };
const dayName = () => { const d = new Date(), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const sec = Math.floor(value);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
function titleFromPath(path: string): string {
  const name = path.split("/").pop() || path;
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
}
const chars = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...Array.from(b.subarray(at, at + n)));
const uint = (b: Uint8Array, at: number, n = 4, bits = 8) => { let v = 0; for (let k = 0; k < n; k++) v = v * (1 << bits) + b[at + k]; return v; };
function indexOfText(b: Uint8Array, word: string, from = 0) {
  for (let i = b.indexOf(word.charCodeAt(0), from); i >= 0; i = b.indexOf(word.charCodeAt(0), i + 1)) if (chars(b, i, word.length) === word) return i;
  return -1;
}
function id3Frames(b: Uint8Array) {
  const frames: { id: string; start: number; end: number }[] = [];
  if (chars(b, 0, 3) !== "ID3") return frames;
  const v = b[3], total = Math.min(b.length, uint(b, 6, 4, 7) + 10), head = v === 2 ? 6 : 10;
  let pos = 10;
  if (v > 2 && b[5] & 64) pos += v === 4 ? uint(b, 10, 4, 7) : uint(b, 10) + 4;
  while (pos + head <= total && b[pos]) {
    const size = v === 2 ? uint(b, pos + 3, 3) : uint(b, pos + 4, 4, v === 4 ? 7 : 8);
    frames.push({ id: chars(b, pos, v === 2 ? 3 : 4), start: pos + head, end: pos + head + size });
    pos += head + size;
  }
  return frames;
}
function flacBlocks(b: Uint8Array) {
  const blocks: { type: number; start: number; end: number }[] = [];
  for (let pos = 4; pos + 4 <= b.length;) {
    const end = pos + 4 + uint(b, pos + 1, 3);
    blocks.push({ type: b[pos] & 127, start: pos + 4, end });
    if (b[pos] & 128) break;
    pos = end;
  }
  return blocks;
}
export function readTags(b: Uint8Array): { title?: string; artist?: string; album?: string } {
  const out: { title?: string; artist?: string; album?: string } = {};
  const text = (from: number, len: number, enc = "utf-8") => new TextDecoder(enc).decode(b.subarray(from, from + len)).replace(/\0/g, "").trim();
  const v1 = b.length >= 128 && chars(b, b.length - 128, 3) === "TAG";
  if (chars(b, 0, 3) === "ID3" || v1) {
    const names: Record<string, "title" | "artist" | "album"> = { TIT2: "title", TT2: "title", TPE1: "artist", TP1: "artist", TALB: "album", TAL: "album" };
    for (const f of id3Frames(b)) {
      const key = names[f.id];
      if (!key) continue;
      const enc = b[f.start] === 1 && b[f.start + 1] === 254 ? "utf-16be" : ["windows-1252", "utf-16", "utf-16be", "utf-8"][b[f.start]] || "utf-8";
      out[key] = text(f.start + 1, f.end - f.start - 1, enc);
    }
    if (v1) ([["title", 125], ["artist", 95], ["album", 65]] as const).forEach(([key, back]) => { if (!out[key]) out[key] = text(b.length - back, 30, "windows-1252"); });
    return out;
  }
  if (chars(b, 0, 4) === "fLaC") { const blocks = flacBlocks(b); b = b.subarray(0, blocks.length ? blocks[blocks.length - 1].end : b.length); }
  else if (chars(b, 0, 4) === "OggS") b = b.subarray(0, 8e6);
  else if (chars(b, 4, 4) !== "ftyp") b = b.subarray(0, 524288);
  const comment = (name: string) => {
    for (let i = 4; i < b.length - name.length; i++) {
      if (b[i - 1] || b[i - 2]) continue; // a field starts right after its 4-byte length
      let k = 0;
      while (k < name.length && (name[k] === "=" ? b[i + k] === 61 : (b[i + k] | 32) === (name.charCodeAt(k) | 32))) k++;
      if (k === name.length) return i;
    }
    return -1;
  };
  for (const [key, mp4, vorbis] of [["title", "\u00a9nam", "TITLE="], ["artist", "\u00a9ART", "ARTIST="], ["album", "\u00a9alb", "ALBUM="]] as const) {
    let i = indexOfText(b, mp4);
    if (i >= 0 && chars(b, i + 8, 4) === "data") out[key] = text(i + 20, uint(b, i + 4) - 16);
    else if ((i = comment(vorbis)) >= 4) {
      const len = (b[i - 4] | (b[i - 3] << 8)) - vorbis.length;
      if (len > 0 && len < 1000) out[key] = text(i + vorbis.length, len);
    }
  }
  return out;
}
/** Returns only the picture's own bytes, using its stored length. */
export function findImage(b: Uint8Array): { data: Uint8Array; type: string } | null {
  const pick = (start: number, end: number) => {
    const sig = chars(b, start, 12);
    const type = sig.startsWith("\u00ff\u00d8\u00ff") ? "image/jpeg" : sig.startsWith("\u0089PNG") ? "image/png" : sig.startsWith("GIF8") ? "image/gif" : sig.slice(8) === "WEBP" ? "image/webp" : "";
    return type && end <= b.length ? { data: b.slice(start, end), type } : null;
  };
  const picture = (p: number) => { // FLAC picture block
    let q = p + 8 + uint(b, p + 4);
    q += 20 + uint(b, q);
    return pick(q + 4, q + 4 + uint(b, q));
  };
  if (chars(b, 0, 3) === "ID3") {
    for (const f of id3Frames(b)) {
      if (f.id !== "APIC" && f.id !== "PIC") continue;
      for (let i = f.start; i < Math.min(f.end, f.start + 600); i++) { const found = pick(i, f.end); if (found) return found; }
    }
    return null;
  }
  if (chars(b, 0, 4) === "fLaC") { const block = flacBlocks(b).find(x => x.type === 6); return block ? picture(block.start) : null; }
  if (chars(b, 0, 4) === "OggS") { // join the pages, then decode the base64 picture comment
    const bytes: number[] = [];
    for (let i = 0; chars(b, i, 4) === "OggS" && bytes.length < 8e6;) {
      const count = b[i + 26];
      let size = 0;
      for (let k = 0; k < count; k++) size += b[i + 27 + k];
      const body = i + 27 + count;
      for (let k = body; k < body + size; k++) bytes.push(b[k]);
      i = body + size;
    }
    const all = Uint8Array.from(bytes), key = "METADATA_BLOCK_PICTURE=", at = indexOfText(all, key);
    if (at < 4) return null;
    const length = (all[at - 4] | (all[at - 3] << 8) | (all[at - 2] << 16)) - key.length;
    try { return findImage(Uint8Array.from(atob(new TextDecoder().decode(all.subarray(at + key.length, at + key.length + length))), c => c.charCodeAt(0))); }
    catch { return null; }
  }
  if (chars(b, 8, 6) === "image/") return picture(0);
  const covr = indexOfText(b, "covr");
  return covr >= 0 && chars(b, covr + 8, 4) === "data" ? pick(covr + 20, covr + 4 + uint(b, covr + 4)) : null;
}
function makeButton(parent: HTMLElement, label: string, icon: string, cls: string, action: () => void): HTMLButtonElement {
  const button = parent.createEl("button", { cls: `aura-btn ${cls}`, attr: { "aria-label": label, title: label } });
  setIcon(button, icon);
  button.addEventListener("click", action);
  return button;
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

export function linkEmbed(input: string): string | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id: string | null | undefined;
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host === "youtube.com") id = u.searchParams.get("v") ?? u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
  else return null;
  // "videoseries" is YouTube's placeholder for a playlist embed, not a video id
  const video = id && id !== "videoseries" && /^[\w-]{11}$/.test(id) ? id : "";
  // the length rule skips Watch later (WL) and Liked videos (LL, LM), which need a sign-in
  const found = u.searchParams.get("list") ?? "";
  // mixes (RD…) only play when the link also names a video
  const list = /^[\w-]{10,}$/.test(found) && (video || !found.startsWith("RD")) ? found : "";
  if (!video && !list) return null;
  return `https://www.youtube.com/embed/${video || "videoseries"}?${list ? `list=${list}&` : ""}autoplay=1`;
}

// Runs inside the desktop web view, on YouTube's player element ("toggle" is Aura's own name).
export function linkScript(func: string, args: (number | boolean)[] = []): string {
  return `(()=>{const p=document.getElementById("movie_player");if(!p)return;let f=${JSON.stringify(func)};if(f==="toggle")f=[1,3].includes(p.getPlayerState())?"pauseVideo":"playVideo";p[f]?.(...${JSON.stringify(args)})})()`;
}

// What the YouTube player last reported about itself.
interface LinkInfo { state: number; time: number; duration: number; muted: boolean; index: number; }
const LINK_STATE = `(()=>{const p=document.getElementById("movie_player");if(!p||!p.getPlayerState){const v=document.querySelector("video");return v?JSON.stringify({state:v.ended?0:v.paused?2:1,time:v.currentTime,duration:v.duration,muted:v.muted}):""}return JSON.stringify({state:p.getPlayerState(),time:p.getCurrentTime(),duration:p.getDuration(),muted:p.isMuted(),index:p.getPlaylistIndex?.()})})()`;
interface LinkControl { el: HTMLElement; info?: LinkInfo; send(func: string, args?: (number | boolean)[]): void; close(): void; }

export default class AuraPlugin extends Plugin {
  data: AuraData = cloneData(DEFAULT_DATA);
  audio!: HTMLAudioElement;
  link: LinkControl | null = null;
  private get activeLink() { return this.link?.el.isConnected ? this.link : null; }
  get position() { return this.activeLink ? this.activeLink.info?.time ?? 0 : this.audio.currentTime || 0; }
  get length() { const n = this.activeLink ? this.activeLink.info?.duration ?? 0 : this.audio.duration; return Number.isFinite(n) ? n : 0; }
  get playing() { return this.activeLink ? [1, 3].includes(this.activeLink.info?.state ?? -1) : !this.audio.paused; }
  get muted() { return this.activeLink ? this.activeLink.info?.muted ?? this.audio.muted : this.audio.muted; }
  seekTo(time: number) {
    const link = this.activeLink, to = Math.max(0, time);
    if (!link) { this.audio.currentTime = to; return; }
    link.send("seekTo", [to, true]);
    if (link.info) link.info.time = to;
  }
  seekBy(seconds: number) { this.seekTo(this.position + seconds); }
  pause() { if (this.activeLink) this.activeLink.send("pauseVideo"); else this.audio.pause(); }
  sleepTimer: number | null = null;
  statusEl: HTMLElement | null = null;
  statusInterval: number | null = null;
  private saveTimer: number | null = null;
  private isUnloading = false;
  openList = "";
  private back: string[] = [];
  private forward: string[] = [];
  private seen = new Set<string>();
  private anchor = "";
  private fade: number | null = null;
  private started = false;
  private heard = 0;
  private lastTime = 0;
  private logged = false;
  private openLinks = new Map<() => void, (e: MessageEvent) => void>();
  private wanted = false;
  private queuedTags = 0;
  private sleepEnd = 0;
  private errors = 0;
  private viewTimer: number | null = null;
  private tagChain: Promise<void> = Promise.resolve();
  private index = new Map<string, Track>();
  private indexed: Track[] | null = null;
  private indexSize = 0;
  private cards = new Map<HTMLElement, boolean>();
  private art = new Map<string, string>();
  aura = new Features(this);
  private backup: unknown = null;
  private scanning = false;
  private cancelScan = false;
  private showRemaining = false;
  get fading() { return this.fade !== null; }

  async onload() {
    await this.loadDataSafe();
    if (this.backup) { // keep the pre-1.9 data, once, before anything is rewritten
      const copy = `${this.manifest.dir}/data-backup-before-1.9.json`;
      try { if (!await this.app.vault.adapter.exists(copy)) await this.app.vault.adapter.write(copy, JSON.stringify(this.backup, null, 2)); }
      catch { new Notice("Aura: could not back up your old data."); }
      this.backup = null;
    }
    this.openList = this.data.x.options.landing;
    this.audio = new Audio();
    this.audio.preload = "metadata";
    this.audio.volume = this.data.settings.volume;
    this.audio.defaultPlaybackRate = this.data.settings.speed;
    this.audio.playbackRate = this.data.settings.speed;
    this.data.settings.sleepMinutes = 0; // timers do not survive a restart
    this.registerAudioEvents();

    this.registerView(VIEW_TYPE, (leaf) => new AuraView(leaf, this));
    if (this.data.x.options.ribbon) this.addRibbonIcon("audio-lines", "Open Aura Music Player", () => this.activateView());
    this.registerView(NOW_VIEW, leaf => new NowPlayingView(leaf, this));
    const more: [string, string, () => void][] = [
      ["now-playing", "Open Now Playing", () => void this.openNowPlaying()], ["insights", "Open Aura Insights", () => this.aura.insights()],
      ["smart-playlists", "Smart playlists", () => this.aura.smartLists()], ["playlist-tools", "Playlist tools", () => this.aura.playlistTools()],
      ["select", "Select songs", () => this.aura.select()], ["bookmarks", "Bookmarks and annotations", () => this.aura.bookmarks()],
      ["bookmark", "Bookmark this moment", () => this.aura.bookmark()], ["details", "Current track details", () => this.aura.details()],
      ["lyrics", "Edit lyrics for this track", () => this.aura.editLyrics()], ["favorite", "Toggle favorite", () => { if (this.data.currentTrack) this.toggleFavorite(this.data.currentTrack); }],
      ["atmosphere", "Choose a playlist for this note or folder", () => this.aura.atmosphere()], ["diagnostics", "Diagnostics", () => this.aura.diagnostics()],
      ["clear-queue", "Clear queue", () => this.clearQueue()], ["cancel-scan", "Cancel library scan", () => { this.cancelScan = true; }],
      ["seek-forward", "Seek forward 10 seconds", () => { this.seekBy(10); }], ["seek-back", "Seek back 10 seconds", () => { this.seekBy(-10); }]
    ];
    more.forEach(([id, name, callback]) => this.addCommand({ id, name, callback }));
    this.addCommand({ id: "open-player", name: "Open Aura player", callback: () => this.activateView() });
    this.addCommand({ id: "play-pause", name: "Play / pause", callback: () => this.togglePlayback() });
    this.addCommand({ id: "stop", name: "Stop playback", callback: () => this.stop() });
    this.addCommand({ id: "next", name: "Next track", callback: () => this.next() });
    this.addCommand({ id: "previous", name: "Previous track", callback: () => this.previous() });
    this.addCommand({ id: "scan", name: "Scan vault for audio", callback: () => this.scanVault() });
    this.addCommand({ id: "shuffle", name: "Toggle shuffle", callback: () => { this.toggleShuffle(); new Notice(`Aura shuffle ${this.data.shuffle ? "on" : "off"}`); } });
    this.addCommand({ id: "repeat", name: "Cycle repeat mode", callback: () => this.cycleRepeat() });

    this.registerMarkdownCodeBlockProcessor("aura-player", (source, el, ctx) => this.renderEmbed(source, el, ctx));
    // Friendly one-line wikilink embed: ![[Aura: Music-player]]
    // Obsidian renders wikilinks as .internal-embed elements; replace only this reserved target.
    this.registerMarkdownPostProcessor((el) => this.mountWikilinks(el));
    let frame = 0;
    const docs = new Set<Document>([activeDocument]);
    const mount = () => docs.forEach(d => {
      this.mountWikilinks(d.body);
      d.body.querySelectorAll<HTMLElement>(".aura-embed").forEach(el => { if (!this.cards.has(el)) { this.cards.set(el, true); this.updateEmbed(el); } });
    });
    const observer = new MutationObserver(() => {
      if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; mount(); });
    });
    observer.observe(activeDocument.body, { childList: true, subtree: true });
    this.registerEvent(this.app.workspace.on("window-open", (_, win) => { docs.add(win.document); observer.observe(win.document.body, { childList: true, subtree: true }); mount(); }));
    this.registerEvent(this.app.workspace.on("window-close", (_, win) => { docs.delete(win.document); }));
    this.register(() => { observer.disconnect(); window.cancelAnimationFrame(frame); docs.forEach(d => d.querySelectorAll(".aura-wikilink-embed").forEach(e => e.remove())); });
    this.app.workspace.onLayoutReady(() => this.mountWikilinks(activeDocument.body));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.movePath(oldPath, file.path)));
    this.registerEvent(this.app.vault.on("delete", file => this.removePath(file.path)));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFile) || !AUDIO_EXTENSIONS.has(file.extension.toLowerCase())) return;
      const item = (title: string, icon: string, run: () => void) => menu.addItem(i => i.setTitle(`Aura: ${title}`).setIcon(icon).onClick(() => { this.ensureTrack(file); run(); }));
      item("Play", "play", () => void this.playTrack(file.path, ""));
      item("Play next", "list-start", () => this.addToQueue(file.path, true));
      item("Add to queue", "list-plus", () => this.addToQueue(file.path));
    }));
    this.addCommand({ id: "add-from-device", name: "Add songs from device", callback: () => this.addFromDevice() });
    this.addCommand({ id: "scan-storage", name: "Scan internal storage and drives", callback: () => this.confirmStorageScan() });
    this.addCommand({ id: "export-m3u", name: "Export current list as M3U", callback: () => void this.exportM3U() });
    this.addCommand({ id: "volume-up", name: "Volume up", callback: () => { this.setVolume(this.audio.volume + 0.1); this.refreshViews(); } });
    this.addCommand({ id: "volume-down", name: "Volume down", callback: () => { this.setVolume(this.audio.volume - 0.1); this.refreshViews(); } });
    this.addCommand({ id: "mute", name: "Mute / unmute", callback: () => this.toggleMute() });
    this.addCommand({ id: "timestamp", name: "Copy timestamp link", callback: () => this.timestampLink() });
    this.addCommand({ id: "focus", name: "Start focus session", callback: () => this.aura.focusSession() });
    this.addCommand({ id: "play-note", name: "Play this note's audio links", callback: () => { const f = this.app.workspace.getActiveFile(); if (f) void this.playPlaylist(`${G}note:${f.path}`); } });
    this.registerObsidianProtocolHandler("aura", params => {
      const at = Number(params.t) || 0;
      void this.playTrack(params.file, "").then(() => { if (this.data.currentTrack === params.file) this.audio.currentTime = at; });
    });
    this.registerEvent(this.app.workspace.on("file-open", file => {
      const front = file && this.app.metadataCache.getFileCache(file)?.frontmatter;
      const name = file ? this.aura.playlistFor(file) : undefined;
      if (!name || (!this.data.playlists.some(p => p.name === name) && !this.aura.smart(name))) return;
      if (front?.["aura-autoplay"] === true) { if (this.data.context !== this.listKey(name) || !this.started) void this.playPlaylist(name); return; }
      const message = createFragment();
      message.createSpan({ text: `Aura: tap to play “${name}” for this note.` }).addEventListener("click", () => void this.playPlaylist(name));
      new Notice(message, 8000);
    }));
    this.app.workspace.onLayoutReady(() => this.registerEvent(this.app.vault.on("create", file => {
      if (file instanceof TFile && AUDIO_EXTENSIONS.has(file.extension.toLowerCase()) && this.inSources(file.path)) { this.ensureTrack(file); this.refreshViews(); }
    })));
    if ("mediaSession" in navigator) {
      const keys: [MediaSessionAction, () => void][] = [["play", () => { if (!this.playing) void this.togglePlayback(); }], ["pause", () => this.pause()], ["nexttrack", () => void this.next()], ["previoustrack", () => void this.previous()]];
      keys.forEach(([key, run]) => navigator.mediaSession.setActionHandler(key, run));
      navigator.mediaSession.setActionHandler("seekto", d => { if (d.seekTime !== undefined) this.seekTo(d.seekTime); });
      this.register(() => navigator.mediaSession.setActionHandler("seekto", null));
      const skips: [MediaSessionAction, () => void][] = [["seekforward", () => this.seekBy(10)], ["seekbackward", () => this.seekBy(-10)], ["stop", () => this.stop()]];
      skips.forEach(([key, run]) => { try { navigator.mediaSession.setActionHandler(key, run); this.register(() => navigator.mediaSession.setActionHandler(key, null)); } catch { /* not supported here */ } });
      this.register(() => keys.forEach(([key]) => navigator.mediaSession.setActionHandler(key, null)));
    }
    this.register(() => { this.endFade(); this.aura.dispose(); this.clearArt(); });
    this.addSettingTab(new AuraSettingTab(this.app, this));
    if (this.data.settings.showStatusBar) this.createStatusBar();
    if (this.data.currentTrack) {
      const track = this.findTrack(this.data.currentTrack);
      if (track) {
        if (this.direct(track.path)) this.audio.src = this.app.vault.adapter.getResourcePath(track.path);
        else await this.setSource(track.path);
        this.audio.currentTime = this.data.settings.rememberPosition ? Math.max(0, this.data.position || 0) : 0;
        if (this.data.settings.autoplay) void this.audio.play().catch(() => new Notice("Aura: press Play to start audio (autoplay may be blocked)."));
      }
    }
    this.refreshViews();
  }

  onunload() {
    this.isUnloading = true;
    this.persistPosition();
    void this.saveData(this.data);
    if (this.viewTimer !== null) window.clearTimeout(this.viewTimer);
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
      queue: Array.isArray(saved?.queue) ? saved.queue : [],
      x: cleanExtra(saved?.x)
    };
    const d = this.data, s = d.settings;
    const strings = (v: unknown[]) => v.filter((x): x is string => typeof x === "string");
    const within = (v: unknown, def: number, min: number, max: number) => typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
    s.volume = within(s.volume, DEFAULT_SETTINGS.volume, 0, 1);
    s.speed = within(s.speed, DEFAULT_SETTINGS.speed, 0.5, 2);
    d.position = within(d.position, 0, 0, 1e7);
    d.tracks = d.tracks.filter(t => t && typeof t.path === "string");
    d.tracks.forEach(t => { if (typeof t.title !== "string") t.title = titleFromPath(t.path); });
    d.playlists = d.playlists.filter(p => p && typeof p.name === "string").map(p => ({ ...p, tracks: Array.isArray(p.tracks) ? strings(p.tracks) : [] }));
    d.favorites = strings(d.favorites); d.history = strings(d.history); d.queue = strings(d.queue);
    if (typeof d.context !== "string") d.context = "";
    if (typeof d.currentTrack !== "string") d.currentTrack = "";
    if (saved && !saved.x) this.backup = cloneData(saved);
    const old = this.data.context;
    if (old && !this.data.playlists.some(x => x.name === old)) {
      if (old === "\u2605 Favorites") this.data.context = FAVORITES;
      else if (/^(artist|album|genre|folder|note):/.test(old)) this.data.context = G + old;
    }
    if (this.data.schema !== 2) { // 1.6.0 saved 0 as its default
      if (!this.data.settings.resumeMinutes) this.data.settings.resumeMinutes = 10;
      this.data.schema = 2;
    }
  }

  importData(raw: Partial<AuraData>) {
    if (!raw || !Array.isArray(raw.tracks) || !Array.isArray(raw.playlists)) throw new Error("Invalid Aura backup");
    const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    const num = (v: unknown, d: number, min: number, max: number) => typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
    const tracks = raw.tracks.filter(t => t && typeof t.path === "string").map(t => ({ ...t, title: typeof t.title === "string" ? t.title : titleFromPath(t.path), artist: typeof t.artist === "string" ? t.artist : undefined, plays: num(t.plays, 0, 0, 1e9) }));
    const s: Partial<AuraSettings> = raw.settings || {}, d = DEFAULT_SETTINGS;
    const flag = (v: unknown, def: boolean) => typeof v === "boolean" ? v : def;
    this.data = {
      settings: { volume: num(s.volume, d.volume, 0, 1), speed: num(s.speed, d.speed, 0.5, 2), autoplay: flag(s.autoplay, d.autoplay), rememberPosition: flag(s.rememberPosition, d.rememberPosition), repeat: s.repeat === "off" || s.repeat === "one" ? s.repeat : "all", audioFolder: typeof s.audioFolder === "string" ? s.audioFolder : "", showStatusBar: flag(s.showStatusBar, d.showStatusBar), sleepMinutes: 0, log: flag(s.log, false), logFolder: typeof s.logFolder === "string" ? s.logFolder : "", resumeMinutes: num(s.resumeMinutes, 10, 0, 600) },
      tracks, playlists: raw.playlists.filter(p => p && typeof p.name === "string").map(p => ({ name: p.name, tracks: strings(p.tracks) })),
      currentTrack: typeof raw.currentTrack === "string" ? raw.currentTrack : "", position: num(raw.position, 0, 0, 1e7),
      favorites: strings(raw.favorites), history: strings(raw.history), queue: strings(raw.queue), shuffle: raw.shuffle === true, schema: 2, x: cleanExtra(raw.x), context: typeof raw.context === "string" ? raw.context : ""
    };
    this.wanted = false; this.back = []; this.forward = []; this.seen.clear(); this.openList = ""; this.setSleep(0);
    this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load();
    this.audio.volume = this.data.settings.volume; this.audio.defaultPlaybackRate = this.audio.playbackRate = this.data.settings.speed;
    const track = this.currentTrack;
    if (track) void this.setSource(track.path).then(ok => { if (ok) this.audio.currentTime = this.data.position; });
  }
  saveSoon() {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => { this.saveTimer = null; void this.saveData(this.data); }, 350);
  }
  private persistPosition() {
    if (this.audio) this.keepPlace();
    if (this.data.settings.rememberPosition && this.audio && Number.isFinite(this.audio.currentTime)) {
      this.data.position = this.audio.currentTime;
      void this.saveData(this.data);
    }
  }
  private wake: { release(): Promise<void> } | null = null;
  async stayAwake(on: boolean) {
    const api = (navigator as unknown as { wakeLock?: { request(type: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
    const held = this.wake; this.wake = null;
    await held?.release().catch(() => undefined);
    if (!on || !api || !this.data.x.options.keepAwake) return;
    try { const lock = await api.request("screen"); if (this.audio.paused) await lock.release(); else this.wake = lock; } catch { /* not allowed right now */ }
  }
  private registerAudioEvents() {
    this.audio.addEventListener("play", () => void this.stayAwake(true));
    this.audio.addEventListener("pause", () => void this.stayAwake(false));
    this.registerDomEvent(document, "visibilitychange", () => { if (!document.hidden && !this.audio.paused) void this.stayAwake(true); });
    this.registerDomEvent(window, "message", (e: MessageEvent) => this.openLinks.forEach(hear => hear(e)));
    this.audio.addEventListener("play", () => [...this.openLinks.keys()].forEach(close => close()));
    this.audio.addEventListener("timeupdate", () => { this.countListening(); this.aura.engine.tick(); if ("mediaSession" in navigator && Number.isFinite(this.audio.duration)) navigator.mediaSession.setPositionState?.({ duration: this.audio.duration, position: Math.min(this.audio.currentTime, this.audio.duration), playbackRate: this.audio.playbackRate }); this.persistPositionThrottled(); this.refreshProgressDisplays(); });
    this.audio.addEventListener("play", () => { this.started = true; this.aura.engine.apply(); this.refreshStatus(); });
    this.audio.addEventListener("seeking", () => this.aura.engine.cut());
    this.audio.addEventListener("waiting", () => this.refreshStatus());
    this.audio.addEventListener("pause", () => { this.aura.engine.cut(); this.persistPosition(); this.refreshStatus(); });
    this.audio.addEventListener("ended", () => { const done = this.currentTrack; if (done) delete done.at; this.heard = 0; this.logged = false; if (this.data.settings.repeat === "one" && !this.data.queue.length) { this.audio.currentTime = 0; void this.audio.play(); return; } void this.next(true); });
    this.audio.addEventListener("loadedmetadata", () => { const t = this.currentTrack; if (t) t.duration = this.audio.duration; this.refreshStatus(); });
    this.audio.addEventListener("playing", () => { this.errors = 0; this.refreshStatus(); });
    this.audio.addEventListener("error", () => {
      if (!this.audio.src) return;
      if (/\.(ogg|opus)$/i.test(this.data.currentTrack) && !this.audio.canPlayType("audio/ogg")) new Notice("Aura: this device cannot play Ogg or Opus. On iPhone and iPad, update to 18.4 or later. iOS versions older than 18.7 may not play some Ogg or Opus files.");
      if (!this.wanted) { new Notice("Aura: the last song could not be loaded."); this.refreshStatus(); return; }
      const others = this.activeList().filter(x => x !== this.data.currentTrack).length + this.data.queue.length;
      if (others && !this.errors) new Notice("Aura: a file could not be played. Trying the next one.");
      if (++this.errors <= Math.min(5, others)) void this.next(true);
      else { new Notice("Aura: playback stopped. Check the audio files."); this.refreshStatus(); }
    });
  }
  private lastPositionWrite = 0;
  private persistPositionThrottled() {
    const now = Date.now();
    if (now - this.lastPositionWrite > 5000) { this.lastPositionWrite = now; this.data.position = this.audio.currentTime; this.keepPlace(); this.saveSoon(); }
  }
  private keepPlace(path = this.data.currentTrack) {
    const t = this.findTrack(path), now = this.audio.currentTime, length = this.audio.duration;
    if (!t || !Number.isFinite(length)) return;
    if (length >= this.data.settings.resumeMinutes * 60 && now > 5 && now < length - 10) t.at = now;
    else delete t.at;
  }
  private countListening() {
    const now = this.audio.currentTime, step = now - this.lastTime, track = this.currentTrack;
    this.lastTime = now;
    if (!track || this.audio.paused || step <= 0 || step > 2) return;
    this.aura.heard(track.path, step);
    if (this.logged) return;
    this.heard += step;
    if (this.heard >= Math.min(30, (this.audio.duration || 60) / 2)) { this.logged = true; if (this.data.x.excluded.includes(track.path) || this.data.x.options.privateSession) return; track.plays = (track.plays || 0) + 1; this.aura.played(track.path); this.saveSoon(); this.refreshViews(); void this.logListen(track); }
  }
  private async logListen(track: Track) {
    if (!this.data.settings.log) return;
    const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
    const title = track.title.replace(/[[\]|]/g, "");
    const link = track.path.startsWith(EXT) ? title : /[#[\]|^]/.test(track.path) ? `[${title}](${encodeURI(track.path).replace(/[#()]/g, c => "%" + c.charCodeAt(0).toString(16))})` : `[[${track.path}|${title}]]`;
    const note = (v = "") => { const clean = v.replace(/[[\]|#^\\/:]/g, " ").trim(); return clean ? `[[${clean}]]` : ""; };
    const line = fill(this.data.x.options.logTemplate, { time: `${two(d.getHours())}:${two(d.getMinutes())}`, link, title, artist: track.artist || "", album: track.album || "", artistLink: note(track.artist), albumLink: note(track.album) });
    await this.appendDaily(line);
  }
  async appendDaily(line: string) {
    const folder = this.data.settings.logFolder.replace(/^\/+|\/+$/g, "");
    const path = `${folder ? folder + "/" : ""}${dayName()}.md`, heading = this.data.x.options.logHeading.trim();
    try {
      const note = this.app.vault.getAbstractFileByPath(path);
      if (!(note instanceof TFile)) await this.app.vault.create(path, appendUnder("", heading, line).replace(/^\n+/, ""));
      else if (heading) await this.app.vault.process(note, text => appendUnder(text, heading, line));
      else await this.app.vault.append(note, `\n${line}`);
    } catch { new Notice("Aura: could not write to the daily note. Check the log folder."); }
  }
  private setMedia(track: Track) {
    if (!("mediaSession" in navigator)) return;
    const info = { title: track.title, artist: track.artist || "", album: track.album || "" };
    navigator.mediaSession.metadata = new MediaMetadata(info);
    void this.artFor(track).then(src => { if (src && this.data.currentTrack === track.path) navigator.mediaSession.metadata = new MediaMetadata({ ...info, artwork: [{ src }] }); }).catch(() => undefined);
  }
  async artFor(track: Track): Promise<string> {
    const folder = track.path.split("/").slice(0, -1).join("/");
    const parent = folder ? this.app.vault.getAbstractFileByPath(folder) : this.app.vault.getRoot();
    const pictures = (parent instanceof TFolder ? parent.children : []).filter((f): f is TFile => f instanceof TFile && /\.(jpe?g|png|webp|gif)$/i.test(f.name));
    const stem = (name: string) => name.slice(0, name.lastIndexOf(".")).toLowerCase();
    const own = stem(track.path.split("/").pop() || "");
    const image = pictures.find(f => stem(f.name) === own) || pictures.find(f => /^(cover|folder|front)$/.test(stem(f.name)));
    if (image) return this.app.vault.adapter.getResourcePath(image.path);
    let url = this.art.get(track.path);
    if (url !== undefined) { this.art.delete(track.path); this.art.set(track.path, url); return url; }
    url = "";
    const file = this.app.vault.getAbstractFileByPath(track.path);
    if (file instanceof TFile) {
      const found = findImage(new Uint8Array(await this.app.vault.readBinary(file)));
      if (found) url = URL.createObjectURL(new Blob([found.data as BlobPart], { type: found.type }));
    }
    this.art.set(track.path, url);
    if (this.art.size > 20) this.dropArt(this.art.keys().next().value as string);
    return url;
  }
  clearArt() { this.art.forEach(u => u && URL.revokeObjectURL(u)); this.art.clear(); }
  private dropArt(path: string) { const url = this.art.get(path); if (url) URL.revokeObjectURL(url); this.art.delete(path); }
  timestampLink(line = "") {
    const t = this.currentTrack;
    if (!t) { new Notice("Aura: play a track first."); return; }
    const enc = (v: string) => encodeURIComponent(v).replace(/\(/g, "%28").replace(/\)/g, "%29");
    const at = Math.floor(this.audio.currentTime);
    void navigator.clipboard.writeText(`[${formatTime(at)} ${(line || t.title).replace(/[[\]]/g, "")}](obsidian://aura?vault=${enc(this.app.vault.getName())}&file=${enc(t.path)}&t=${at})`);
    new Notice("Aura: timestamp link copied.");
  }
  private direct(path: string) { return !path.startsWith(EXT) && !this.aura.engine.needsBlob; }
  private release(url: string | undefined) { if (url?.startsWith("blob:") && url !== this.aura.engine.held) URL.revokeObjectURL(url); }
  private async sourceFor(path: string): Promise<string> {
    const type = MIME[path.split(".").pop()?.toLowerCase() || ""] || "";
    if (!path.startsWith(EXT)) {
      if (!this.aura.engine.needsBlob) return this.app.vault.adapter.getResourcePath(path);
      const file = this.app.vault.getAbstractFileByPath(path);
      try { if (file instanceof TFile) return URL.createObjectURL(new Blob([await this.app.vault.readBinary(file)], { type })); }
      catch { /* reported below */ }
      new Notice("Aura: that file could not be read."); return "";
    }
    try {
      const data = await nodeRequire<NodeFs>("fs").promises.readFile(path.slice(EXT.length));
      return URL.createObjectURL(new Blob([data], { type }));
    } catch { new Notice(`Aura: ${path.slice(EXT.length)} is not accessible to the plugin.`); return ""; }
  }
  private async setSource(path: string) {
    const url = await this.sourceFor(path);
    if (this.data.currentTrack !== path) { this.release(url); return false; }
    const old = this.audio.src;
    if (url) this.audio.src = url; else this.audio.removeAttribute("src");
    this.release(old);
    return !!url;
  }
  /** Reloads the current song when turning effects or the visualizer on needs it. */
  async applyAudio() {
    const path = this.data.currentTrack;
    if (path && this.aura.engine.needsBlob && this.audio.src && !this.audio.src.startsWith("blob:")) {
      const at = this.audio.currentTime, playing = !this.audio.paused;
      if (!await this.setSource(path)) return;
      this.audio.currentTime = at;
      if (playing) await this.audio.play().catch(() => undefined);
    }
    this.aura.engine.apply();
  }
  toggleMute() {
    const link = this.activeLink, muted = !this.muted;
    this.audio.muted = muted;
    if (link) { link.send(muted ? "mute" : "unMute"); if (link.info) link.info.muted = muted; }
    this.refreshStatus();
  }
  private storageScanning = false;
  async scanStorage() {
    if (this.storageScanning) { new Notice("Aura: a storage scan is already running."); return; }
    this.storageScanning = true;
    try { await this.runStorageScan(); } finally { this.storageScanning = false; }
  }
  private async runStorageScan() {
    if (!Platform.isDesktopApp) { new Notice("Aura: internal storage and other drives outside your vault are not accessible to the plugin on this device.", 10000); return; }
    const fs = nodeRequire<NodeFs>("fs"), path_ = nodeRequire<NodePath>("path"), os = nodeRequire<NodeOs>("os"), home = os.homedir();
    const join = (a: string, b: string) => path_.join(a, b);
    const denied = (drive: string) => new Notice(`Aura: ${drive} is not accessible to the plugin.`, 10000);
    const roots: string[] = [];
    if (Platform.isWin) {
      for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
        try { fs.statSync(`${letter}:\\`); roots.push(`${letter}:\\`); }
        catch (e) { if ((e as { code?: string }).code !== "ENOENT") denied(`${letter}: drive`); }
      }
    } else {
      roots.push(home);
      const user = os.userInfo().username;
      for (const base of Platform.isMacOS ? ["/Volumes"] : [`/media/${user}`, `/run/media/${user}`, "/mnt"]) {
        try { for (const e of fs.readdirSync(base, { withFileTypes: true })) if (e.isDirectory()) roots.push(join(base, e.name)); }
        catch (e) { if ((e as { code?: string }).code !== "ENOENT") denied(base); }
      }
    }
    new Notice("Aura: scanning storage. This can take a while.");
    const vault: string = (this.app.vault.adapter as unknown as { getBasePath(): string }).getBasePath();
    const found = new Set<string>(), scanned: string[] = [];
    const skip = /^(\..*|\$.*|node_modules|Windows|Program Files.*|ProgramData|AppData|Library|System Volume Information)$/i;
    let full = false;
    for (const root of roots) {
      const stack = [root];
      while (stack.length && !full) {
        const dir = stack.pop() as string;
        let entries: Dirent[];
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
        catch { if (dir === root) denied(root); continue; }
        if (dir === root) scanned.push(root);
        for (const e of entries) {
          const file: string = join(dir, e.name);
          if (e.isDirectory()) { if (!skip.test(e.name) && file !== vault) stack.push(file); }
          else if (e.isFile() && AUDIO_EXTENSIONS.has((e.name.split(".").pop() || "").toLowerCase())) found.add(EXT + file);
          full = found.size >= 20000;
          if (full) break;
        }
      }
    }
    // Forget songs that are gone, but keep those on unplugged or unreadable drives.
    if (!full) this.data.tracks = this.data.tracks.filter(t => !t.path.startsWith(EXT) || found.has(t.path) || fs.existsSync(t.path.slice(EXT.length)) || !scanned.some(x => t.path.startsWith(EXT + x)));
    for (const path of found) {
      if (this.findTrack(path)) continue;
      const track: Track = { path, title: titleFromPath(path), plays: 0, added: Date.now() };
      try {
        const handle = await fs.promises.open(path.slice(EXT.length), "r");
        const head = new Uint8Array(524288);
        const { bytesRead } = await handle.read(head, 0, head.length, 0);
        await handle.close();
        const tags = readTags(head.subarray(0, bytesRead));
        const bytes = head.subarray(0, bytesRead);
        Object.assign(track, readMore(bytes), { gain: readGain(bytes), albumGain: readGain(bytes, "album") });
        track.title = tags.title || track.title; track.artist = tags.artist || ""; track.album = tags.album || "";
        Object.assign(track, this.data.x.overrides[path]);
      } catch { /* keep the file name */ }
      this.data.tracks.push(track);
      this.indexed = null;
    }
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura: found ${found.size} songs outside the vault${full ? " (limit reached)" : ""}.`);
  }
  addFromDevice() {
    const accept = ["audio/*", ...Array.from(AUDIO_EXTENSIONS, x => `.${x}`)].join(",");
    pickFiles(accept, true, files => void this.copyIntoVault(files));
  }
  async copyIntoVault(files: { name: string; arrayBuffer(): Promise<ArrayBuffer> }[]) {
    const folder = this.data.settings.audioFolder.trim().replace(/^\/+|\/+$/g, "") || "Aura Music";
    let added = 0, skipped = 0, failed = 0;
    try { if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder); }
    catch { new Notice(`Aura: could not create the folder ${folder}.`); return; }
    for (const file of files) {
      const dot = file.name.lastIndexOf(".");
      const path = `${folder}/${file.name.replace(/[\\/:*?"<>|#^[\]]/g, "_")}`;
      if (dot < 0 || !AUDIO_EXTENSIONS.has(file.name.slice(dot + 1).toLowerCase()) || this.app.vault.getAbstractFileByPath(path)) { skipped++; continue; }
      try { this.ensureTrack(await this.app.vault.createBinary(path, await file.arrayBuffer())); added++; }
      catch { failed++; }
    }
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura: added ${added}, skipped ${skipped}, failed ${failed}. Songs are in ${folder}.`, 8000);
  }
  confirmStorageScan() {
    new AuraModal(this.app, "Scan internal storage and drives?", (el, close) => {
      el.createEl("p", { text: "Aura will look for audio files outside your vault. It only reads them and sends nothing anywhere." });
      el.createEl("button", { cls: "mod-cta", text: "Scan" }).addEventListener("click", () => { close(); void this.scanStorage(); });
    }).open();
  }
  async exportM3U(outside?: boolean) {
    const all = this.activeList();
    if (outside === undefined && all.some(x => x.startsWith(EXT))) {
      new AuraModal(this.app, "Include files outside the vault?", (el, close) => {
        el.createEl("p", { text: "Their full folder paths would be written into the playlist file." });
        el.createEl("button", { cls: "aura-action", text: "Leave them out" }).addEventListener("click", () => { close(); void this.exportM3U(false); });
        el.createEl("button", { cls: "aura-action mod-warning", text: "Include full paths" }).addEventListener("click", () => { close(); void this.exportM3U(true); });
      }).open();
      return;
    }
    const lines = all.filter(x => outside || !x.startsWith(EXT)).map(x => { const t = this.findTrack(x); return `#EXTINF:${Math.round(t?.duration || -1)},${t?.title || titleFromPath(x)}\n${x.startsWith(EXT) ? x.slice(EXT.length) : x}`; });
    const path = `aura-playlist-${Date.now()}.m3u8`;
    try { await this.app.vault.adapter.write(path, ["#EXTM3U", ...lines].join("\n")); new Notice(`Aura: saved ${path}.`); }
    catch { new Notice("Aura: export failed."); }
  }
  importM3U(name: string, text: string) {
    const rows = text.split(/\r?\n/).map(x => x.trim().replace(/\\/g, "/")).filter(x => x && !x.startsWith("#"));
    let unclear = 0;
    const tracks = rows.map(row => {
      const bare = row.replace(/^(\.\.?\/)+/, "");
      const own = (t: Track) => t.path.replace(/^ext:/, "").replace(/\\/g, "/");
      const exact = this.data.tracks.find(t => own(t) === row);
      if (exact) return exact.path;
      const found = this.data.tracks.filter(t => own(t) === bare || own(t).endsWith("/" + bare));
      if (found.length > 1) unclear++;
      return found[0]?.path;
    }).filter((x): x is string => !!x);
    let title = name, n = 2;
    while (this.nameTaken(title)) title = `${name} ${n++}`;
    this.data.playlists.push({ name: title, tracks: [...new Set(tracks)] });
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura: imported ${tracks.length} of ${rows.length} songs into ${title}.${unclear ? ` ${unclear} matched several files; check them.` : ""}`);
  }
  findTrack(path: string): Track | undefined {
    if (this.indexed !== this.data.tracks || this.indexSize !== this.data.tracks.length) {
      this.indexed = this.data.tracks; this.indexSize = this.data.tracks.length;
      this.index = new Map(this.data.tracks.map(t => [t.path, t] as [string, Track]));
    }
    return this.index.get(path);
  }
  get currentTrack() { return this.findTrack(this.data.currentTrack); }
  get currentIndex() { return this.data.tracks.findIndex(t => t.path === this.data.currentTrack); }

  private folders(): string[] {
    const main = this.data.settings.audioFolder, extra = this.data.x.options.extraFolders.split(/\r?\n/);
    return [main, ...extra].map(f => f.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
  }
  private inSources(path: string) {
    // a blank audio folder means the whole vault
    return !this.data.settings.audioFolder.trim() || this.folders().some(f => path.startsWith(f + "/"));
  }
  private audioFiles(): TFile[] {
    let files: TFile[] = [];
    if (!this.data.settings.audioFolder.trim()) files = this.app.vault.getFiles();
    else for (const folder of this.folders()) {
      const root = this.app.vault.getAbstractFileByPath(folder);
      if (root instanceof TFolder) Vault.recurseChildren(root, f => { if (f instanceof TFile) files.push(f); });
    }
    return [...new Set(files)].filter(f => AUDIO_EXTENSIONS.has(f.extension.toLowerCase()));
  }

  async scanVault() {
    if (this.scanning) { new Notice("Aura: a scan is already running."); return; }
    this.scanning = true; this.cancelScan = false;
    try { await this.scan(); } finally { this.scanning = false; }
  }
  /** One playlist per folder, down to the chosen depth. Playlists you made yourself are left alone. */
  syncFolders() {
    const { folderSync, folderDepth } = this.data.x.options;
    if (!folderSync) return;
    const found = new Map<string, string[]>();
    for (const t of this.data.tracks) {
      if (t.path.startsWith(EXT)) continue;
      const parts = t.path.split("/").slice(0, -1);
      for (let d = 1; d <= Math.min(folderDepth, parts.length); d++) {
        const key = parts.slice(0, d).join("/"), list = found.get(key);
        if (list) list.push(t.path); else found.set(key, [t.path]);
      }
    }
    this.data.playlists = this.data.playlists.filter(p => !p.folder || found.has(p.folder));
    for (const [folder, tracks] of found) {
      const mine = this.data.playlists.find(p => p.folder === folder);
      if (mine) mine.tracks = tracks;
      else if (!this.nameTaken(`📁 ${folder}`)) this.data.playlists.push({ name: `📁 ${folder}`, tracks, folder });
    }
  }
  private async scan() {
    const files = this.audioFiles();
    const existing = new Set(this.data.tracks.map(t => t.path));
    let added = 0;
    for (const file of files) {
      if (!existing.has(file.path)) { this.data.tracks.push({ path: file.path, title: titleFromPath(file.path), plays: 0, added: Date.now() }); added++; }
    }
    // only forget files that no longer exist, even if they are outside the scan folder
    const known = [...this.data.tracks.map(t => t.path), ...this.data.favorites, ...([] as string[]).concat(...this.data.playlists.map(p => p.tracks))];
    const valid = new Set(known.filter(path => path.startsWith(EXT) || this.app.vault.getAbstractFileByPath(path) instanceof TFile));
    this.data.tracks = this.data.tracks.filter(t => valid.has(t.path));
    const all = this.data.playlists.find(p => p.name === "All Music");
    if (all) all.tracks = this.data.tracks.map(t => t.path);
    this.data.playlists.forEach(p => { p.tracks = p.tracks.filter(path => valid.has(path)); });
    this.data.favorites = this.data.favorites.filter(p => valid.has(p));
    const stale = this.data.tracks.filter(t => { const f = this.app.vault.getAbstractFileByPath(t.path); return f instanceof TFile && (t.tagged !== 5 || !t.duration || t.mtime !== f.stat.mtime); });
    const progress = stale.length > 50 ? new Notice("Aura: reading tags…", 0) : null;
    let done = 0;
    for (const t of stale) {
      if (this.cancelScan || this.isUnloading) break;
      await this.loadTags(t);
      if (++done % 25 === 0) { progress?.setMessage(`Aura: reading tags ${done} of ${stale.length}. “Cancel library scan” stops this.`); this.saveSoon(); }
    }
    progress?.hide();
    this.syncFolders();
    this.saveSoon(); this.refreshViews();
    new Notice(this.cancelScan ? `Aura: scan stopped after ${done} songs. Scan again to continue.` : `Aura: scanned ${files.length} audio files; added ${added}.`);
  }

  private async loadTags(track: Track) {
    const file = this.app.vault.getAbstractFileByPath(track.path);
    if (!(file instanceof TFile)) return;
    try {
      const all = new Uint8Array(await this.app.vault.readBinary(file));
      const tags = readTags(all);
      track.title = tags.title || titleFromPath(track.path);
      track.mtime = file.stat.mtime;
      this.dropArt(track.path);
      track.artist = tags.artist || ""; track.album = tags.album || ""; track.tagged = 5;
      Object.assign(track, { albumArtist: undefined, genre: undefined, year: undefined, trackNo: undefined, discNo: undefined }, readMore(all), { gain: readGain(all), albumGain: readGain(all, "album"), size: all.length }, this.data.x.overrides[track.path]);
      this.aura.failed.delete(track.path);
      const length = await this.readDuration(track.path);
      if (length) track.duration = length;
    } catch { this.aura.failed.add(track.path); /* try again on the next scan */ }
  }

  /** Reads a track's own tags again, dropping anything edited in Aura. */
  async reread(track: Track) {
    if (track.path.startsWith(EXT)) { track.title = titleFromPath(track.path); new Notice("Aura: scan storage again to reread this file."); return; }
    track.tagged = 0; await this.loadTags(track);
  }
  private readDuration(path: string): Promise<number> {
    return new Promise(resolve => {
      const probe = new Audio();
      const done = (value: number) => { window.clearTimeout(timer); probe.onloadedmetadata = probe.onerror = null; probe.removeAttribute("src"); probe.load(); resolve(value); };
      const timer = window.setTimeout(() => done(0), 5000);
      probe.preload = "metadata";
      probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : 0);
      probe.onerror = () => done(0);
      probe.src = this.app.vault.adapter.getResourcePath(path);
    });
  }

  /** Search every supported audio file in the vault, not only the last scanned library. */
  searchVault(query: string): { path: string }[] {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return [...this.audioFiles(), ...this.data.tracks.filter(t => t.path.startsWith(EXT))]
      .map(file => ({ file, title: (this.findTrack(file.path)?.title || titleFromPath(file.path)) }))
      .filter(item => this.aura.matches(item.file.path, item.title, q))
      .sort((a, b) => {
        const rank = (t: string) => t.toLocaleLowerCase() === q ? 0 : t.toLocaleLowerCase().startsWith(q) ? 1 : 2;
        return rank(a.title) - rank(b.title) || a.title.localeCompare(b.title);
      })
      .map(item => item.file);
  }

  private ensureTrack(file: { path: string }): Track {
    let track = this.findTrack(file.path);
    if (!track) {
      track = { path: file.path, title: titleFromPath(file.path), plays: 0, added: Date.now() };
      this.data.tracks.push(track);
      const all = this.data.playlists.find(p => p.name === "All Music");
      if (all && !all.tracks.includes(file.path)) all.tracks.push(file.path);
      const added = track;
      this.queuedTags++;
      this.tagChain = this.tagChain.then(() => this.loadTags(added)).then(() => { this.saveSoon(); if (--this.queuedTags % 25 === 0) this.refreshViews(); });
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
    let limit = 50;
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
      matches.slice(0, limit).forEach(file => {
        const row = results.createDiv({ cls: "aura-track-row" });
        const info = row.createDiv({ cls: "aura-track-info" });
        info.createDiv({ cls: "aura-track-name", text: this.findTrack(file.path)?.title || titleFromPath(file.path) });
        info.createDiv({ cls: "aura-muted aura-path", text: file.path });
        makeButton(row, "Play this track", "play", "aura-tiny", () => {
          this.ensureTrack(file);
          void this.playTrack(file.path, "");
        });
      });
      if (matches.length > limit) results.createEl("button", { cls: "aura-action", text: "Show more" }).addEventListener("click", () => { limit += 50; render(); });
    };
    input.addEventListener("input", () => { limit = 50; render(); });
    render();
  }

  async playTrack(path: string, context?: string, remember = true) {
    this.aura.engine.cut();
    if (context !== undefined) { if (context !== this.data.context) this.seen.clear(); this.data.context = context; this.forward = []; }
    let track = this.findTrack(path);
    if (!track) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile && AUDIO_EXTENSIONS.has(file.extension.toLowerCase())) {
        track = this.ensureTrack(file);
      }
    }
    if (!track) { new Notice("Aura: track not found. Scan your vault for audio."); return; }
    const from = this.data.currentTrack, changed = from !== path;
    this.data.currentTrack = path;
    if (this.activeList().includes(path)) { this.anchor = path; this.seen.add(path); }
    if (changed) {
      this.keepPlace(from);
      if (remember && from) this.back = [...this.back, from].slice(-200);
      if (this.direct(path)) { const old = this.audio.src; this.audio.src = this.app.vault.adapter.getResourcePath(path); this.release(old); }
      else if (!await this.setSource(path)) { if (this.data.currentTrack === path && ++this.errors <= 5) void this.next(true); return; }
      this.audio.currentTime = 0;
      this.audio.playbackRate = this.data.settings.speed;
      track.lastPlayed = Date.now();
      this.data.history = [path, ...this.data.history.filter(p => p !== path)].slice(0, 100);
      this.data.position = 0;
      if (track.at && (track.duration || 0) >= this.data.settings.resumeMinutes * 60) this.audio.currentTime = track.at;
      this.heard = 0; this.lastTime = track.at || 0; this.logged = false;
      this.setMedia(track);
    }
    this.wanted = true;
    try { await this.audio.play(); }
    catch (e) { if ((e as Error).name === "NotAllowedError") new Notice("Aura: playback was blocked. Press Play again."); }
    this.saveSoon(); this.refreshTrack();
  }
  async togglePlayback() {
    if (this.activeLink) { this.activeLink.send("toggle"); return; }
    if (this.audio.paused) {
      this.wanted = true;
      if (!this.audio.src) {
        if (this.data.queue.length) await this.next();
        else if (this.data.tracks.length) await this.playTrack(this.data.tracks[0].path, "");
        else new Notice("Aura: scan your vault for audio first.");
      }
      else { try { await this.audio.play(); } catch (e) { if ((e as Error).name === "NotAllowedError") new Notice("Aura: press Play again to allow audio."); } }
    } else this.audio.pause();
    this.refreshStatus();
  }
  stop() { this.aura.engine.cut(); if (this.activeLink) { this.activeLink.send("stopVideo"); return; } this.audio.pause(); try { this.audio.currentTime = 0; } catch { /* no track is loaded yet */ } this.wanted = false; this.data.position = 0; this.saveSoon(); this.refreshStatus(); }
  groupOf(t: Track, kind: string) {
    if (kind === "genre") return t.genre || "Unknown genre";
    if (kind === "artist") return t.artist || "Unknown artist";
    if (kind === "album") return t.album || "Unknown album";
    return t.path.split("/").slice(0, -1).join("/") || "Vault root";
  }
  noteTracks(path: string): string[] {
    const note = this.app.vault.getAbstractFileByPath(path);
    if (!(note instanceof TFile)) return [];
    const cache = this.app.metadataCache.getFileCache(note);
    const refs = [...(cache?.embeds || []), ...(cache?.links || [])].sort((a, b) => a.position.start.offset - b.position.start.offset);
    const found = refs.map(x => this.app.metadataCache.getFirstLinkpathDest(x.link.split("#")[0], path)).filter((f): f is TFile => !!f && AUDIO_EXTENSIONS.has(f.extension.toLowerCase()));
    found.forEach(f => this.ensureTrack(f));
    return [...new Set(found.map(f => f.path))];
  }
  listTracks(name: string): string[] {
    if (name === `${G}added`) return this.data.tracks.filter(t => t.added).sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 100).map(t => t.path);
    if (name.startsWith(SMART)) { const s = this.aura.smart(name.slice(SMART.length)); return s ? this.aura.smartTracks(s) : []; }
    const own = this.data.playlists.find(p => p.name === name && name !== "All Music");
    const m = own ? null : name.match(new RegExp(`^${G}(artist|album|genre|folder|note):([\\s\\S]*)$`));
    if (m) return m[1] === "note" ? this.noteTracks(m[2]) : this.data.tracks.filter(t => this.groupOf(t, m[1]) === m[2]).map(t => t.path);
    const list = name === FAVORITES ? this.data.favorites : own?.tracks;
    return (list || this.data.tracks.map(t => t.path)).filter(p => !!this.findTrack(p));
  }
  activeList() { return this.listTracks(this.data.context); }
  /** True when an automatic "next" would really move on. Used before starting a crossfade. */
  hasNext() {
    const list = this.activeList(), here = this.data.currentTrack;
    if (this.data.queue.some(p => !!this.findTrack(p)) || this.forward.length) return true;
    if (this.data.settings.repeat === "all") return list.some(p => p !== here);
    if (this.data.shuffle) return list.some(p => p !== here && !this.seen.has(p));
    const i = list.indexOf(list.includes(here) ? here : this.anchor);
    return i + 1 < list.length;
  }
  async next(fromEnded = false) {
    if (!fromEnded && this.activeLink) { this.activeLink.send("nextVideo"); return; }
    const queue = this.data.queue.filter(p => !!this.findTrack(p));
    const list = this.activeList();
    const all = this.data.settings.repeat === "all";
    let target = "";
    if (queue.length) { target = queue[0]; this.data.queue = queue.slice(1); }
    else if (this.forward.length) target = this.forward.pop()!;
    else if (this.data.shuffle) {
      if (this.data.currentTrack) this.seen.add(this.data.currentTrack);
      let left = list.filter(p => !this.seen.has(p));
      if (!left.length && all) { this.seen = new Set([this.data.currentTrack]); left = list.filter(p => !this.seen.has(p)); if (!left.length) left = list; }
      target = left[Math.floor(Math.random() * left.length)] || "";
    } else {
      const idx = list.indexOf(list.includes(this.data.currentTrack) ? this.data.currentTrack : this.anchor);
      target = list[idx + 1] || (all ? list[0] || "" : "");
    }
    if (target) {
      if (target === this.data.currentTrack) this.audio.currentTime = 0;
      await this.playTrack(target);
    }
    else if (!fromEnded) new Notice("Aura: no next track.");
    else this.refreshStatus();
  }
  async previous() {
    if (this.activeLink) { this.activeLink.send("previousVideo"); return; }
    if (this.audio.currentTime > 3) { this.audio.currentTime = 0; return; }
    let target = this.back.pop();
    while (target && !this.findTrack(target)) target = this.back.pop();
    if (target) this.forward.push(this.data.currentTrack);
    else if (!this.data.shuffle) {
      const list = this.activeList(), idx = list.indexOf(this.data.currentTrack);
      target = list[idx - 1] || (this.data.settings.repeat === "all" ? list[list.length - 1] : "");
    }
    if (target) await this.playTrack(target, undefined, false); else this.audio.currentTime = 0;
  }
  toggleShuffle() { this.data.shuffle = !this.data.shuffle; this.seen = new Set([this.data.currentTrack]); this.forward = []; this.activeLink?.send("setShuffle", [this.data.shuffle]); this.saveSoon(); this.refreshViews(); }
  cycleRepeat() {
    const modes: RepeatMode[] = ["off", "one", "all"];
    const i = modes.indexOf(this.data.settings.repeat);
    this.data.settings.repeat = modes[(i + 1) % modes.length];
    this.activeLink?.send("setLoop", [this.data.settings.repeat !== "off"]);
    this.saveSoon(); this.refreshViews();
    new Notice(`Aura repeat: ${this.data.settings.repeat}`);
  }
  setVolume(value: number) { this.audio.volume = Math.max(0, Math.min(1, value)); this.data.settings.volume = this.audio.volume; this.activeLink?.send("setVolume", [Math.round(this.audio.volume * 100)]); this.saveSoon(); }
  setSpeed(value: number) { this.audio.defaultPlaybackRate = value; this.audio.playbackRate = value; this.data.settings.speed = value; this.activeLink?.send("setPlaybackRate", [value]); this.saveSoon(); }
  private endFade() {
    if (this.fade === null) return;
    window.clearInterval(this.fade); this.fade = null; this.audio.volume = this.data.settings.volume;
    this.activeLink?.send("setVolume", [Math.round(this.data.settings.volume * 100)]);
  }
  setSleep(minutes: number) {
    if (this.sleepTimer !== null) window.clearTimeout(this.sleepTimer);
    this.sleepTimer = null; this.endFade(); this.data.settings.sleepMinutes = minutes; this.sleepEnd = Date.now() + minutes * 60000;
    if (minutes > 0) this.sleepTimer = window.setTimeout(() => {
      let step = 20;
      this.aura.engine.cut();
      this.fade = window.setInterval(() => {
        this.audio.volume = this.data.settings.volume * Math.max(0, --step) / 20;
        this.activeLink?.send("setVolume", [Math.round(this.audio.volume * 100)]);
        if (step > 0) return;
        this.audio.pause(); this.activeLink?.send("pauseVideo"); this.endFade(); this.sleepTimer = null; this.data.settings.sleepMinutes = 0; this.refreshViews(); new Notice("Aura: timer finished.");
      }, 1000);
    }, Math.max(0, minutes * 60 - 20) * 1000);
    this.saveSoon(); this.refreshViews();
  }
  addToQueue(path: string, first = false) { if (this.findTrack(path)) { if (first) this.data.queue.unshift(path); else this.data.queue.push(path); this.saveSoon(); this.refreshViews(); } }
  toggleFavorite(path: string) {
    const set = new Set(this.data.favorites);
    if (set.has(path)) set.delete(path); else set.add(path);
    this.data.favorites = [...set];
    const t = this.findTrack(path); if (t) t.favorite = set.has(path);
    this.saveSoon(); this.refreshViews();
  }
  private nameTaken(name: string, self?: Playlist) {
    const wanted = name.toLowerCase();
    return [...this.data.playlists.filter(p => p !== self), ...this.data.x.smart].some(p => p.name.toLowerCase() === wanted);
  }
  createPlaylist(name: string) {
    const clean = name.trim();
    if (!clean || this.nameTaken(clean)) { new Notice("Aura: playlist name is empty or already exists."); return; }
    this.data.playlists.push({ name: clean, tracks: [] }); this.saveSoon(); this.refreshViews();
  }
  addToPlaylist(name: string, path: string) {
    const p = this.data.playlists.find(x => x.name === name);
    if (p && !p.tracks.includes(path)) { p.tracks.push(path); this.saveSoon(); this.refreshViews(); }
  }
  renamePlaylist(oldName: string, name: string) {
    const p = this.data.playlists.find(x => x.name === oldName);
    if (!p || name === oldName) return;
    if (this.nameTaken(name, p)) { new Notice("Aura: that playlist name already exists."); return; }
    p.name = name; this.retarget(oldName, name); if (this.data.context === oldName) this.data.context = name; if (this.openList === oldName) this.openList = name; this.saveSoon(); this.refreshViews();
  }
  /** Folder assignments and focus music follow a renamed playlist, or are cleared with a deleted one. */
  private retarget(from: string, to: string) {
    const { folders, options } = this.data.x;
    for (const [key, value] of Object.entries(folders)) if (value === from) { if (to) folders[key] = to; else delete folders[key]; }
    if (options.workList === from) options.workList = to;
    if (options.restList === from) options.restList = to;
  }
  deletePlaylist(name: string) {
    this.data.playlists = this.data.playlists.filter(p => p.name !== name);
    if (this.data.context === name) { this.data.context = ""; this.seen.clear(); this.forward = []; }
    if (this.openList === name) this.openList = "";
    this.retarget(name, "");
    this.saveSoon(); this.refreshViews();
  }
  editList(list: string[], from: number, to?: number) {
    if (to !== undefined && (to < 0 || to >= list.length)) return;
    const [item] = list.splice(from, 1);
    if (to !== undefined) list.splice(to, 0, item);
    this.saveSoon(); this.refreshViews();
  }
  clearQueue() { this.data.queue = []; this.saveSoon(); this.refreshViews(); }
  private movePath(from: string, to: string) {
    const playingPath = this.data.currentTrack;
    const swap = (p: string) => p === from ? to : p.startsWith(from + "/") ? to + p.slice(from.length) : p;
    this.data.tracks.forEach(t => { const next = swap(t.path); if (next !== t.path) { if (t.title === titleFromPath(t.path)) t.title = titleFromPath(next); t.path = next; } });
    this.data.playlists.forEach(p => { p.tracks = p.tracks.map(swap); });
    this.data.favorites = this.data.favorites.map(swap);
    this.data.history = this.data.history.map(swap);
    this.data.queue = this.data.queue.map(swap);
    this.data.currentTrack = swap(this.data.currentTrack);
    const swapList = (name: string) => name.replace(new RegExp(`^(${G}(?:note|folder):)([\\s\\S]*)$`), (_, kind: string, path: string) => kind + swap(path));
    this.data.context = swapList(this.data.context); this.openList = swapList(this.openList);
    this.back = this.back.map(swap); this.forward = this.forward.map(swap);
    this.seen = new Set(Array.from(this.seen, swap)); this.anchor = swap(this.anchor);
    mapPaths(this.data.x, swap);
    this.data.x.folders = Object.fromEntries(Object.entries(this.data.x.folders).map(([k, v]) => [swap(k), v]));
    this.indexed = null;
    if (this.data.currentTrack !== playingPath && this.audio.src) {
      const at = this.audio.currentTime, playing = !this.audio.paused;
      const resume = () => { this.audio.currentTime = at; if (playing) void this.audio.play().catch(() => undefined); };
      if (this.direct(this.data.currentTrack)) { this.audio.src = this.app.vault.adapter.getResourcePath(this.data.currentTrack); resume(); }
      else void this.setSource(this.data.currentTrack).then(ok => { if (ok) resume(); });
    }
    this.saveSoon(); this.refreshViews();
  }
  private removePath(path: string) {
    const keep = (p: string) => p !== path && !p.startsWith(path + "/");
    if (this.data.currentTrack && !keep(this.data.currentTrack)) { this.aura.engine.cut(); this.audio.pause(); this.audio.removeAttribute("src"); this.audio.load(); this.data.currentTrack = ""; this.data.position = 0; }
    this.data.tracks = this.data.tracks.filter(t => keep(t.path));
    this.data.playlists.forEach(p => { p.tracks = p.tracks.filter(keep); });
    this.data.favorites = this.data.favorites.filter(keep);
    this.data.history = this.data.history.filter(keep);
    this.data.queue = this.data.queue.filter(keep);
    this.back = this.back.filter(keep); this.forward = this.forward.filter(keep);
    mapPaths(this.data.x, p => keep(p) ? p : "");
    this.saveSoon(); this.refreshViews();
  }
  /** A smart playlist can be named anywhere a playlist can; a normal playlist wins. */
  listKey(name: string) { return !this.data.playlists.some(p => p.name === name) && this.aura.smart(name) ? SMART + name : name; }
  async playPlaylist(name: string): Promise<boolean> {
    const p = this.data.playlists.find(x => x.name === name);
    const key = this.listKey(name);
    const list = p || key !== name || name === FAVORITES || name.startsWith(G) ? this.listTracks(key) : [];
    if (!list.length) { new Notice("Aura: this playlist is empty."); return false; }
    this.seen.clear();
    await this.playTrack(list[this.data.shuffle ? Math.floor(Math.random() * list.length) : 0], key);
    return true;
  }
  refreshProgressDisplays() {
    this.aura.emit();
    this.cards.forEach((shown, el) => {
      if (el.isConnected) this.cards.set(el, true);
      else if (shown) { this.cards.delete(el); return; }
      this.updateEmbed(el);
    });
  }
  refreshStatus() {
    const focus = this.aura.focusText;
    this.statusEl?.setText((this.activeLink ? (this.playing ? "Aura · YouTube" : "Aura · Paused") : this.audio?.paused ? "Aura · Paused" : `Aura · ${this.currentTrack?.title || "Playing"}`) + (focus ? ` · ${focus}` : ""));
    this.refreshProgressDisplays();
  }
  private views() { return this.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view).filter((v): v is AuraView => v instanceof AuraView); }
  refreshTrack() { this.refreshStatus(); this.views().forEach(v => v.updateTrack()); }
  refreshViews() { // merge bursts of changes into one rebuild
    this.refreshStatus();
    if (this.viewTimer === null) this.viewTimer = window.setTimeout(() => { this.viewTimer = null; this.views().forEach(v => v.render()); this.app.workspace.getLeavesOfType(NOW_VIEW).forEach(l => { if (l.view instanceof NowPlayingView) l.view.reload(); }); }, 50);
  }
  async activateView() {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
  async openNowPlaying() {
    let leaf: WorkspaceLeaf | undefined = this.app.workspace.getLeavesOfType(NOW_VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getLeaf("tab"); await leaf.setViewState({ type: NOW_VIEW, active: true }); }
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
    const compact = options.compact?.toLowerCase() === "true" || options.layout?.toLowerCase() === "compact";
    const problem = options.playlist && !this.data.playlists.some(p => p.name === options.playlist) && !this.aura.smart(options.playlist) ? `No playlist named “${options.playlist}”.` : "";
    const wanted = options.track ? this.data.tracks.find(t => t.path === options.track || t.title.toLowerCase() === options.track.toLowerCase()) : undefined;
    const child = new MarkdownRenderChild(wrapper);
    ctx.addChild(child);
    this.buildPlayer(wrapper, compact, options.playlist, this.data.x.options.linkPlayer);
    if (problem || (options.track && !wanted)) wrapper.createDiv({ cls: "aura-empty", attr: { role: "alert" }, text: problem || `Track not found: ${options.track}` });
    if (wanted) wrapper.createEl("button", { cls: "aura-action", text: `Play track: ${wanted.title}` }).addEventListener("click", () => void this.playClip(wanted.path, options.start, options.end));
    if (options.title) {
      const eyebrow = wrapper.querySelector<HTMLElement>(".aura-eyebrow");
      if (eyebrow) eyebrow.setText(options.title);
    }
    if (options.playlist) {
      const launch = wrapper.createEl("button", { cls: "aura-action aura-embed-playlist", text: `Play playlist: ${options.playlist}` });
      launch.addEventListener("click", () => void this.playPlaylist(options.playlist));
    }
  }
  private clipStop: (() => void) | null = null;
  async playClip(path: string, start = "", end = "") {
    const seconds = (v: string) => v.replace(/["']/g, "").split(":").reduce((sum, x) => sum * 60 + (Number(x) || 0), 0);
    this.clipStop?.();
    await this.playTrack(path, "");
    if (this.data.currentTrack !== path) return;
    if (start) this.audio.currentTime = seconds(start);
    const stopAt = seconds(end);
    if (!stopAt) return;
    const watch = () => {
      if (this.data.currentTrack !== path) this.clipStop?.();
      else if (this.audio.currentTime >= stopAt) { this.clipStop?.(); this.audio.pause(); }
    };
    this.clipStop = () => { this.audio.removeEventListener("timeupdate", watch); this.clipStop = null; };
    this.audio.addEventListener("timeupdate", watch);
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
      this.buildPlayer(wrapper, false, "", true);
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
    if (artist) artist.setText(track ? track.artist || track.path : "Your vault music library");
    const mute = el.querySelector<HTMLButtonElement>("[data-action='mute']"), muted = this.muted ? "volume-x" : "volume-2";
    if (mute && mute.dataset.icon !== muted) { mute.dataset.icon = muted; setIcon(mute, muted); mute.setAttribute("aria-pressed", String(this.muted)); }
    const icon = this.playing ? "pause" : "play";
    if (play && play.dataset.icon !== icon) { play.dataset.icon = icon; play.empty(); setIcon(play, icon); }
    if (progress) { progress.max = String(this.length); progress.value = String(this.position); }
    if (time) time.setText(this.showRemaining ? `-${formatTime(Math.max(0, this.length - this.position))}` : formatTime(this.length));
    el.querySelector<HTMLElement>(".aura-elapsed")?.setText(formatTime(this.position));
    const status = el.querySelector<HTMLElement>(".aura-state");
    if (status) status.setText(this.activeLink ? (this.playing ? "NOW PLAYING" : this.activeLink.info?.state === 2 ? "PAUSED" : "YOUTUBE") : this.audio.error && this.audio.src ? "ERROR" : this.audio.paused ? "PAUSED" : this.audio.readyState < 3 ? "LOADING" : "NOW PLAYING");
    const set = (sel: string, v: string) => { const c = el.querySelector<HTMLInputElement>(sel); if (c && c !== el.ownerDocument.activeElement) c.value = v; };
    set(".aura-volume", String(this.audio.volume));
    set("[data-action='speed']", String(this.data.settings.speed));
    set("[data-action='sleep']", String(this.data.settings.sleepMinutes));
    el.querySelector<HTMLElement>(".aura-left")?.setText(this.sleepTimer !== null ? `Stops in ${formatTime(Math.max(0, (this.sleepEnd - Date.now()) / 1000))}` : "");
    el.querySelector("[data-action='fav']")?.classList.toggle("is-active", this.data.favorites.includes(this.data.currentTrack));
    el.querySelector("[data-action='shuffle']")?.classList.toggle("is-active", this.data.shuffle);
    const rep = el.querySelector(".aura-repeat");
    if (rep) { const label = `Repeat ${this.data.settings.repeat}`; rep.setAttribute("aria-label", label); rep.setAttribute("title", label); rep.classList.toggle("is-active", this.data.settings.repeat !== "off"); }
  }
  // Lives outside the redrawn area, so refreshing the library never reloads the player.
  buildLinkPlayer(box: HTMLElement) {
    const input = box.createEl("input", { cls: "aura-search", attr: { type: "url", placeholder: "Paste a YouTube video or playlist link", "aria-label": "Music link" } });
    const play = box.createEl("button", { cls: "aura-action", text: "Play link" });
    const stop = box.createEl("button", { cls: "aura-action", text: "Close link player" });
    const terms = box.createDiv({ cls: "aura-muted" });
    terms.createSpan({ text: "By playing a link you agree to the " });
    terms.createEl("a", { text: "YouTube Terms of Service", href: "https://www.youtube.com/t/terms" });
    terms.createSpan({ text: ". See the " });
    terms.createEl("a", { text: "Google Privacy Policy", href: "https://policies.google.com/privacy" });
    terms.createSpan({ text: "." });
    const holder = box.createDiv();
    let own: LinkControl | null = null, frame: HTMLElement | null = null, poll: number | null = null;
    let ending = { index: -1, at: 0 }, rewound = false;
    let info: LinkInfo = { state: -1, time: 0, duration: 0, muted: false, index: -1 }, ready = false, single = false, heard = false;
    const close = () => { const was = own !== null; this.openLinks.delete(close); if (this.link === own) this.link = null; own = null; frame = null; if (poll !== null) window.clearInterval(poll); poll = null; holder.empty(); stop.hide(); if (was) this.refreshStatus(); };
    // Phones use an iframe, which reports its state and takes commands through messages
    const post = (message: object) => (frame as HTMLIFrameElement | null)?.contentWindow?.postMessage(JSON.stringify(message), "https://www.youtube.com");
    const start = () => {
      const link = input.value.match(/https:\/\/\S+/)?.[0] ?? "";
      const src = linkEmbed(link);
      if (!src) { new Notice("Aura: paste a YouTube video or public playlist link."); return; }
      this.link?.close();
      this.stop();
      close();
      // Desktop Obsidian may send YouTube no Referer (error 153). A webview can set one for this
      // player only, naming the app as YouTube's rules ask. Phones keep the normal iframe.
      const desktop = Platform.isDesktopApp;
      const attr: Record<string, string> = desktop
        ? { src, httpreferrer: "https://md.obsidian", title: "Link player" }
        : { src: `${src}&enablejsapi=1`, allow: "autoplay; encrypted-media", referrerpolicy: "strict-origin-when-cross-origin", title: "Link player" };
      const el = holder.createEl((desktop ? "webview" : "iframe") as "iframe", { cls: "aura-link-frame", attr });
      frame = el; info = { state: -1, time: 0, duration: 0, muted: this.audio.muted, index: -1 }; ending = { index: -1, at: 0 }; rewound = false; ready = false; heard = false; single = !src.includes("list=");
      const send = (func: string, args: (number | boolean)[] = []) => {
        if (func === "nextVideo" || func === "previousVideo") ending.at = 0; // a chosen skip is not undone
        if (desktop) {
          const view = el as unknown as { executeJavaScript(code: string, userGesture: boolean): Promise<unknown> };
          try { void view.executeJavaScript(linkScript(func, args), true).catch(() => {}); } catch { /* still loading */ }
        } else post({ event: "command", func: func === "toggle" ? (info.state === 1 || info.state === 3 ? "pauseVideo" : "playVideo") : func, args });
      };
      own = this.link = { el, info, send, close };
      this.openLinks.set(close, hear);
      el.addEventListener(desktop ? "did-finish-load" : "load", () => {
        if (!desktop) post({ event: "listening", id: 1, channel: "widget" });
        send("setVolume", [Math.round(this.audio.volume * 100)]);
      });
      if (desktop) {
        el.addEventListener("media-started-playing", () => { if (frame === el) update({ state: 1 }); });
        el.addEventListener("media-paused", () => { if (frame === el && info.state !== 0) update({ state: 2 }); });
      } else poll = window.setInterval(() => {
        // YouTube can miss the first hello, so keep asking until it answers
        if (heard) return;
        post({ event: "listening", id: 1, channel: "widget" });
        post({ event: "command", func: "addEventListener", args: ["onStateChange"] });
      }, 500);
      // The desktop web view cannot message the app, so ask it for its state instead.
      if (desktop) poll = window.setInterval(() => {
        const view = el as unknown as { executeJavaScript(code: string): Promise<unknown> };
        try { void view.executeJavaScript(LINK_STATE).then(text => { if (frame === el && typeof text === "string" && text) update(JSON.parse(text) as Partial<LinkInfo>); }).catch(() => {}); } catch { /* still loading */ }
      }, 500);
      stop.show();
    };
    close();
    const update = (next: Partial<LinkInfo>) => {
      const before = info.state;
      (["state", "time", "duration", "index"] as const).forEach(k => { const v = next[k]; if (typeof v === "number") info[k] = v; });
      if (typeof next.muted === "boolean") info.muted = next.muted;
      // apply the player's saved settings once it is really playing
      if (!ready && info.state === 1) {
        ready = true;
        own?.send("setVolume", [Math.round(this.audio.volume * 100)]);
        own?.send(this.audio.muted ? "mute" : "unMute");
        own?.send("setPlaybackRate", [this.data.settings.speed]);
        own?.send("setShuffle", [this.data.shuffle]);
        own?.send("setLoop", [this.data.settings.repeat !== "off"]);
        info.muted = this.audio.muted;
      }
      // YouTube only loops playlists, so a single video is restarted here
      if (before !== 0 && info.state === 0 && single && this.data.settings.repeat !== "off") { own?.send("seekTo", [0, true]); own?.send("playVideo"); }
      // Repeat one: rewind just before the end, so a playlist does not move on
      const nearEnd = info.duration > 5 && info.time >= info.duration - 1.5;
      if (this.data.settings.repeat !== "one") { ending.at = 0; rewound = false; }
      else {
        if (ending.at && Date.now() - ending.at < 4000 && info.index !== ending.index) {
          ending.at = 0;
          own?.send("playVideoAt", [ending.index]); // it moved on anyway, so go back
        } else if (nearEnd && !single && info.index >= 0) ending = { index: info.index, at: Date.now() };
        if (!nearEnd) rewound = false;
        else if (!rewound && info.state === 1) { rewound = true; own?.send("seekTo", [0, true]); own?.send("playVideo"); }
      }
      this.refreshStatus();
    };
    const hear = (e: MessageEvent) => {
      if (!frame || e.origin !== "https://www.youtube.com" || e.source !== (frame as HTMLIFrameElement).contentWindow) return;
      try {
        const message = JSON.parse(String(e.data)) as { event?: string; info?: number | { playerState?: number; currentTime?: number; duration?: number; muted?: boolean; playlistIndex?: number } };
        heard = true;
        const got = message.info;
        if (message.event === "onStateChange" && typeof got === "number") update({ state: got });
        else if (got && typeof got === "object") update({ state: got.playerState, time: got.currentTime, duration: got.duration, muted: got.muted, index: got.playlistIndex });
      } catch { /* not a player message */ }
    };
    play.addEventListener("click", start);
    stop.addEventListener("click", close);
    input.addEventListener("keydown", e => { if (e.key === "Enter") start(); });
  }
  buildPlayer(root: HTMLElement, compact: boolean, playlist = "", links = false) {
    root.empty();
    this.cards.set(root, false);
    root.addClass("aura-card");
    if (compact) root.addClass("is-compact");
    const head = root.createDiv({ cls: "aura-card-head" });
    head.createDiv({ cls: "aura-eyebrow", text: "YOUR PERSONAL SOUNDSPACE" });
    head.createDiv({ cls: "aura-state", text: this.audio.paused ? "READY" : "NOW PLAYING" });
    root.createDiv({ cls: "aura-track-title", text: this.currentTrack?.title || "Choose a track" });
    root.createDiv({ cls: "aura-track-subtitle", text: this.currentTrack?.path || "Your vault music library" });
    if (links) this.buildLinkPlayer(root.createDiv({ cls: "aura-link" }));
    this.renderVaultSearch(root);
    const seek = root.createEl("input", { cls: "aura-seek", attr: { type: "range", min: "0", max: String(this.audio.duration || 0), step: "0.1", "aria-label": "Seek" } });
    seek.dataset.action = "seek"; seek.value = String(this.audio.currentTime || 0);
    seek.addEventListener("input", () => this.seekTo(Number(seek.value)));
    const times = root.createDiv({ cls: "aura-times" });
    times.createSpan({ cls: "aura-elapsed" });
    const total = times.createEl("button", { cls: "aura-time", attr: { title: "Show remaining or total time" } });
    total.addEventListener("click", () => { this.showRemaining = !this.showRemaining; this.refreshProgressDisplays(); });
    const controls = root.createDiv({ cls: "aura-controls" });
    makeButton(controls, "Previous", "skip-back", "aura-small", () => void this.previous());
    const play = makeButton(controls, "Play or pause", this.audio.paused ? "play" : "pause", "aura-play", () => void (!this.activeLink && playlist && this.audio.paused && this.data.context !== this.listKey(playlist) ? this.playPlaylist(playlist) : this.togglePlayback()));
    play.dataset.action = "play";
    makeButton(controls, "Next", "skip-forward", "aura-small", () => void this.next());
    makeButton(controls, "Stop", "square", "aura-small", () => this.stop());
    const extras = root.createDiv({ cls: "aura-extras" });
    const volume = extras.createEl("input", { attr: { type: "range", min: "0", max: "1", step: "0.01", "aria-label": "Volume" }, cls: "aura-volume" });
    volume.value = String(this.audio.volume); volume.addEventListener("input", () => this.setVolume(Number(volume.value)));
    const speed = extras.createEl("select", { cls: "aura-select", attr: { "aria-label": "Playback speed" } });
    [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].forEach(v => speed.createEl("option", { value: String(v), text: `${v}×` }));
    speed.dataset.action = "speed"; speed.value = String(this.audio.playbackRate); speed.addEventListener("change", () => this.setSpeed(Number(speed.value)));
    makeButton(extras, "Shuffle", "shuffle", this.data.shuffle ? "is-active" : "", () => this.toggleShuffle()).dataset.action = "shuffle";
    makeButton(extras, `Repeat ${this.data.settings.repeat}`, "repeat", "aura-repeat", () => this.cycleRepeat());
    const sleep = extras.createEl("select", { cls: "aura-select", attr: { "aria-label": "Sleep timer" } });
    [0, 5, 10, 15, 25, 30, 45, 50, 60, 90].forEach(v => sleep.createEl("option", { value: String(v), text: v === 0 ? "Sleep off" : `${v} min` }));
    makeButton(extras, "Favorite current song", "heart", "", () => { if (this.data.currentTrack) this.toggleFavorite(this.data.currentTrack); }).dataset.action = "fav";
    root.createDiv({ cls: "aura-muted aura-left" });
    sleep.dataset.action = "sleep"; sleep.value = String(this.data.settings.sleepMinutes); sleep.addEventListener("change", () => this.setSleep(Number(sleep.value)));
    makeButton(extras, "Focus session", "timer", "", () => this.aura.focusSession());
    makeButton(extras, "Copy timestamp link", "link", "", () => this.timestampLink());
    makeButton(extras, "Mute or unmute", "volume-2", "", () => this.toggleMute()).dataset.action = "mute";
    makeButton(extras, "Now Playing and lyrics", "maximize-2", "", () => void this.openNowPlaying());
    makeButton(extras, "Track details", "info", "", () => this.aura.details());
    if (!this.data.x.options.showSpeed) speed.addClass("aura-hidden");
    if (!this.data.x.options.showSleep) sleep.addClass("aura-hidden");
    this.updateEmbed(root);
  }
}

export class AuraView extends ItemView {
  plugin: AuraPlugin;
  private limit = PAGE;
  private listLimit = PAGE;
  private queueLimit = PAGE;
  private sort = "added";
  private queueEl: HTMLElement | null = null;
  constructor(leaf: WorkspaceLeaf, plugin: AuraPlugin) { super(leaf); this.plugin = plugin; }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Aura Music Player"; }
  getIcon() { return "audio-lines"; }
  async onOpen() {
    this.contentEl.empty();
    if (this.plugin.data.x.options.linkPlayer) this.plugin.buildLinkPlayer(this.contentEl.createDiv({ cls: "aura-link" }));
    this.body = this.contentEl.createDiv();
    this.render();
  }
  private body!: HTMLElement;
  async onClose() {}
  toggleList(name: string) { this.listLimit = PAGE; this.plugin.openList = this.plugin.openList === name ? "" : name; this.render(); }
  private editButtons(row: HTMLElement, list: string[], i: number) {
    makeButton(row, "Move up", "arrow-up", "aura-tiny", () => this.plugin.editList(list, i, i - 1));
    makeButton(row, "Move down", "arrow-down", "aura-tiny", () => this.plugin.editList(list, i, i + 1));
    makeButton(row, "Remove", "x", "aura-tiny", () => this.plugin.editList(list, i));
  }
  private renderList(c: HTMLElement, name: string) {
    const recent = name === RECENT || name === `${G}added`;
    const playlist = this.plugin.data.playlists.find(p => p.name === name);
    if (!playlist && name.startsWith(`${G}by:`)) {
      const kind = name.slice(4);
      [...new Set(this.plugin.data.tracks.map(t => this.plugin.groupOf(t, kind)))].sort().forEach(group => c.createEl("button", { cls: "aura-action", text: group }).addEventListener("click", () => this.toggleList(`${G}${kind}:${group}`)));
      return;
    }
    const grouped = !playlist && new RegExp(`^${G}(artist|album|genre|folder):`).test(name);
    if (!recent && !grouped && name !== FAVORITES && !playlist) return;
    const paths = name === `${G}added` ? this.plugin.listTracks(name) : recent ? this.plugin.data.history : grouped ? this.plugin.listTracks(name) : playlist ? playlist.tracks : this.plugin.data.favorites;
    const editable = !recent && !grouped && name !== "All Music";
    c.createEl("h3", { cls: "aura-section-title", text: name === `${G}added` ? "Recently added" : recent ? "Recently played" : playlist ? name : name.replace(new RegExp(`^${G}(\\w+:)?`), "") });
    if (!recent) c.createEl("button", { cls: "aura-action", text: "Play all" }).addEventListener("click", () => void this.plugin.playPlaylist(name));
    if (!paths.length) c.createDiv({ cls: "aura-empty", text: "Nothing here yet. Add songs from the music library below." });
    let dragged = -1;
    paths.slice(0, this.listLimit).forEach((path, i) => {
      const row = c.createDiv({ cls: `aura-track-row ${path === this.plugin.data.currentTrack ? "is-current" : ""}`, attr: { "data-path": path } });
      row.createDiv({ cls: "aura-track-info", text: this.plugin.findTrack(path)?.title || titleFromPath(path) });
      makeButton(row, "Play track", "play", "aura-tiny", () => void this.plugin.playTrack(path, recent ? "" : name));
      if (!editable) return;
      this.editButtons(row, paths, i);
      row.draggable = true;
      row.addEventListener("dragstart", () => { dragged = i; });
      row.addEventListener("dragover", e => e.preventDefault());
      row.addEventListener("drop", e => { e.preventDefault(); if (dragged >= 0) this.plugin.editList(paths, dragged, i); });
    });
    if (paths.length > this.listLimit) c.createEl("button", { cls: "aura-action", text: "Show more" }).addEventListener("click", () => { this.listLimit += PAGE; this.render(); });
  }
  private addArt(player: HTMLElement) {
    const now = this.plugin.currentTrack;
    player.querySelector(".aura-art")?.remove();
    if (now) void this.plugin.artFor(now).then(src => {
      if (src && now === this.plugin.currentTrack && !player.querySelector(".aura-art")) player.createEl("img", { cls: "aura-art", attr: { src, alt: "Album art" } });
    });
  }
  updateTrack() {
    if (this.plugin.openList === RECENT) { this.render(); return; }
    const c = this.contentEl;
    c.querySelectorAll<HTMLElement>("[data-path]").forEach(row => row.classList.toggle("is-current", row.dataset.path === this.plugin.data.currentTrack));
    const player = c.querySelector<HTMLElement>(".aura-sidebar-card");
    if (player) this.addArt(player);
    this.renderQueue();
  }
  private renderQueue() {
    const queue = this.queueEl;
    if (!queue) return;
    queue.empty();
    if (this.plugin.data.queue.length) queue.createEl("button", { cls: "aura-action", text: "Clear queue" }).addEventListener("click", () => {
      if (this.plugin.data.queue.length < 5) { this.plugin.clearQueue(); return; }
      new AuraModal(this.plugin.app, `Clear ${this.plugin.data.queue.length} queued songs?`, (el, close) => {
        el.createEl("button", { cls: "mod-warning", text: "Clear queue" }).addEventListener("click", () => { close(); this.plugin.clearQueue(); });
      }).open();
    });
    else queue.createDiv({ cls: "aura-empty", text: "Your queue is empty." });
    this.plugin.data.queue.slice(0, this.queueLimit).forEach((path, i) => {
      const row = queue.createDiv({ cls: "aura-queue-row aura-track-row" });
      row.createDiv({ cls: "aura-track-info", text: `${i + 1}. ${this.plugin.findTrack(path)?.title || titleFromPath(path)}` });
      this.editButtons(row, this.plugin.data.queue, i);
    });
    if (this.plugin.data.queue.length > this.queueLimit) queue.createEl("button", { cls: "aura-action", text: "Show more" }).addEventListener("click", () => { this.queueLimit += PAGE; this.renderQueue(); });
  }
  render() {
    const c = this.body ?? this.contentEl;
    const controls = (): HTMLElement[] => Array.from(c.querySelectorAll<HTMLElement>("button, select, input:not([type='search'])"));
    const describe = (e?: HTMLElement) => e ? e.getAttribute("aria-label") || e.textContent : null;
    const focusAt = controls().indexOf(activeDocument.activeElement as HTMLElement), focusName = describe(controls()[focusAt]);
    const searches = () => Array.from(c.querySelectorAll<HTMLInputElement>("input[type='search']"));
    const before = searches().map(i => ({ value: i.value, focused: i === activeDocument.activeElement }));
    const scroll = this.contentEl.scrollTop;
    c.empty(); this.contentEl.addClass("aura-view");
    const header = c.createDiv({ cls: "aura-view-header" });
    header.createDiv({ cls: "aura-eyebrow", text: "YOUR PERSONAL SOUNDSPACE" });
    header.createEl("h2", { text: "AURA" });
    header.createDiv({ cls: "aura-muted", text: "Music for your workspace." });
    const player = c.createDiv({ cls: "aura-card aura-sidebar-card" });
    this.plugin["buildPlayer"](player, false);
    this.addArt(player);
    const actions = c.createDiv({ cls: "aura-section-actions" });
    const scan = actions.createEl("button", { text: "Scan vault for audio", cls: "aura-action" });
    scan.addEventListener("click", () => void this.plugin.scanVault());
    const add = actions.createEl("button", { text: "New playlist", cls: "aura-action" });
    add.addEventListener("click", () => {
      askName(this.plugin.app, "New playlist", "", name => this.plugin.createPlaylist(name));
    });
    actions.createEl("button", { text: "Add songs from device", cls: "aura-action" }).addEventListener("click", () => this.plugin.addFromDevice());
    actions.createEl("button", { text: "Scan storage", cls: "aura-action" }).addEventListener("click", () => this.plugin.confirmStorageScan());
    actions.createEl("button", { text: "Export M3U", cls: "aura-action" }).addEventListener("click", () => void this.plugin.exportM3U());
    actions.createEl("button", { text: "Import M3U", cls: "aura-action" }).addEventListener("click", () => {
      pickFiles(".m3u,.m3u8", false, ([file]) => void file.text().then(text => this.plugin.importM3U(file.name.replace(/\.m3u8?$/i, ""), text)));
    });
    c.createEl("h3", { text: "Playlists", cls: "aura-section-title" });
    this.plugin.data.playlists.forEach(p => {
      const row = c.createDiv({ cls: "aura-list-row" });
      const info = row.createDiv({ cls: "aura-list-info" });
      info.createEl("button", { text: p.name, cls: "aura-list-title" }).addEventListener("click", () => this.toggleList(p.name));
      info.createDiv({ text: `${p.tracks.length} tracks`, cls: "aura-muted" });
      makeButton(row, "Play playlist", "play", "aura-tiny", () => void this.plugin.playPlaylist(p.name));
      if (p.name === "All Music") return;
      makeButton(row, "Rename playlist", "pencil", "aura-tiny", () => askName(this.plugin.app, "Rename playlist", p.name, name => this.plugin.renamePlaylist(p.name, name)));
      makeButton(row, "Delete playlist", "trash-2", "aura-tiny", () => new AuraModal(this.plugin.app, `Delete "${p.name}"?`, (el, close) => {
        el.createEl("p", { text: "Your audio files stay in the vault." });
        el.createEl("button", { cls: "mod-warning", text: "Delete playlist" }).addEventListener("click", () => { close(); this.plugin.deletePlaylist(p.name); });
      }).open());
    });
    const lists = c.createDiv({ cls: "aura-section-actions" });
    for (const [name, label] of [[FAVORITES, "Favorites"], [RECENT, "Recently played"], [`${G}added`, "Recently added"]]) lists.createEl("button", { cls: "aura-action", text: label }).addEventListener("click", () => this.toggleList(name));
    for (const kind of ["artist", "album", "genre", "folder"]) lists.createEl("button", { cls: "aura-action", text: `${kind[0].toUpperCase()}${kind.slice(1)}s` }).addEventListener("click", () => this.toggleList(`${G}by:${kind}`));
    this.plugin.aura.decorate(c);
    if (this.plugin.openList) this.renderList(c, this.plugin.openList);
    c.createEl("h3", { text: "Music library", cls: "aura-section-title" });
    const search = c.createEl("input", { cls: "aura-search", attr: { type: "search", placeholder: "Search… (genre:jazz year:1990..1999 duration:<180)", "aria-label": "Search library", list: "aura-searches" } });
    const past = c.createEl("datalist", { attr: { id: "aura-searches" } });
    this.plugin.data.x.searches.forEach(value => past.createEl("option", { value }));
    search.addEventListener("change", () => this.plugin.aura.remember(search.value));
    const sort = c.createEl("select", { cls: "aura-select", attr: { "aria-label": "Sort library" } });
    for (const [value, text] of [["added", "Oldest added"], ["date", "Newest added"], ["title", "Title"], ["artist", "Artist"], ["album", "Album"], ["duration", "Duration"], ["year", "Year"], ["plays", "Most played"], ["rating", "Highest rated"]]) sort.createEl("option", { value, text });
    sort.value = this.sort;
    const list = c.createDiv({ cls: "aura-track-list" });
    sort.addEventListener("change", () => { this.sort = sort.value; renderTracks(search.value); });
    const renderTracks = (query = "") => {
      list.empty();
      const files = query.trim()
        ? this.plugin.searchVault(query)
        : this.plugin.data.tracks.filter(t => t.path.startsWith(EXT) || this.plugin.app.vault.getAbstractFileByPath(t.path) instanceof TFile);
      const key = this.sort;
      if (!query.trim() && key === "date") files.reverse();
      else if (!query.trim() && (key === "duration" || key === "year" || key === "plays" || key === "rating")) {
        const value = (path: string) => key === "rating" ? this.plugin.data.x.ratings[path] || 0 : this.plugin.findTrack(path)?.[key] || 0;
        files.sort((a, b) => key === "plays" || key === "rating" ? value(b.path) - value(a.path) : value(a.path) - value(b.path));
      }
      else if (!query.trim() && key !== "added") {
        const value = (path: string) => { const t = this.plugin.findTrack(path); return String(t?.[key as "title" | "artist" | "album"] || "\uffff"); };
        files.sort((a, b) => value(a.path).localeCompare(value(b.path)));
      }
      if (!files.length) list.createDiv({ cls: "aura-empty", text: query.trim() ? "No matching audio found in your vault." : "No tracks yet. Scan your vault to find audio files." });
      files.slice(0, this.limit).forEach(file => {
        const track: Track = this.plugin.findTrack(file.path) || { path: file.path, title: titleFromPath(file.path), plays: 0 };
        const row = list.createDiv({ cls: `aura-track-row ${track.path === this.plugin.data.currentTrack ? "is-current" : ""}`, attr: { "data-path": track.path } });
        const text = row.createDiv({ cls: "aura-track-info" });
        text.createDiv({ cls: "aura-track-name", text: track.title });
        text.createDiv({ cls: "aura-muted aura-path", text: track.duration ? `${formatTime(track.duration)} · ${track.path}` : track.path });
        makeButton(row, "Play track", "play", "aura-tiny", () => void this.plugin.playTrack(file.path, ""));
        makeButton(row, this.plugin.data.favorites.includes(track.path) ? "Unfavorite" : "Favorite", "heart", this.plugin.data.favorites.includes(track.path) ? "is-active aura-tiny" : "aura-tiny", () => this.plugin.toggleFavorite(track.path));
        makeButton(row, "Play next", "list-start", "aura-tiny", () => this.plugin.addToQueue(track.path, true));
        makeButton(row, "Add to queue", "list-plus", "aura-tiny", () => this.plugin.addToQueue(track.path));
        makeButton(row, "Track details", "info", "aura-tiny", () => this.plugin.aura.details(track.path));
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
      if (files.length > this.limit) list.createEl("button", { cls: "aura-action", text: "Show more" }).addEventListener("click", () => { this.limit += PAGE; renderTracks(search.value); });
    };
    search.addEventListener("input", () => renderTracks(search.value));
    renderTracks();
    c.createEl("h3", { text: "Up next", cls: "aura-section-title" });
    this.queueEl = c.createDiv({ cls: "aura-queue" });
    this.renderQueue();
    const stats = c.createDiv({ cls: "aura-stats" });
    const totalPlays = this.plugin.data.tracks.reduce((sum, t) => sum + (t.plays || 0), 0);
    stats.setText(`${this.plugin.data.tracks.length} tracks · ${totalPlays} plays · ${this.plugin.data.favorites.length} favorites`);
    searches().forEach((input, i) => {
      if (!before[i]) return;
      input.value = before[i].value;
      input.dispatchEvent(new Event("input"));
      if (before[i].focused) input.focus();
    });
    const again = controls()[focusAt];
    if (again && describe(again) === focusName) again.focus();
    this.contentEl.scrollTop = scroll;
  }
}

class AuraSettingTab extends PluginSettingTab {
  plugin: AuraPlugin;
  constructor(app: App, plugin: AuraPlugin) { super(app, plugin); this.plugin = plugin; }
  private rows() {
    return [
      { name: "Default volume", desc: "Volume from 0 to 100%.", render: (setting: Setting) => { setting.addSlider(s => s.setLimits(0, 1, 0.01).setValue(this.plugin.data.settings.volume).onChange(v => { this.plugin.data.settings.volume = v; this.plugin.audio.volume = v; this.plugin.saveSoon(); })); } },
      { name: "Playback speed", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ "0.5": "0.5×", "0.75": "0.75×", "1": "1×", "1.25": "1.25×", "1.5": "1.5×", "1.75": "1.75×", "2": "2×" }).setValue(String(this.plugin.data.settings.speed)).onChange(v => { this.plugin.setSpeed(Number(v)); })); } },
      { name: "Default repeat mode", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ off: "Off", one: "One track", all: "All tracks" }).setValue(this.plugin.data.settings.repeat).onChange(v => { this.plugin.data.settings.repeat = v as RepeatMode; this.plugin.saveSoon(); this.plugin.refreshViews(); })); } },
      { name: "Autoplay on plugin load", desc: "May be blocked by Obsidian or the operating system.", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.autoplay).onChange(v => { this.plugin.data.settings.autoplay = v; this.plugin.saveSoon(); })); } },
      { name: "Remember playback position", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.rememberPosition).onChange(v => { this.plugin.data.settings.rememberPosition = v; this.plugin.saveSoon(); })); } },
      { name: "Show status bar", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.showStatusBar).onChange(v => { this.plugin.data.settings.showStatusBar = v; this.plugin.saveSoon(); new Notice("Reload Obsidian to update the status bar item."); })); } },
      { name: "Audio folder", desc: "Optional folder for organizing music. Leave blank to scan the whole vault.", render: (setting: Setting) => { setting.addText(t => t.setPlaceholder("System/Music").setValue(this.plugin.data.settings.audioFolder).onChange(v => { this.plugin.data.settings.audioFolder = v.trim(); this.plugin.saveSoon(); })); } },
      { name: "Sleep timer", desc: "Current timer duration in minutes; choose 0 to disable.", render: (setting: Setting) => { setting.addDropdown(d => d.addOptions({ "0": "Off", "5": "5 minutes", "10": "10 minutes", "15": "15 minutes", "25": "25 minutes", "30": "30 minutes", "45": "45 minutes", "50": "50 minutes", "60": "60 minutes", "90": "90 minutes" }).setValue(String(this.plugin.data.settings.sleepMinutes)).onChange(v => this.plugin.setSleep(Number(v)))); } },
      { name: "Listening log", desc: "Add each played track to a daily note named YYYY-MM-DD.", render: (setting: Setting) => { setting.addToggle(t => t.setValue(this.plugin.data.settings.log).onChange(v => { this.plugin.data.settings.log = v; this.plugin.saveSoon(); })); } },
      { name: "Log folder", desc: "Your daily notes folder. Blank means the vault root.", render: (setting: Setting) => { setting.addText(t => t.setValue(this.plugin.data.settings.logFolder).onChange(v => { this.plugin.data.settings.logFolder = v.trim(); this.plugin.saveSoon(); })); } },
      { name: "Resume tracks longer than (minutes)", desc: "Default 10. Use 0 to resume every track.", render: (setting: Setting) => { setting.addText(t => t.setValue(String(this.plugin.data.settings.resumeMinutes)).onChange(v => { if (!v.trim()) return; this.plugin.data.settings.resumeMinutes = Math.max(0, Number(v) || 0); this.plugin.saveSoon(); })); } },
      ...this.plugin.aura.settingRows(),
      { name: "Scan vault", desc: "Find supported audio files in your vault and add them to All Music.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Scan now").onClick(() => void this.plugin.scanVault())); } },
      { name: "Export library data", desc: "Download playlists, favorites, and track metadata as JSON.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Export JSON").onClick(() => {
      const path = `aura-library-${Date.now()}.json`;
      void this.plugin.app.vault.adapter.write(path, JSON.stringify(this.plugin.data, null, 2)).then(() => new Notice(`Aura: saved ${path} in your vault.`), () => new Notice("Aura: export failed."));
    })); } },
      { name: "Import library data", desc: "Import an Aura JSON backup. This replaces current Aura library data.", render: (setting: Setting) => { setting.addButton(b => b.setButtonText("Import JSON").onClick(() => {
      pickFiles("application/json", false, ([file]) => { void (async () => {
        try {
          const parsed = JSON.parse(await file.text()) as Partial<AuraData>;
          if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.playlists)) throw new Error("Invalid Aura backup");
          new AuraModal(this.plugin.app, "Replace your library?", (el, close) => {
            el.createEl("p", { text: "Your current playlists, favorites and settings will be replaced." });
            el.createEl("button", { cls: "mod-warning", text: "Replace" }).addEventListener("click", () => {
              close(); this.plugin.importData(parsed);
              void this.plugin.saveData(this.plugin.data); this.plugin.refreshViews(); new Notice("Aura library imported.");
            });
          }).open();
        } catch { new Notice("Aura: invalid JSON backup."); }
      })(); });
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
