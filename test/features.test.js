const M = require('module'), load = M._load, assert = require('assert');
// stand-in DOM: any element method returns another element; every button's click handler is kept
const clicks = [];
const el = () => new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'value' ? '' : k === 'then' ? undefined : /^create/.test(k) ? el : k === 'querySelectorAll' ? () => [] : k === 'querySelector' ? () => null : k === 'addEventListener' ? (type, fn) => { if (type === 'click') clicks.push(fn); } : k === 'classList' ? { toggle() {} } : k === 'dataset' || k === 'style' ? (o[k] = { removeProperty() {}, setProperty() {} }) : () => el() });
class Modal { constructor() { this.modalEl = el(); this.titleEl = el(); this.contentEl = el(); } open() { this.onOpen(); } close() {} }
class Base { constructor() { this.contentEl = el(); } registerDomEvent() {} }
M._load = (n, ...a) => n === 'obsidian' ? { Modal, ItemView: Base, Plugin: class {}, PluginSettingTab: class {}, MarkdownRenderChild: class {}, TFile: class {}, TFolder: class {}, Vault: {}, Notice: class { setMessage() {} hide() {} }, Platform: {}, setIcon() {}, Setting: class {}, requestUrl() {} } : load(n, ...a);
global.window = { setTimeout, clearTimeout, setInterval, clearInterval };
const A = require('../main.js'), P = A.default;

// lyrics
let r = A.parseLrc('[ar:x]\n[00:10.50][00:30]Hello\n[00:20.00]World\nloose');
assert.deepEqual(r.lines.map(l => [l.time, l.text]), [[10.5, 'Hello'], [20, 'World'], [30, 'Hello']]);
assert.equal(A.parseLrc('[offset:500]\n[00:10]a').lines[0].time, 9.5);
assert.equal(A.parseLrc('just\nwords').synced, false);
assert.equal(A.activeLine(r.lines, 5), -1); assert.equal(A.activeLine(r.lines, 25), 1); assert.equal(A.activeLine(r.lines, 25, 6), 0);
assert.equal(A.decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');

// metadata
const bytes = s => new Uint8Array(Buffer.from(s, 'latin1'));
assert.equal(A.readGain(bytes('TXXX\0REPLAYGAIN_TRACK_GAIN\0-6.50 dB')), -6.5);
assert.equal(A.readGain(bytes('nothing')), undefined);
const frame = (id, v) => Buffer.concat([Buffer.from(id), Buffer.from([0, 0, 0, v.length + 1, 0, 0, 0]), Buffer.from(v)]);
const frames = Buffer.concat([frame('TCON', '(17)'), frame('TYER', '1999'), frame('TRCK', '3/12'), frame('TPE2', 'Band')]);
const more = A.readMore(new Uint8Array(Buffer.concat([Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, frames.length]), frames])));
assert.deepEqual(more, { albumArtist: 'Band', genre: 'Rock', year: 1999, trackNo: 3 });
const field = t => { const l = Buffer.alloc(4); l.writeUInt32LE(t.length); return Buffer.concat([l, Buffer.from(t)]); };
assert.equal(A.readMore(new Uint8Array(Buffer.concat([Buffer.from('fLaC'), field('GENRE=Jazz'), field('DATE=2001')]))).year, 2001);

// smart rules and search
const t = { path: 'm/a.mp3', title: 'Blue', artist: 'Kind', genre: 'Jazz', year: 1959, duration: 300, plays: 4, tags: ['calm'] };
const list = (match, ...rules) => ({ name: 's', match, rules: rules.map(([field, op, value]) => ({ field, op, value })) });
assert(A.smartMatches(t, list('all', ['genre', 'is', 'jazz'], ['plays', 'greater than', '3'], ['duration', 'between', '200..400'])));
assert(!A.smartMatches(t, list('all', ['genre', 'is', 'jazz'], ['artist', 'is not', 'kind'])));
assert(A.smartMatches(t, list('any', ['genre', 'is', 'pop'], ['tag', 'is', 'calm'])));
assert(!A.smartMatches(t, list('all')));
assert(A.smartMatches(t, list('all', ['lastPlayed', 'older than days', '30'])));
assert(A.matchQuery(t, 'blue genre:jazz year:1950..1960 duration:>200 source:vault'));
assert(!A.matchQuery(t, 'genre:rock'));

// statistics, focus, notes
const now = new Date(2026, 11, 27, 12).getTime(), day = 86400000;
const days = { [A.dayKey(now)]: 60, [A.dayKey(now - day)]: 60, [A.dayKey(now - 3 * day)]: 60 };
assert.equal(A.streak(days, now), 2);
const s = A.stats({ days, plays: [{ p: 'm/a.mp3', t: now }, { p: 'm/a.mp3', t: now - 40 * day }] }, new Map([[t.path, t]]), 2, now);
assert.equal(s.seconds, 120); assert.deepEqual(s.tracks, [['Blue', 1]]);
assert.deepEqual(A.focusPlan({ work: 25, rest: 5, longRest: 15, cycles: 2 }).map(p => p.minutes), [25, 5, 25, 15]);
assert.equal(A.appendUnder('# A\ntext\n## Log\n- one\n## Next\nkeep', 'Log', '- two'), '# A\ntext\n## Log\n- one\n- two\n\n## Next\nkeep');
assert.equal(A.appendUnder('mine', 'Log', '- x'), 'mine\n\n## Log\n- x\n');

// data safety
const dirty = A.cleanExtra({ options: { crossfade: 99, bands: [1], work: 'x' }, overrides: { a: { path: 'evil', title: 'ok' } }, ratings: { a: 9, b: 3 }, plays: [null, { p: 'a', t: 1 }] });
assert.equal(dirty.options.crossfade, 12); assert.equal(dirty.options.bands.length, 10); assert.equal(dirty.options.work, 25);
assert.deepEqual(dirty.overrides.a, { title: 'ok' }); assert.deepEqual(dirty.ratings, { b: 3 }); assert.equal(dirty.plays.length, 1);
dirty.bookmarks = [{ path: 'd/x', at: 1, label: '' }]; A.mapPaths(dirty, p => p.replace('d/', 'e/')); assert.equal(dirty.bookmarks[0].path, 'e/x');
A.mapPaths(dirty, p => p === 'e/x' ? '' : p); assert.equal(dirty.bookmarks.length, 0);

(async () => {
  const q = new P(); q.saveSoon = () => {}; q.refreshViews = () => {};
  q.manifest = { version: '1.9.0' };
  q.app = { vault: { getName: () => 'v', getFiles: () => [], getAbstractFileByPath: () => null, adapter: { getResourcePath: x => x } }, workspace: { getActiveFile: () => null, getLeavesOfType: () => [] } };
  q.audio = { currentTime: 0, duration: 200, paused: true, src: '', volume: 1, play: async () => {}, pause() {} };
  q.data.tracks = [{ path: 'a', title: 'A', album: 'Al' }, { path: 'b', title: 'B', genre: 'Jazz' }];
  q.data.x.smart = [list('all', ['genre', 'is', 'jazz'])];
  assert.equal(await q.playPlaylist('s'), true); assert.equal(q.data.currentTrack, 'b');
  assert.equal(q.hasNext(), false); q.data.queue = ['a']; assert.equal(q.hasNext(), true);

  // every dialog builds, and every button in it can be pressed without crashing
  const errors = [];
  global.createEl = el; global.activeDocument = { body: el() }; const nav = { clipboard: { writeText: async () => {} } };
  Object.defineProperty(global, 'navigator', { value: nav, configurable: true });
  q.playPlaylist = async () => true; q.openNowPlaying = async () => {}; q.scanVault = async () => {}; q.setSleep = () => {};
  q.app.vault.adapter.write = async () => {};
  const open = ['insights', 'smartLists', 'playlistTools', 'select', 'bookmarks', 'bookmark', 'details', 'editLyrics', 'focusSession', 'diagnostics'];
  for (const name of open) {
    clicks.length = 0;
    try { q.data.currentTrack = 'a'; q.aura[name](); for (const run of [...clicks]) run(); }
    catch (e) { errors.push(`${name}: ${e.message}`); }
  }
  q.aura.decorate(el()); q.aura.settingRows(); q.aura.dispose();
  const view = new A.NowPlayingView({}, q);
  Object.assign(view, { p: q });
  q.artFor = async () => ''; q.aura.lyrics = async () => '[00:01]hi';
  view.contentEl.win = { cancelAnimationFrame() {}, requestAnimationFrame: () => 1, matchMedia: () => ({ matches: false }) };
  await view.onOpen(); await new Promise(res => setTimeout(res, 20)); await view.onClose();
  assert.deepEqual(errors, []);

  // crossfade: the old song fades on a second element while the next one starts
  let tail;
  global.Audio = class { constructor() { tail = this; this.paused = true; } async play() { this.paused = false; } pause() { this.paused = true; } removeAttribute() {} load() {} };
  const c = new P(); c.saveSoon = () => {}; c.data.x.options.crossfade = 1; c.data.settings.volume = 0.8;
  c.data.tracks = [{ path: 'a', title: 'A' }, { path: 'b', title: 'B' }]; c.data.currentTrack = 'a';
  c.audio = { paused: false, currentTime: 199.2, duration: 200, src: 'a', volume: 0.8, playbackRate: 1 };
  c.next = async () => { c.aura.engine.cut(); c.data.currentTrack = 'b'; };
  c.aura.engine.tick(); await new Promise(res => setTimeout(res, 300));
  assert.equal(tail.paused, false); assert(c.audio.volume < 0.8);
  await new Promise(res => setTimeout(res, 800));
  assert.equal(tail.paused, true); assert.equal(c.audio.volume, 0.8);
  console.log('1.9.0 tests passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
