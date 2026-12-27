import { App, Modal, Notice, Platform, Setting, TFile, requestUrl, setIcon } from "obsidian";
import type AuraPlugin from "./main";
import type { Track } from "./main";
import { AudioEngine } from "./engine";
import {
  BANDS, readLyrics, DEFAULT_OPTIONS, FIELDS, OPS, PRESETS, Options, Phase, SmartList, Rule,
  appendUnder, cleanExtra, dayKey, decodeText, fill, focusPlan, matchQuery, smartMatches, stats, streak
} from "./logic";

/** The input is attached to the page: some webviews will not open a picker for a detached one. */
export function pickFiles(accept: string, multiple: boolean, use: (files: File[]) => void) {
  const body = activeDocument.body;
  body.querySelectorAll(".aura-file-input").forEach(el => el.remove());
  const input = body.createEl("input", { cls: "aura-file-input", attr: { type: "file", accept, tabindex: "-1", "aria-hidden": "true" } });
  input.multiple = multiple;
  input.addEventListener("change", () => { const files = Array.from(input.files || []); input.remove(); if (files.length) use(files); });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

export class AuraModal extends Modal {
  constructor(app: App, private heading: string, private build: (el: HTMLElement, close: () => void) => void) { super(app); }
  onOpen() {
    this.modalEl.addClass("aura-modal");
    this.titleEl.setText(this.heading);
    this.build(this.contentEl, () => this.close());
  }
  onClose() { this.contentEl.empty(); }
}

const button = (el: HTMLElement, text: string, run: () => void, cls = "aura-action") => {
  const b = el.createEl("button", { cls, text });
  b.addEventListener("click", run);
  return b;
};
const field = (el: HTMLElement, label: string, value = "", type = "text") => {
  const wrap = el.createEl("label", { cls: "aura-field", text: label });
  const input = wrap.createEl("input", { attr: { type } });
  input.value = value;
  if (type === "checkbox") wrap.addClass("is-checkbox");
  return input;
};
const choose = (el: HTMLElement, label: string, options: [string, string][], value = "") => {
  const select = el.createEl("select", { cls: "aura-select", attr: { "aria-label": label } });
  options.forEach(([v, text]) => select.createEl("option", { value: v, text }));
  if (value) select.value = value;
  return select;
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hours = (s: number) => s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 60)} min`;
export const SMART = "\u0000smart:";

export class Features {
  engine: AudioEngine;
  failed = new Set<string>();
  listeners = new Set<() => void>();
  private focus: { plan: Phase[]; index: number; left: number; ends: number; timer: number | null; note: string } | null = null;
  private lastLookup = 0;

  constructor(private p: AuraPlugin) { this.engine = new AudioEngine(p); }
  private get x() { return this.p.data.x; }
  private get app() { return this.p.app; }
  private get o() { return this.x.options; }
  private save() { this.p.saveSoon(); this.p.refreshViews(); }
  emit() { this.listeners.forEach(run => run()); }
  dispose() { this.stopFocus(false); this.engine.dispose(); }

  // ───────── Library data ─────────
  /** A track together with its annotations, for search, rules and statistics. */
  full(t: Track) { return { ...t, rating: this.x.ratings[t.path], tags: this.x.tags[t.path], favorite: this.p.data.favorites.includes(t.path) }; }
  matches(path: string, fallbackTitle: string, query: string) { return matchQuery(this.full(this.p.findTrack(path) || { path, title: fallbackTitle }), query); }
  smart(name: string): SmartList | undefined { return this.x.smart.find(s => s.name === name); }
  smartTracks(list: SmartList): string[] {
    const favorites = new Set(this.p.data.favorites), now = Date.now();
    const hits = this.p.data.tracks.filter(t => smartMatches({ ...t, rating: this.x.ratings[t.path], tags: this.x.tags[t.path], favorite: favorites.has(t.path) }, list, now));
    const key = list.sort as "title" | "artist" | "year" | "duration" | "plays" | "added" | undefined;
    if (key) hits.sort((a, b) => (list.desc ? -1 : 1) * (key === "title" || key === "artist" ? String(a[key] || "").localeCompare(String(b[key] || "")) : (a[key] || 0) - (b[key] || 0)));
    return hits.slice(0, list.limit || hits.length).map(t => t.path);
  }
  remember(query: string) {
    const q = query.trim();
    if (!q) return;
    this.x.searches = [q, ...this.x.searches.filter(s => s !== q)].slice(0, 10);
    this.p.saveSoon();
  }

  // ───────── Listening history ─────────
  private counts(path: string) { return !this.o.privateSession && !this.x.excluded.includes(path); }
  heard(path: string, seconds: number) { if (this.counts(path)) { const day = dayKey(Date.now()); this.x.days[day] = (this.x.days[day] || 0) + seconds; } }
  played(path: string) { if (this.counts(path)) this.x.plays = [...this.x.plays.slice(-4999), { p: path, t: Date.now() }]; }

  // ───────── Notes ─────────
  private link(path: string, at: number) {
    const t = this.p.findTrack(path), enc = (v: string) => encodeURIComponent(v).replace(/\(/g, "%28").replace(/\)/g, "%29");
    return `[${clock(at)} ${(t?.title || path).replace(/[[\]]/g, "")}](obsidian://aura?vault=${enc(this.app.vault.getName())}&file=${enc(path)}&t=${Math.floor(at)})`;
  }
  async addToNote(text: string, file = this.app.workspace.getActiveFile(), heading = "") {
    if (!file || file.extension !== "md") { new Notice("Aura: open a note first."); return; }
    try { await this.app.vault.process(file, note => appendUnder(note, heading, text)); new Notice(`Aura: added to ${file.basename}.`); }
    catch { new Notice("Aura: could not edit that note."); }
  }
  /** The playlist for a note: its own property first, then the closest folder that has one. */
  playlistFor(file: TFile): string | undefined {
    const own: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.["aura-playlist"];
    if (typeof own === "string") return own;
    const parts = file.path.split("/").slice(0, -1);
    for (; parts.length; parts.pop()) { const found = this.x.folders[parts.join("/")]; if (found) return found; }
    return undefined;
  }
  private listNames() { return [...this.p.data.playlists.map(p => p.name), ...this.x.smart.map(s => s.name)]; }
  atmosphere() {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") { new Notice("Aura: open a note first."); return; }
    const folder = file.path.split("/").slice(0, -1).join("/");
    new AuraModal(this.app, "Playlist for this place", (el, close) => {
      const list = choose(el, "Playlist", [["", "None"], ...this.listNames().map(n => [n, n] as [string, string])], this.playlistFor(file) || "");
      button(el, `Use for this note (adds an aura-playlist property)`, () => {
        close();
        void this.app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => { if (list.value) front["aura-playlist"] = list.value; else delete front["aura-playlist"]; });
      });
      if (folder) button(el, `Use for the folder “${folder}”`, () => {
        close(); if (list.value) this.x.folders[folder] = list.value; else delete this.x.folders[folder];
        this.p.saveSoon();
      });
    }).open();
  }

  // ───────── Lyrics ─────────
  lyricFiles(): TFile[] { return this.app.vault.getFiles().filter(f => /^(lrc|txt)$/i.test(f.extension)); }
  private async read(file: TFile) { return decodeText(new Uint8Array(await this.app.vault.readBinary(file))); }
  /** Saved lyrics, then an attached file, then a file with the song's own name beside it. */
  async lyrics(path: string): Promise<string> {
    const ref = this.x.lyrics[path];
    if (ref?.text !== undefined) return ref.text;
    if (ref?.file === "-") return "";
    const base = path.replace(/\.[^./\\]+$/, ""), slash = base.lastIndexOf("/");
    const beside = [`${base}.lrc`, `${base}.txt`, `${base.slice(0, slash + 1)}lyrics/${base.slice(slash + 1)}.lrc`];
    for (const candidate of ref?.file ? [ref.file] : beside) {
      const file = this.app.vault.getAbstractFileByPath(candidate);
      if (file instanceof TFile) return this.read(file);
    }
    if (ref?.file) return "";
    const song = this.app.vault.getAbstractFileByPath(path);
    if (!(song instanceof TFile)) return "";
    try { return readLyrics(new Uint8Array(await this.app.vault.readBinary(song))); } catch { return ""; }
  }
  /** Sends only the song's title, artist and album to LRCLIB, and only after the user turns this on. */
  private async lookUp(t: Track): Promise<string> {
    if (Date.now() - this.lastLookup < 2000) { new Notice("Aura: wait a moment before searching again."); return ""; }
    this.lastLookup = Date.now();
    const query = new URLSearchParams({ track_name: t.title, ...(t.artist ? { artist_name: t.artist } : {}), ...(t.album ? { album_name: t.album } : {}) });
    try {
      const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 10000));
      const response = await Promise.race([requestUrl({ url: `https://lrclib.net/api/search?${query.toString()}` }), timeout]);
      const found = (response.json as { duration?: number; syncedLyrics?: string; plainLyrics?: string }[])
        .filter(r => r.syncedLyrics || r.plainLyrics)
        .sort((a, b) => Math.abs((a.duration || 0) - (t.duration || 0)) - Math.abs((b.duration || 0) - (t.duration || 0)))[0];
      if (!found) new Notice("Aura: no lyrics found on LRCLIB.");
      return found?.syncedLyrics || found?.plainLyrics || "";
    } catch { new Notice("Aura: LRCLIB could not be reached."); return ""; }
  }
  editLyrics(path = this.p.data.currentTrack) {
    const t = this.p.findTrack(path);
    if (!t) { new Notice("Aura: play a track first."); return; }
    new AuraModal(this.app, `Lyrics: ${t.title}`, (el, close) => {
      const area = el.createEl("textarea", { cls: "aura-lyrics-edit", attr: { rows: "12", placeholder: "Paste or type lyrics. [mm:ss.xx] at the start of a line times it.", "aria-label": "Lyrics" } });
      let attached = "";
      void this.lyrics(path).then(text => { area.value = text; });
      const files = choose(el, "Lyrics file", [["", "Attach a .lrc or .txt file…"], ...this.lyricFiles().map(f => [f.path, f.path] as [string, string])]);
      files.addEventListener("change", () => {
        const file = this.app.vault.getAbstractFileByPath(files.value);
        if (file instanceof TFile) { attached = file.path; void this.read(file).then(text => { area.value = text; }); }
      });
      area.addEventListener("input", () => { attached = ""; });
      button(el, "Stamp current time on this line", () => {
        const start = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1, at = this.p.audio.currentTime;
        const end = area.value.indexOf("\n", start), line = area.value.slice(start, end < 0 ? undefined : end);
        const stamped = `[${String(Math.floor(at / 60)).padStart(2, "0")}:${(at % 60).toFixed(2).padStart(5, "0")}]${line.replace(/^(\[[\d:.]+\])+\s*/, "")}`;
        area.value = area.value.slice(0, start) + stamped + (end < 0 ? "" : area.value.slice(end));
        const next = start + stamped.length + 1;
        attached = ""; area.focus(); area.setSelectionRange(next, next);
      });
      if (this.o.onlineLyrics) button(el, "Search LRCLIB (sends title, artist, album)", () => void this.lookUp(t).then(text => { if (text) { area.value = text; attached = ""; } }));
      const store = (ref: { file?: string; text?: string } | null) => {
        const offset = this.x.lyrics[path]?.offset;
        if (ref || offset) this.x.lyrics[path] = { ...ref, offset }; else delete this.x.lyrics[path];
        close(); this.save();
      };
      button(el, "Save (your music file is not changed)", () => store(attached ? { file: attached } : { text: area.value }), "aura-action mod-cta");
      button(el, "Detach lyrics", () => store({ file: "-" }));
      button(el, "Find matching file again", () => store(null));
    }).open();
  }

  // ───────── Track details, ratings, bookmarks ─────────
  details(path = this.p.data.currentTrack) {
    const t = this.p.findTrack(path);
    if (!t) { new Notice("Aura: play a track first."); return; }
    new AuraModal(this.app, t.title, (el, close) => {
      el.createDiv({ cls: "aura-muted", text: [t.albumArtist && `Album artist ${t.albumArtist}`, t.trackNo && `Track ${t.trackNo}`, t.discNo && `Disc ${t.discNo}`, path.split(".").pop()?.toUpperCase(), t.size && `${(t.size / 1048576).toFixed(1)} MB`, t.duration && clock(t.duration), t.gain !== undefined && `ReplayGain ${t.gain} dB`, path.startsWith("ext:") ? "Outside vault" : "Vault", this.x.overrides[path] ? "Edited in Aura" : "From file"].filter(Boolean).join(" · ") });
      const title = field(el, "Title", t.title), artist = field(el, "Artist", t.artist), album = field(el, "Album", t.album), genre = field(el, "Genre", t.genre), year = field(el, "Year", t.year ? String(t.year) : "", "number");
      const rating = choose(el, "Rating", [["", "No rating"], ...[1, 2, 3, 4, 5].map(n => [String(n), "★".repeat(n)] as [string, string])], String(this.x.ratings[path] || ""));
      const tags = field(el, "Tags and moods (comma separated)", (this.x.tags[path] || []).join(", "));
      const skip = field(el, "Leave out of statistics", "", "checkbox");
      skip.checked = this.x.excluded.includes(path);
      button(el, "Save", () => {
        const edited = { title: title.value.trim() || t.title, artist: artist.value.trim(), album: album.value.trim(), genre: genre.value.trim(), year: Number(year.value) || undefined };
        const changed = (Object.keys(edited) as (keyof typeof edited)[]).filter(k => (edited[k] || "") !== (t[k] || ""));
        if (changed.length) { this.x.overrides[path] = { ...this.x.overrides[path], ...Object.fromEntries(changed.map(k => [k, edited[k]])) }; Object.assign(t, this.x.overrides[path]); }
        if (rating.value) this.x.ratings[path] = Number(rating.value); else delete this.x.ratings[path];
        const clean = [...new Set(tags.value.split(",").map(v => v.trim()).filter(Boolean))];
        if (clean.length) this.x.tags[path] = clean; else delete this.x.tags[path];
        this.x.excluded = this.x.excluded.filter(p => p !== path).concat(skip.checked ? [path] : []);
        close(); this.save();
      }, "aura-action mod-cta");
      if (this.x.overrides[path]) button(el, "Restore tags from the file", () => { delete this.x.overrides[path]; close(); void this.p.reread(t).then(() => this.save()); });
      button(el, "Lyrics", () => { close(); this.editLyrics(path); });
      button(el, "Bookmark this moment", () => { close(); this.bookmark(path); });
      if (t.album) button(el, this.x.albums.includes(t.album) ? "Remove album bookmark" : "Bookmark album", () => {
        const name = t.album as string;
        this.x.albums = this.x.albums.includes(name) ? this.x.albums.filter(a => a !== name) : [...this.x.albums, name];
        close(); this.save();
      });
      button(el, "Add link to the open note", () => { close(); void this.addToNote(this.link(path, path === this.p.data.currentTrack ? this.p.audio.currentTime : 0)); });
    }).open();
  }
  bookmark(path = this.p.data.currentTrack) {
    if (!this.p.findTrack(path)) { new Notice("Aura: play a track first."); return; }
    const at = Math.floor(path === this.p.data.currentTrack ? this.p.audio.currentTime : 0);
    new AuraModal(this.app, `Bookmark at ${clock(at)}`, (el, close) => {
      const label = field(el, "Label");
      button(el, "Save bookmark", () => { this.x.bookmarks.push({ path, at, label: label.value.trim() }); close(); this.save(); }, "aura-action mod-cta");
    }).open();
  }
  bookmarks() {
    new AuraModal(this.app, "Bookmarks and annotations", (el, close) => {
      if (!this.x.bookmarks.length && !this.x.albums.length) el.createDiv({ cls: "aura-empty", text: "No bookmarks yet." });
      this.x.bookmarks.forEach(b => {
        const row = el.createDiv({ cls: "aura-track-row" });
        row.createDiv({ cls: "aura-track-info", text: `${clock(b.at)} · ${this.p.findTrack(b.path)?.title || b.path}${b.label ? ` · ${b.label}` : ""}` });
        button(row, "Play", () => { close(); void this.p.playTrack(b.path, "").then(() => { if (this.p.data.currentTrack === b.path) this.p.audio.currentTime = b.at; }); }, "aura-chip");
        button(row, "To note", () => { close(); void this.addToNote(`- ${this.link(b.path, b.at)} ${b.label}`.trimEnd()); }, "aura-chip");
        button(row, "Delete", () => { this.x.bookmarks = this.x.bookmarks.filter(other => other !== b); row.remove(); this.p.saveSoon(); }, "aura-chip");
      });
      this.x.albums.forEach(name => button(el, `Play album: ${name}`, () => { close(); void this.p.playPlaylist(`\u0000album:${name}`); }));
      button(el, "Export annotations", () => {
        const { ratings, tags, bookmarks, albums, lyrics, overrides } = this.x;
        void this.writeFile("aura-annotations", { ratings, tags, bookmarks, albums, lyrics, overrides, favorites: this.p.data.favorites });
      });
      button(el, "Import annotations (adds to yours)", () => this.pickJson(raw => {
        const add = cleanExtra(raw), y = this.x;
        Object.assign(y.ratings, add.ratings); Object.assign(y.tags, add.tags); Object.assign(y.lyrics, add.lyrics); Object.assign(y.overrides, add.overrides);
        const key = (b: { path: string; at: number }) => `${b.at}:${b.path}`, have = new Set(y.bookmarks.map(key));
        y.bookmarks.push(...add.bookmarks.filter(b => !have.has(key(b))));
        y.albums = [...new Set([...y.albums, ...add.albums])];
        const favorites = (raw as { favorites?: unknown }).favorites;
        if (Array.isArray(favorites)) this.p.data.favorites = [...new Set([...this.p.data.favorites, ...favorites.filter((v): v is string => typeof v === "string")])];
        Object.entries(y.overrides).forEach(([path, value]) => { const t = this.p.findTrack(path); if (t) Object.assign(t, value); });
        close(); this.save(); new Notice("Aura: annotations imported.");
      }));
    }).open();
  }
  async writeFile(prefix: string, value: unknown) {
    const path = `${prefix}-${Date.now()}.json`;
    try { await this.app.vault.adapter.write(path, JSON.stringify(value, null, 2)); new Notice(`Aura: saved ${path} in your vault.`); }
    catch { new Notice("Aura: export failed."); }
  }
  private pickJson(use: (raw: unknown) => void) {
    pickFiles("application/json", false, ([file]) => {
      void file.text().then(text => use(JSON.parse(text))).catch(() => { new Notice("Aura: that file is not valid JSON."); });
    });
  }

  // ───────── Playlists ─────────
  playlistTools() {
    new AuraModal(this.app, "Playlist tools", (el, close) => {
      const list = choose(el, "Playlist", this.p.data.playlists.map(p => [p.name, p.name]));
      button(el, "Duplicate playlist", () => {
        const source = this.p.data.playlists.find(p => p.name === list.value);
        if (source) { this.addPlaylist(`${source.name} copy`, source.tracks); close(); }
      });
      const name = field(el, "New playlist from the queue");
      button(el, "Save queue as playlist", () => {
        if (!this.p.data.queue.length) { new Notice("Aura: the queue is empty."); return; }
        this.addPlaylist(name.value.trim() || "Queue", this.p.data.queue); close();
      });
    }).open();
  }
  private addPlaylist(wanted: string, tracks: string[]) {
    let name = wanted, n = 2;
    while (this.listNames().some(v => v.toLowerCase() === name.toLowerCase())) name = `${wanted} ${n++}`;
    this.p.data.playlists.push({ name, tracks: [...new Set(tracks)] });
    this.save(); new Notice(`Aura: created ${name}.`);
  }
  select() {
    new AuraModal(this.app, "Select songs", (el, close) => {
      const search = field(el, "Filter (try genre:rock year:1990..1999)", "", "search"), picked = new Set<string>();
      const count = el.createDiv({ cls: "aura-muted", text: "0 selected", attr: { "aria-live": "polite" } }), rows = el.createDiv({ cls: "aura-scroll" });
      const shown = () => this.p.data.tracks.filter(t => matchQuery(this.full(t), search.value)).slice(0, 200);
      const render = () => {
        rows.empty();
        shown().forEach(t => {
          const box = field(rows, `${t.title}${t.artist ? ` · ${t.artist}` : ""}`, "", "checkbox");
          box.checked = picked.has(t.path);
          box.addEventListener("change", () => { if (box.checked) picked.add(t.path); else picked.delete(t.path); count.setText(`${picked.size} selected`); });
        });
      };
      search.addEventListener("input", render); render();
      button(el, "Select all shown", () => { shown().forEach(t => picked.add(t.path)); count.setText(`${picked.size} selected`); render(); });
      const done = (text: string) => { if (!picked.size) { new Notice("Aura: select some songs first."); return false; } close(); this.save(); new Notice(`Aura: ${text}`); return true; };
      button(el, "Add to queue", () => { if (picked.size) this.p.data.queue.push(...picked); done("added to the queue."); });
      button(el, "Add to favorites", () => { if (picked.size) this.p.data.favorites = [...new Set([...this.p.data.favorites, ...picked])]; done("added to favorites."); });
      const list = choose(el, "Playlist", this.p.data.playlists.filter(p => p.name !== "All Music").map(p => [p.name, p.name]));
      button(el, "Add to playlist", () => {
        const target = this.p.data.playlists.find(p => p.name === list.value);
        if (!target) return;
        if (picked.size) target.tracks = [...new Set([...target.tracks, ...picked])];
        done(`added to ${target.name}.`);
      });
    }).open();
  }
  smartLists() {
    new AuraModal(this.app, "Smart playlists", (el, close) => {
      if (!this.x.smart.length) el.createDiv({ cls: "aura-empty", text: "Rules that fill a playlist by themselves." });
      this.x.smart.forEach(s => {
        const row = el.createDiv({ cls: "aura-track-row" });
        row.createDiv({ cls: "aura-track-info", text: `${s.name} · ${this.smartTracks(s).length} tracks` });
        button(row, "Play", () => { close(); void this.p.playPlaylist(s.name); }, "aura-chip");
        button(row, "Edit", () => { close(); this.editSmart(s); }, "aura-chip");
        button(row, "Delete", () => { this.x.smart = this.x.smart.filter(v => v !== s); row.remove(); this.save(); }, "aura-chip");
      });
      button(el, "New smart playlist", () => { close(); this.editSmart(); }, "aura-action mod-cta");
    }).open();
  }
  private editSmart(existing?: SmartList) {
    const draft: SmartList = existing ? JSON.parse(JSON.stringify(existing)) as SmartList : { name: "", match: "all", rules: [{ field: "artist", op: "is", value: "" }] };
    new AuraModal(this.app, existing ? "Edit smart playlist" : "New smart playlist", (el, close) => {
      const name = field(el, "Name", draft.name);
      const match = choose(el, "Match", [["all", "Match all rules (AND)"], ["any", "Match any rule (OR)"]], draft.match);
      const rows = el.createDiv(), count = el.createDiv({ cls: "aura-muted", attr: { "aria-live": "polite" } });
      const preview = () => { draft.match = match.value as "all" | "any"; count.setText(`${this.smartTracks(draft).length} tracks match now`); };
      const hint = (r: Rule) => FIELDS[r.field] === "date" ? (r.op === "between" ? "2026-01-01..2026-06-30" : "days") : r.op === "between" ? "3..5" : r.field === "duration" ? "seconds" : FIELDS[r.field] === "bool" ? "yes or no" : "value";
      const render = () => {
        rows.empty();
        draft.rules.forEach((r, i) => {
          const row = rows.createDiv({ cls: "aura-rule" });
          const what = choose(row, "Field", Object.keys(FIELDS).map(k => [k, k]), r.field);
          const op = choose(row, "Condition", OPS[FIELDS[r.field]].map(k => [k, k]), r.op);
          const value = row.createEl("input", { attr: { type: "text", placeholder: hint(r), "aria-label": "Value" } });
          value.value = r.value;
          what.addEventListener("change", () => { r.field = what.value; r.op = OPS[FIELDS[r.field]][0]; render(); });
          op.addEventListener("change", () => { r.op = op.value; render(); });
          value.addEventListener("input", () => { r.value = value.value; preview(); });
          button(row, "✕", () => { draft.rules.splice(i, 1); render(); }, "aura-chip");
        });
        preview();
      };
      const order = choose(el, "Sort by", [["", "Library order"], ["title", "Title"], ["artist", "Artist"], ["year", "Year"], ["duration", "Duration"], ["plays", "Plays"], ["added", "Date added"]], draft.sort || "");
      const direction = choose(el, "Direction", [["asc", "Ascending"], ["desc", "Descending"]], draft.desc ? "desc" : "asc");
      const most = field(el, "Track limit (blank for all)", draft.limit ? String(draft.limit) : "");
      const shape = () => { draft.sort = order.value || undefined; draft.desc = direction.value === "desc"; draft.limit = Math.max(0, Math.floor(Number(most.value) || 0)) || undefined; preview(); };
      order.addEventListener("change", shape); direction.addEventListener("change", shape); most.addEventListener("input", shape);
      match.addEventListener("change", preview); render();
      button(el, "Add rule", () => { draft.rules.push({ field: "genre", op: "is", value: "" }); render(); });
      button(el, "Save", () => {
        draft.name = name.value.trim();
        if (!draft.name || this.listNames().some(v => v !== existing?.name && v.toLowerCase() === draft.name.toLowerCase())) { new Notice("Aura: choose a name that is not already used."); return; }
        this.x.smart = [...this.x.smart.filter(v => v !== existing), draft];
        close(); this.save();
      }, "aura-action mod-cta");
    }).open();
  }

  // ───────── Insights ─────────
  insights() {
    new AuraModal(this.app, "Aura Insights", (el, close) => {
      const range = choose(el, "Range", [["1", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["365", "Last year"], ["0", "All time"]], "30");
      const out = el.createDiv({ cls: "aura-scroll" });
      const render = () => {
        out.empty();
        const tracks = new Map(this.p.data.tracks.map(t => [t.path, t]));
        const s = stats(this.x, tracks, Number(range.value));
        out.createEl("p", { text: `${hours(s.seconds)} listened · ${s.plays} plays${this.o.streaks ? ` · ${streak(this.x.days)} day streak` : ""}` });
        const most = Math.max(1, ...s.days.map(([, v]) => v));
        s.days.slice(-31).forEach(([day, seconds]) => {
          const row = out.createDiv({ cls: "aura-bar-row" });
          row.createSpan({ text: day.slice(5) });
          row.createDiv({ cls: "aura-bar", attr: { "aria-hidden": "true" } }).style.width = `${(seconds / most) * 55}%`;
          row.createSpan({ text: hours(seconds) });
        });
        for (const [heading, rows] of [["Most played", s.tracks], ["Top artists", s.artists], ["Top albums", s.albums]] as const) {
          if (!rows.length) continue;
          out.createEl("h4", { text: heading });
          const list = out.createEl("ol");
          rows.forEach(([name, n]) => list.createEl("li", { text: `${name} (${n})` }));
        }
        const total = this.x.sessions.reduce((sum, f) => sum + f.minutes, 0);
        out.createEl("p", { cls: "aura-muted", text: `Focus: ${this.x.sessions.length} sessions, ${hours(total * 60)} in total.` });
        this.x.sessions.slice(-5).reverse().forEach(f => out.createDiv({ cls: "aura-muted", text: `${new Date(f.start).toLocaleString()} · ${f.minutes} min` }));
        const recent = this.p.data.tracks.filter(t => t.lastPlayed).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 5);
        if (recent.length) out.createEl("h4", { text: "Last played" });
        recent.forEach(t => out.createDiv({ cls: "aura-muted", text: `${t.title} · ${new Date(t.lastPlayed || 0).toLocaleString()} · ${t.plays || 0} plays` }));
      };
      range.addEventListener("change", render); render();
      button(el, "Export listening data", () => void this.writeFile("aura-listening", { days: this.x.days, plays: this.x.plays, focus: this.x.sessions }));
      button(el, "Reset all statistics…", () => {
        close();
        new AuraModal(this.app, "Reset statistics?", (body, done) => {
          body.createEl("p", { text: "Clears listening time, play counts, recently played and focus history. This cannot be undone." });
          button(body, "Reset", () => {
            this.x.days = {}; this.x.plays = []; this.x.sessions = []; this.p.data.history = [];
            this.p.data.tracks.forEach(t => { t.plays = 0; delete t.lastPlayed; });
            done(); this.save();
          }, "mod-warning");
        }).open();
      });
    }).open();
  }

  // ───────── Focus ─────────
  get focusText() {
    const f = this.focus;
    if (!f) return "";
    const left = f.timer === null ? f.left : Math.max(0, (f.ends - Date.now()) / 1000);
    return `${f.plan[f.index].kind === "work" ? "Focus" : "Break"} ${clock(left)}${f.timer === null ? " (paused)" : ""}`;
  }
  focusSession() {
    new AuraModal(this.app, "Focus session", (el, close) => {
      if (this.focus) {
        el.createEl("p", { text: this.focusText });
        button(el, this.focus.timer === null ? "Resume" : "Pause", () => { this.pauseFocus(); close(); });
        button(el, "Skip to next", () => { this.advance(false); close(); });
        button(el, "Stop session", () => { this.stopFocus(); close(); });
        return;
      }
      const lists: [string, string][] = [["", "Keep current music"], ...this.listNames().map(n => [n, n] as [string, string])];
      el.createDiv({ cls: "aura-muted", text: "Music during focus" });
      const work = choose(el, "Music during focus", lists, this.o.workList);
      el.createDiv({ cls: "aura-muted", text: "Music during breaks" });
      const rest = choose(el, "Music during breaks", lists, this.o.restList);
      button(el, `Pomodoro: ${this.o.cycles} × ${this.o.work}/${this.o.rest} min`, () => {
        this.o.workList = work.value; this.o.restList = rest.value; this.p.saveSoon();
        close(); this.startFocus();
      }, "aura-action mod-cta");
      for (const minutes of [25, 50, 90]) button(el, `Play for ${minutes} min, then stop`, () => {
        close();
        if (work.value) void this.p.playPlaylist(work.value).then(ok => { if (ok) this.p.setSleep(minutes); }); else this.p.setSleep(minutes);
      });
    }).open();
  }
  private startFocus() {
    this.focus = { plan: focusPlan(this.o), index: 0, left: 0, ends: 0, timer: null, note: this.app.workspace.getActiveFile()?.path || "" };
    this.startPhase();
  }
  private startPhase() {
    const f = this.focus;
    if (!f) return;
    const phase = f.plan[f.index], list = phase.kind === "work" ? this.o.workList : this.o.restList;
    f.left = phase.minutes * 60;
    this.pauseFocus(true);
    if (list) void this.p.playPlaylist(list);
  }
  private pauseFocus(start = false) {
    const f = this.focus;
    if (!f) return;
    if (f.timer !== null) { window.clearInterval(f.timer); f.timer = null; if (!start) f.left = Math.max(0, (f.ends - Date.now()) / 1000); if (!start) { this.p.refreshStatus(); return; } }
    f.ends = Date.now() + f.left * 1000;
    f.timer = window.setInterval(() => { if (Date.now() >= f.ends) this.advance(true); else this.p.refreshStatus(); }, 1000);
    this.p.refreshStatus();
  }
  private advance(finished: boolean) {
    const f = this.focus;
    if (!f) return;
    const phase = f.plan[f.index];
    if (finished && phase.kind === "work") {
      this.x.sessions.push({ start: Date.now() - phase.minutes * 60000, minutes: phase.minutes, note: f.note || undefined });
      this.p.saveSoon();
      if (this.o.logFocus) void this.logFocus(phase.minutes, f.note);
    }
    if (finished && this.o.pauseAtEnd && !(phase.kind === "work" ? this.o.restList : this.o.workList)) this.p.audio.pause();
    if (++f.index >= f.plan.length) { this.stopFocus(false); new Notice("Aura: focus session complete."); return; }
    new Notice(`Aura: ${f.plan[f.index].kind === "work" ? "back to focus" : "break time"}.`);
    this.startPhase();
  }
  stopFocus(refresh = true) {
    if (this.focus?.timer !== null && this.focus) window.clearInterval(this.focus.timer);
    this.focus = null;
    if (refresh) this.p.refreshStatus();
  }
  private async logFocus(minutes: number, notePath: string) {
    const now = new Date(), two = (n: number) => String(n).padStart(2, "0");
    const note = notePath.endsWith(".md") ? `while on [[${notePath.replace(/\.md$/, "")}]]` : "";
    await this.p.appendDaily(fill(this.o.focusTemplate, { time: `${two(now.getHours())}:${two(now.getMinutes())}`, minutes: String(minutes), note }).trimEnd());
  }

  // ───────── Diagnostics ─────────
  diagnostics() {
    const tracks = this.p.data.tracks;
    const missing = tracks.filter(t => !t.path.startsWith("ext:") && !(this.app.vault.getAbstractFileByPath(t.path) instanceof TFile)).length;
    const seen = new Map<string, number>();
    tracks.forEach(t => { const key = `${t.title}|${t.artist || ""}|${Math.round(t.duration || 0)}`.toLowerCase(); seen.set(key, (seen.get(key) || 0) + 1); });
    const lines = [
      `Aura ${this.p.manifest.version}`, `Platform: ${Platform.isDesktopApp ? "desktop" : Platform.isIosApp ? "iOS" : "mobile"}`,
      `Tracks: ${tracks.length}`, `Missing files: ${missing}`, `Unreadable this session: ${this.failed.size}`,
      `Possible duplicates: ${[...seen.values()].reduce((sum, n) => sum + n - 1, 0)}`,
      `Unsupported audio files: ${this.app.vault.getFiles().filter(f => /^(wma|aiff?|alac|mid|midi|ape)$/i.test(f.extension)).length}`,
      `Audio effects: ${this.engine.supported ? "available" : "not available here"}`
    ];
    new AuraModal(this.app, "Diagnostics", (el, close) => {
      lines.forEach(line => el.createDiv({ text: line }));
      button(el, "Copy report (no file paths)", () => void navigator.clipboard.writeText(lines.join("\n")));
      button(el, "Rescan and reread all tags", () => { close(); tracks.forEach(t => { t.tagged = 0; }); void this.p.scanVault(); });
      button(el, "Clear artwork cache", () => { this.p.clearArt(); close(); });
      button(el, "Clear saved lyrics text", () => { Object.values(this.x.lyrics).forEach(l => delete l.text); close(); this.save(); });
      button(el, "Clear search history", () => { this.x.searches = []; close(); this.save(); });
    }).open();
  }

  // ───────── Sidebar additions ─────────
  decorate(c: HTMLElement) {
    const tools = c.createDiv({ cls: "aura-section-actions aura-tools" });
    const add = (label: string, icon: string, run: () => void) => {
      const b = tools.createEl("button", { cls: "aura-action", attr: { "aria-label": label } });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text: label });
      b.addEventListener("click", run);
    };
    add("Now Playing", "maximize-2", () => void this.p.openNowPlaying());
    add("Focus", "timer", () => this.focusSession());
    add("Smart playlists", "wand-2", () => this.smartLists());
    add("Playlist tools", "list-music", () => this.playlistTools());
    add("Select songs", "check-square", () => this.select());
    add("Bookmarks", "bookmark", () => this.bookmarks());
    add("Insights", "bar-chart-3", () => this.insights());
    add("Diagnostics", "activity", () => this.diagnostics());
  }

  // ───────── Settings ─────────
  private changed() { this.p.saveSoon(); this.engine.apply(); void this.p.applyAudio(); this.p.refreshViews(); }
  settingRows() {
    type Row = { name: string; desc?: string; render: (setting: Setting) => void };
    const o = () => this.o, rows: Row[] = [];
    const heading = (name: string, keys: (keyof Options)[] = []) => rows.push({ name, render: s => {
      s.setHeading();
      if (keys.length) s.addButton(b => b.setButtonText("Reset section").onClick(() => {
        const target = o() as unknown as Record<string, unknown>;
        keys.forEach(k => { target[k] = JSON.parse(JSON.stringify(DEFAULT_OPTIONS[k])); });
        this.changed(); new Notice(`Aura: ${name} reset. Reopen settings to see the values.`);
      }));
    } });
    const set = <K extends keyof Options>(key: K, value: Options[K]) => { o()[key] = value; this.changed(); };
    type Of<T> = { [K in keyof Options]: Options[K] extends T ? K : never }[keyof Options];
    const toggle = (key: Of<boolean>, name: string, desc?: string) => rows.push({ name, desc, render: s => { s.addToggle(t => t.setValue(o()[key]).onChange(v => set(key, v))); } });
    const words = (key: Of<string>, name: string, desc?: string, area = false) => rows.push({ name, desc, render: s => {
      if (area) s.addTextArea(t => t.setValue(o()[key]).onChange(v => set(key, v as never)));
      else s.addText(t => t.setValue(o()[key]).onChange(v => set(key, v as never)));
    } });
    const slider = (key: Of<number>, name: string, min: number, max: number, desc?: string) => rows.push({ name, desc, render: s => { s.addSlider(v => v.setLimits(min, max, 1).setValue(o()[key]).onChange(n => set(key, n))); } });
    const pick = (key: Of<string>, name: string, options: Record<string, string>, desc?: string) => rows.push({ name, desc, render: s => { s.addDropdown(d => d.addOptions(options).setValue(o()[key]).onChange(v => set(key, v as never))); } });

    heading("Transitions", ["crossfade"]);
    slider("crossfade", "Crossfade (seconds)", 0, 12, "0 is off. Not available on iOS.");
    toggle("gapless", "Gapless transitions", "Joins songs with a very short overlap when crossfade is 0. Not available on iOS.");
    toggle("keepAwake", "Keep screen awake while playing");
    toggle("folderSync", "Folder playlists", "Makes a playlist for each music folder when you scan.");
    slider("folderDepth", "Folder playlist depth", 1, 3);

    heading("Audio effects", ["effects", "bypass", "bands", "limiter", "normalize"]);
    toggle("effects", "Enable equalizer and effects", "Loads each song into memory. On phones, playback may pause in the background while this is on.");
    toggle("bypass", "Bypass", "Hear the original sound without losing your settings.");
    rows.push({ name: "Preset", render: s => {
      s.addDropdown(d => {
        const all = { ...PRESETS, ...o().presets };
        d.addOption("", "Choose…"); Object.keys(all).forEach(k => d.addOption(k, k));
        d.onChange(v => { if (all[v]) set("bands", [...all[v]]); });
      });
      s.addButton(b => b.setButtonText("Save current as preset").onClick(() => new AuraModal(this.app, "Save preset", (el, close) => {
        const name = field(el, "Preset name");
        button(el, "Save", () => { const n = name.value.trim(); if (!n || PRESETS[n]) return; o().presets[n] = [...o().bands]; close(); this.changed(); });
      }).open()));
      s.addButton(b => b.setButtonText("Delete my presets").onClick(() => set("presets", {})));
    } });
    BANDS.forEach((hz, i) => rows.push({ name: `${i === 0 ? "Bass, " : i === BANDS.length - 1 ? "Treble, " : ""}${hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`}`, render: s => {
      s.addSlider(v => v.setLimits(-12, 12, 1).setValue(o().bands[i]).onChange(n => { o().bands[i] = n; this.changed(); }));
    } }));
    toggle("limiter", "Limiter", "Reduces clipping when boosting.");
    toggle("normalize", "ReplayGain loudness", "Uses the gain stored in the file. Songs without it play unchanged. Needs effects on.");
    toggle("albumGain", "Use album gain", "Keeps the loudness differences between songs of one album. Rescan after updating.");
    slider("preamp", "Preamp (dB)", -12, 12);

    heading("Appearance and Now Playing", ["artBackground", "artFit", "visualizer", "reduceMotion", "simple", "linkPlayer", "showSpeed", "showSleep", "ribbon", "landing"]);
    toggle("artBackground", "Blurred artwork background");
    pick("artFit", "Artwork fit", { cover: "Fill", contain: "Fit whole image" });
    pick("turntable", "Turntable style", { black: "Black", wood: "Wood", neon: "Neon" });
    pick("visualizer", "Visualizer", { off: "Off", bars: "Bars", wave: "Waveform", circle: "Circle" });
    toggle("reduceMotion", "Reduce motion", "Aura also follows your system setting.");
    toggle("simple", "Simple mode", "No blur, colors or animation, to save battery.");
    toggle("linkPlayer", "Show the link player");
    toggle("showSpeed", "Show speed control");
    toggle("showSleep", "Show sleep timer");
    toggle("ribbon", "Show ribbon icon", "Takes effect after reloading Aura.");
    rows.push({ name: "Library opens on", render: s => { s.addDropdown(d => d.addOptions({ "": "Library", "\u0000recent": "Recently played", "\u0000added": "Recently added", "\u0000Favorites": "Favorites", "\u0000by:artist": "Artists", "\u0000by:album": "Albums", "\u0000by:genre": "Genres" }).setValue(o().landing).onChange(v => set("landing", v))); } });

    heading("Library sources", ["extraFolders"]);
    words("extraFolders", "Extra audio folders", "One vault folder per line, scanned along with the audio folder.", true);

    heading("Lyrics, privacy and network", ["onlineLyrics", "privateSession", "streaks"]);
    toggle("onlineLyrics", "Allow online lyrics search (LRCLIB)", "Off by default. When you press Search, sends the title, artist and album to lrclib.net. Never audio or notes.");
    toggle("privateSession", "Private session", "Listening is not added to Insights.");
    toggle("streaks", "Show listening streak");

    heading("Focus and journal", ["work", "rest", "longRest", "cycles", "pauseAtEnd", "logFocus", "focusTemplate", "logTemplate", "logHeading"]);
    slider("work", "Focus minutes", 5, 90);
    slider("rest", "Break minutes", 1, 30);
    slider("longRest", "Long break minutes", 5, 60);
    slider("cycles", "Rounds", 1, 8);
    toggle("pauseAtEnd", "Pause music when a phase ends");
    toggle("logFocus", "Log focus sessions to the daily note");
    words("focusTemplate", "Focus log line", "Use {{time}}, {{minutes}}, {{note}}.");
    words("logTemplate", "Listening log line", `Use {{time}}, {{link}}, {{title}}, {{artist}}, {{album}}, {{artistLink}}, {{albumLink}}. Example: ${fill(o().logTemplate, { time: "14:05", link: "[[song.mp3|Song]]", title: "Song", artist: "Artist", album: "Album", artistLink: "[[Artist]]", albumLink: "[[Album]]" })}`);
    words("logHeading", "Log under heading", "Blank adds lines at the end of the note.");

    heading("Storage and diagnostics");
    rows.push({ name: "Settings backup", desc: "Export or import the options on this page that 1.9.0 added.", render: s => {
      s.addButton(b => b.setButtonText("Export").onClick(() => void this.writeFile("aura-settings", { options: o() })));
      s.addButton(b => b.setButtonText("Import").onClick(() => this.pickJson(raw => {
        if (!raw || typeof raw !== "object" || !("options" in raw)) { new Notice("Aura: not an Aura settings file."); return; }
        this.x.options = cleanExtra({ options: (raw).options }).options;
        this.changed(); new Notice("Aura: settings imported.");
      })));
    } });
    rows.push({ name: "Diagnostics", render: s => { s.addButton(b => b.setButtonText("Open").onClick(() => this.diagnostics())); } });
    rows.push({ name: "Keyboard shortcuts", desc: "Assign them under Obsidian's Hotkeys settings; search for Aura. Aura sets none, so it cannot clash with other plugins.", render: () => {} });
    return rows;
  }
}
