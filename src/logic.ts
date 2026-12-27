// Pure logic with no Obsidian or DOM dependencies, so it can be tested on its own.

export interface LrcLine { time: number; text: string; words?: { time: number; text: string }[]; }
export interface Meta { title: string; artist?: string; album?: string; albumArtist?: string; genre?: string; year?: number; trackNo?: number; discNo?: number; gain?: number; size?: number; }
export interface Rule { field: string; op: string; value: string; }
export interface SmartList { name: string; match: "all" | "any"; rules: Rule[]; sort?: string; desc?: boolean; limit?: number; }
export interface Bookmark { path: string; at: number; label: string; }
export interface Override { title?: string; artist?: string; album?: string; genre?: string; year?: number; }
export interface LyricsRef { file?: string; text?: string; offset?: number; }
export interface Play { p: string; t: number; }
export interface FocusLog { start: number; minutes: number; note?: string; }
export interface Options {
  crossfade: number; effects: boolean; bypass: boolean; bands: number[]; limiter: boolean; normalize: boolean;
  presets: Record<string, number[]>; gapless: boolean; preamp: number; albumGain: boolean; turntable: string; keepAwake: boolean; folderSync: boolean; folderDepth: number; ribbon: boolean; artBackground: boolean; artFit: "cover" | "contain";
  visualizer: "off" | "bars" | "wave" | "circle"; reduceMotion: boolean; simple: boolean; linkPlayer: boolean; showSpeed: boolean; showSleep: boolean;
  onlineLyrics: boolean; streaks: boolean; privateSession: boolean; landing: string; extraFolders: string; logTemplate: string; logHeading: string;
  work: number; rest: number; longRest: number; cycles: number; workList: string; restList: string; pauseAtEnd: boolean; logFocus: boolean; focusTemplate: string;
}
export interface Extra {
  options: Options; overrides: Record<string, Override>; ratings: Record<string, number>; tags: Record<string, string[]>;
  bookmarks: Bookmark[]; albums: string[]; lyrics: Record<string, LyricsRef>; smart: SmartList[];
  plays: Play[]; days: Record<string, number>; excluded: string[]; searches: string[]; sessions: FocusLog[]; folders: Record<string, string>;
}

export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
/** Settings saved before 1.10 had 5 bands; each one now covers two. */
const widen = (v: number[]) => v.flatMap(x => [x, x]);
export const PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass boost": [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
  "Treble boost": [0, 0, 0, 0, 0, 0, 2, 4, 5, 6],
  Vocal: [-3, -2, -1, 0, 3, 4, 4, 2, 0, -1],
  Classical: [3, 3, 2, 1, -1, -1, 0, 2, 3, 3],
  Acoustic: [3, 3, 2, 1, 1, 1, 2, 3, 2, 1],
  Rock: [5, 4, 2, 0, -1, -1, 1, 3, 4, 4],
  Pop: [-1, 0, 2, 3, 4, 3, 1, 0, -1, -1],
  Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
  Electronic: [6, 5, 2, 0, -2, 1, 1, 2, 4, 5]
};
export const DEFAULT_OPTIONS: Options = {
  crossfade: 0, effects: false, bypass: false, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], limiter: true, normalize: false, presets: {},
  gapless: false, preamp: 0, albumGain: false, turntable: "black", keepAwake: false, folderSync: false, folderDepth: 1, ribbon: true, artBackground: true, artFit: "cover", visualizer: "off", reduceMotion: false, simple: false, linkPlayer: true, showSpeed: true, showSleep: true,
  onlineLyrics: false, streaks: false, privateSession: false, landing: "", extraFolders: "",
  logTemplate: "- {{time}} Listened to {{link}}", logHeading: "",
  work: 25, rest: 5, longRest: 15, cycles: 4, workList: "", restList: "", pauseAtEnd: false, logFocus: false, focusTemplate: "- {{time}} Focused for {{minutes}} min {{note}}"
};

const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const list = <T>(v: unknown, ok: (x: T) => boolean): T[] => Array.isArray(v) ? (v as T[]).filter(x => x !== null && x !== undefined && ok(x)) : [];
const text = (v: unknown): v is string => typeof v === "string";
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const entries = <T>(v: unknown, ok: (x: unknown) => boolean): Record<string, T> => Object.fromEntries(Object.entries(object(v)).filter(([, x]) => ok(x))) as Record<string, T>;

/** Validates saved or imported data. Anything malformed falls back to its default. */
export function cleanExtra(raw: unknown): Extra {
  const r = object(raw), saved = object(r.options);
  const options = { ...DEFAULT_OPTIONS } as unknown as Record<string, unknown>;
  for (const [key, def] of Object.entries(DEFAULT_OPTIONS)) {
    const v = saved[key];
    if (typeof v === typeof def && Array.isArray(v) === Array.isArray(def) && (typeof v !== "number" || Number.isFinite(v))) options[key] = v;
  }
  const o = options as unknown as Options;
  const sized = (n: number) => (v: unknown) => Array.isArray(v) && v.length === n && v.every(finite);
  const five = sized(5), ten = sized(10), clamp = (x: number) => Math.max(-12, Math.min(12, x));
  o.bands = (five(o.bands) ? widen(o.bands) : ten(o.bands) ? o.bands : DEFAULT_OPTIONS.bands).map(clamp);
  o.presets = Object.fromEntries(Object.entries(entries<number[]>(o.presets, v => five(v) || ten(v))).map(([k, v]) => [k, five(v) ? widen(v) : v]));
  o.preamp = Math.max(-12, Math.min(12, o.preamp));
  o.folderDepth = Math.max(1, Math.min(3, Math.round(o.folderDepth)));
  o.crossfade = Math.max(0, Math.min(12, o.crossfade));
  for (const k of ["work", "rest", "longRest", "cycles"] as const) o[k] = Math.max(1, Math.min(240, Math.round(o[k])));
  return {
    options: o,
    // only known fields survive, so an imported file can never replace a track's path
    overrides: Object.fromEntries(Object.entries(object(r.overrides)).map(([k, v]) => {
      const o = object(v), kept: Override = {};
      for (const f of ["title", "artist", "album", "genre"] as const) if (text(o[f])) kept[f] = o[f] as string;
      if (finite(o.year)) kept.year = o.year;
      return [k, kept];
    })),
    ratings: entries(r.ratings, x => finite(x) && x >= 1 && x <= 5),
    tags: entries(r.tags, x => Array.isArray(x) && x.every(text)),
    bookmarks: list<Bookmark>(r.bookmarks, b => text(b.path) && finite(b.at) && text(b.label)),
    albums: list<string>(r.albums, text),
    lyrics: Object.fromEntries(Object.entries(object(r.lyrics)).map(([k, v]) => {
      const o = object(v);
      return [k, { file: text(o.file) ? o.file : undefined, text: text(o.text) ? o.text : undefined, offset: finite(o.offset) ? o.offset : undefined }];
    })),
    smart: list<SmartList>(r.smart, s => text(s.name) && Array.isArray(s.rules)).map(s => ({ name: s.name, match: s.match === "any" ? "any" : "all", ...(text(s.sort) ? { sort: s.sort, desc: s.desc === true } : {}), ...(finite(s.limit) && s.limit > 0 ? { limit: Math.floor(s.limit) } : {}), rules: list<Rule>(s.rules, x => text(x.field) && text(x.op) && text(x.value)) })),
    plays: list<Play>(r.plays, p => text(p.p) && finite(p.t)).slice(-5000),
    days: entries(r.days, finite),
    excluded: list<string>(r.excluded, text),
    searches: list<string>(r.searches, text).slice(0, 10),
    sessions: list<FocusLog>(r.sessions, s => finite(s.start) && finite(s.minutes)).slice(-1000),
    folders: entries(r.folders, text)
  };
}

/** Moves or (when `to` returns "") removes every path-keyed annotation. */
export function mapPaths(x: Extra, to: (path: string) => string) {
  const record = <T>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [to(k), v] as const).filter(([k]) => k)) as Record<string, T>;
  x.overrides = record(x.overrides); x.ratings = record(x.ratings); x.tags = record(x.tags);
  x.lyrics = record(x.lyrics);
  Object.values(x.lyrics).forEach(l => { if (l.file) l.file = to(l.file) || undefined; });
  x.bookmarks = x.bookmarks.map(b => ({ ...b, path: to(b.path) })).filter(b => b.path);
  x.plays = x.plays.map(p => ({ ...p, p: to(p.p) })).filter(p => p.p);
  x.excluded = x.excluded.map(to).filter(Boolean);
}

export function parseLrc(source: string): { lines: LrcLine[]; synced: boolean } {
  const timed: LrcLine[] = [], plain: LrcLine[] = [];
  let offset = 0;
  for (const raw of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const meta = raw.match(/^\s*\[([a-z]+):(.*)\]\s*$/i);
    if (meta) { if (meta[1].toLowerCase() === "offset") offset = (Number(meta[2]) || 0) / 1000; continue; }
    const stamps: number[] = [];
    let rest = raw.trim(), m: RegExpMatchArray | null;
    while ((m = rest.match(/^\[(\d{1,3}):([0-5]?\d(?:[.:]\d{1,3})?)\]/))) {
      stamps.push(Number(m[1]) * 60 + Number(m[2].replace(":", ".")));
      rest = rest.slice(m[0].length).trimStart();
    }
    const words = rest.replace(/<\d+:\d+(\.\d+)?>/g, "").trim();
    // word timing: <mm:ss.xx> before each word
    const parts: { time: number; text: string }[] = [];
    for (const w of rest.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)) if (w[3].trim()) parts.push({ time: Number(w[1]) * 60 + Number(w[2]), text: w[3] });
    if (stamps.length) stamps.forEach(time => timed.push({ time, text: words, ...(parts.length && stamps.length === 1 ? { words: parts } : {}) }));
    else plain.push({ time: -1, text: words });
  }
  if (!timed.length) return { lines: plain, synced: false };
  // a positive offset tag means the words should appear sooner
  return { lines: timed.map(l => ({ ...l, time: Math.max(0, l.time - offset), ...(l.words ? { words: l.words.map(w => ({ ...w, time: Math.max(0, w.time - offset) })) } : {}) })).sort((a, b) => a.time - b.time), synced: true };
}

/** Index of the line being sung, or -1 before the first one. `offset` > 0 shows lines later. */
export function activeLine(lines: LrcLine[], time: number, offset = 0): number {
  let low = 0, high = lines.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time + offset <= time) { found = mid; low = mid + 1; } else high = mid - 1;
  }
  return found;
}

export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** ReplayGain track gain in dB, when the file carries one. */
export function readGain(bytes: Uint8Array, kind: "track" | "album" = "track"): number | undefined {
  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 524288)).replace(/\0/g, "");
  const m = head.match(new RegExp(`replaygain_${kind}_gain[^-+\\d]{0,40}([-+]?\\d+(?:\\.\\d+)?)\\s*dB`, "i"));
  return m ? Math.max(-30, Math.min(30, Number(m[1]))) : undefined;
}

const ID3_GENRES = ["Blues", "Classic Rock", "Country", "Dance", "Disco", "Funk", "Grunge", "Hip-Hop", "Jazz", "Metal", "New Age", "Oldies", "Other", "Pop", "R&B", "Rap", "Reggae", "Rock", "Techno", "Industrial"];
/** Album artist, genre, year, track and disc numbers from ID3v2, Vorbis comments or MP4 atoms. */
export function readMore(b: Uint8Array): Partial<Meta> {
  const found: Record<string, string> = {};
  const latin = new TextDecoder("windows-1252");
  const ascii = (at: number, n: number) => latin.decode(b.subarray(at, at + n));
  const size = (at: number, bits: number) => { let v = 0; for (let k = 0; k < 4; k++) v = v * (1 << bits) + b[at + k]; return v; };
  if (ascii(0, 3) === "ID3" && b[3] > 2) {
    const keys: Record<string, string> = { TPE2: "albumArtist", TCON: "genre", TYER: "year", TDRC: "year", TRCK: "trackNo", TPOS: "discNo" };
    const total = Math.min(b.length, size(6, 7) + 10);
    const skip = b[5] & 64 ? (b[3] === 4 ? size(10, 7) : size(10, 8) + 4) : 0;
    for (let pos = 10 + skip; pos + 10 <= total && b[pos];) {
      const id = ascii(pos, 4), length = size(pos + 4, b[3] === 4 ? 7 : 8), from = pos + 10;
      if (keys[id] && length > 1) {
        const enc = b[from] === 1 && b[from + 1] === 254 ? "utf-16be" : ["windows-1252", "utf-16", "utf-16be", "utf-8"][b[from]] || "utf-8";
        found[keys[id]] = new TextDecoder(enc).decode(b.subarray(from + 1, from + length)).replace(/\0/g, "").trim();
      }
      pos = from + length;
    }
  } else {
    const head = latin.decode(b.subarray(0, 2_000_000));
    for (const [key, name] of [["albumArtist", "albumartist"], ["genre", "genre"], ["year", "date"], ["trackNo", "tracknumber"], ["discNo", "discnumber"]]) {
      const m = new RegExp(`${name}=`, "i").exec(head);
      if (!m || m.index < 4) continue;
      const length = size4le(b, m.index - 4) - name.length - 1;
      if (length > 0 && length < 500) found[key] = new TextDecoder().decode(b.subarray(m.index + name.length + 1, m.index + name.length + 1 + length));
    }
    for (const [key, atom] of [["albumArtist", "aART"], ["genre", "\u00a9gen"], ["year", "\u00a9day"], ["trackNo", "trkn"], ["discNo", "disk"]]) {
      const i = head.indexOf(atom);
      if (found[key] || i < 4 || head.slice(i + 8, i + 12) !== "data") continue;
      const end = i + 4 + size(i + 4, 8);
      found[key] = atom === "trkn" || atom === "disk" ? String(b[i + 23] || "") : new TextDecoder().decode(b.subarray(i + 20, end));
    }
  }
  const out: Partial<Meta> = {};
  if (found.albumArtist) out.albumArtist = found.albumArtist;
  if (found.genre) out.genre = found.genre.replace(/^\((\d+)\).*$|^(\d+)$/, (all, a: string, c: string) => ID3_GENRES[Number(a || c)] || all);
  for (const key of ["year", "trackNo", "discNo"] as const) { const n = parseInt(found[key] || "", 10); if (n > 0) out[key] = n; }
  return out;
}
function size4le(b: Uint8Array, at: number) { return b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24); }

export interface SmartTrack extends Meta { path: string; added?: number; lastPlayed?: number; plays?: number; duration?: number; favorite?: boolean; rating?: number; tags?: string[]; }
export const FIELDS: Record<string, "text" | "number" | "date" | "bool"> = {
  title: "text", artist: "text", album: "text", genre: "text", tag: "text", year: "number", plays: "number", rating: "number", duration: "number", added: "date", lastPlayed: "date", favorite: "bool"
};
export const OPS: Record<string, string[]> = {
  text: ["is", "is not", "contains"], number: ["is", "greater than", "less than", "between"], date: ["within days", "older than days", "between"], bool: ["is"]
};
export function matchRule(t: SmartTrack, r: Rule, now = Date.now()): boolean {
  const type = FIELDS[r.field], want = r.value.trim().toLowerCase();
  if (!type || !want) return false;
  if (type === "text") {
    const values = (r.field === "tag" ? t.tags || [] : [String(t[r.field as "title"] || "")]).map(v => v.toLowerCase());
    const hit = values.some(v => r.op === "contains" ? v.includes(want) : v === want);
    return r.op === "is not" ? !hit : hit;
  }
  if (type === "bool") return !!t.favorite === ["true", "yes", "1"].includes(want);
  if ((r.field === "year" || r.field === "duration") && !t[r.field]) return false;
  const value = Number(t[r.field as "plays"] || 0);
  if (type === "date") {
    if (r.op === "between") { // YYYY-MM-DD..YYYY-MM-DD
      const [a, b] = want.split("..").map(x => Date.parse(x.trim()));
      return !!value && value >= a && value < b + 86400000;
    }
    const age = (now - value) / 86400000;
    return r.op === "within days" ? !!value && age <= Number(want) : !value || age > Number(want);
  }
  if (r.op === "between") { const [a, b] = want.split("..").map(Number); return value >= a && value <= b; }
  return r.op === "greater than" ? value > Number(want) : r.op === "less than" ? value < Number(want) : value === Number(want);
}
export function smartMatches(t: SmartTrack, s: SmartList, now = Date.now()): boolean {
  if (!s.rules.length) return false;
  return s.match === "any" ? s.rules.some(r => matchRule(t, r, now)) : s.rules.every(r => matchRule(t, r, now));
}

/** Search words may include filters: genre:jazz year:1990..1999 duration:<180 source:external */
export function matchQuery(t: SmartTrack, query: string): boolean {
  const all = [t.title, t.artist, t.album, t.albumArtist, t.genre, t.path, ...(t.tags || [])].join(" ").toLowerCase();
  return (query.toLowerCase().match(/[a-z]+:"[^"]*"|\S+/g) || []).every(word => {
    const m = word.match(/^(genre|year|duration|source|artist|album|tag):(.+)$/);
    if (!m) return all.includes(word);
    const [, key, raw] = m, v = raw.replace(/"/g, "");
    if (key === "source") return (t.path.startsWith("ext:") ? "external" : "vault") === v;
    if (key === "tag") return (t.tags || []).some(x => x.toLowerCase() === v);
    if (key === "genre" || key === "artist" || key === "album") return String(t[key] || "").toLowerCase().includes(v);
    const n = Number(t[key as "year" | "duration"] || 0);
    if (v.includes("..")) { const [a, b] = v.split("..").map(Number); return n >= a && n <= b; }
    return v[0] === "<" ? n > 0 && n < Number(v.slice(1)) : v[0] === ">" ? n > Number(v.slice(1)) : n === Number(v);
  });
}

export const dayKey = (time: number) => {
  const d = new Date(time), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
const daysBefore = (now: number, n: number) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };
/** Consecutive days with listening, ending today (or yesterday, so a streak is not lost at midnight). */
export function streak(days: Record<string, number>, now = Date.now()): number {
  let i = days[dayKey(now)] ? 0 : 1, n = 0;
  while (days[dayKey(daysBefore(now, i++))]) n++;
  return n;
}
export function stats(x: Pick<Extra, "plays" | "days">, tracks: Map<string, SmartTrack>, range: number, now = Date.now()) {
  const first = range > 0 ? dayKey(daysBefore(now, range - 1)) : "";
  const days = Object.entries(x.days).filter(([d]) => d >= first).sort();
  const plays = x.plays.filter(p => dayKey(p.t) >= first);
  const top = (key: (t: SmartTrack) => string | undefined) => {
    const count = new Map<string, number>();
    plays.forEach(p => { const t = tracks.get(p.p), k = t && key(t); if (k) count.set(k, (count.get(k) || 0) + 1); });
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
  };
  return { seconds: days.reduce((sum, [, s]) => sum + s, 0), plays: plays.length, days, tracks: top(t => t.title), artists: top(t => t.artist), albums: top(t => t.album) };
}

export interface Phase { kind: "work" | "rest"; minutes: number; }
export function focusPlan(o: Pick<Options, "work" | "rest" | "longRest" | "cycles">): Phase[] {
  const plan: Phase[] = [];
  for (let i = 1; i <= o.cycles; i++) plan.push({ kind: "work", minutes: o.work }, { kind: "rest", minutes: i === o.cycles ? o.longRest : o.rest });
  return plan;
}

export const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (all, k: string) => k in values ? values[k] : all);
/** Adds a line at the end of a heading's section (or the note) without altering other text. */
export function appendUnder(note: string, heading: string, line: string): string {
  const title = heading.replace(/^#+\s*/, "").trim();
  const join = (before: string, after = "") => `${before.replace(/\n+$/, "")}${before.trim() ? "\n" : ""}${line}\n${after}`;
  if (!title) return join(note);
  const lines = note.split("\n");
  const at = lines.findIndex(l => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim() === title);
  if (at < 0) return `${note.replace(/\n+$/, "")}${note.trim() ? "\n\n" : ""}## ${title}\n${line}\n`;
  const level = (lines[at].match(/^#+/) as RegExpMatchArray)[0].length;
  let end = at + 1;
  while (end < lines.length && !new RegExp(`^#{1,${level}}\\s`).test(lines[end])) end++;
  const rest = lines.slice(end).join("\n");
  return join(lines.slice(0, end).join("\n"), rest ? "\n" + rest : "");
}

/** Lyrics stored inside the song: ID3 USLT, a Vorbis LYRICS comment, or the MP4 lyrics atom. */
export function readLyrics(b: Uint8Array): string {
  const chars = (at: number, n: number) => String.fromCharCode(...Array.from(b.subarray(at, at + n)));
  const num = (at: number, n: number, bits: number) => { let v = 0; for (let k = 0; k < n; k++) v = v * (1 << bits) + b[at + k]; return v; };
  const decode = (from: number, to: number, enc = "utf-8") => new TextDecoder(enc).decode(b.subarray(from, to)).replace(/\0+$/, "").trim();
  if (chars(0, 3) === "ID3") {
    const v = b[3], old = v === 2, head = old ? 6 : 10, total = Math.min(b.length, num(6, 4, 7) + 10);
    let pos = 10;
    if (!old && b[5] & 64) pos += v === 4 ? num(10, 4, 7) : num(10, 4, 8) + 4;
    while (pos + head <= total && b[pos]) {
      const size = old ? num(pos + 3, 3, 8) : num(pos + 4, 4, v === 4 ? 7 : 8);
      if (chars(pos, old ? 3 : 4) === (old ? "ULT" : "USLT")) {
        const from = pos + head, code = b[from], wide = code === 1 || code === 2;
        let at = from + 4; // encoding byte and language
        while (at < from + size && (wide ? b[at] || b[at + 1] : b[at])) at += wide ? 2 : 1;
        at += wide ? 2 : 1;
        const enc = code === 1 ? (b[at] === 254 ? "utf-16be" : "utf-16le") : code === 2 ? "utf-16be" : code === 3 ? "utf-8" : "windows-1252";
        return decode(at, from + size, enc);
      }
      pos += head + size;
    }
    return "";
  }
  const latin = new TextDecoder("windows-1252").decode(b.subarray(0, 4_000_000));
  if (chars(4, 4) === "ftyp") {
    const i = latin.indexOf("\u00a9lyr");
    return i >= 4 && chars(i + 8, 4) === "data" ? decode(i + 20, i + 4 + num(i + 4, 4, 8)) : "";
  }
  const m = /(unsyncedlyrics|syncedlyrics|lyrics)=/i.exec(latin);
  if (!m || m.index < 4) return "";
  const i = m.index, length = (b[i - 4] | (b[i - 3] << 8) | (b[i - 2] << 16)) - m[0].length;
  return length > 0 ? decode(i + m[0].length, i + m[0].length + length) : "";
}
