/* DrawParty — multiplayer draw & guess. Host's browser is the game server (PeerJS / WebRTC). */
'use strict';

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const LS = {
  get(k, d) { try { const v = localStorage.getItem('dp_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('dp_' + k, JSON.stringify(v)); return true; } catch (e) { toast('Storage full or unavailable'); return false; } },
  del(k) { try { localStorage.removeItem('dp_' + k); } catch (e) {} }
};
const uid = () => Math.random().toString(36).slice(2, 10);
const rnd = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const now = () => Date.now();
let toastT;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms); }

const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const squash = s => norm(s).replace(/ /g, '');
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function isMatch(guess, word) {
  const g = squash(guess), w = squash(word);
  if (!g) return false;
  return g === w || g === w + 's' || g === w + 'es' || g + 's' === w || g + 'es' === w;
}
function isClose(guess, word) {
  const g = squash(guess), w = squash(word);
  if (w.length < 4 || !g) return false;
  return lev(g, w) <= (w.length >= 8 ? 2 : 1);
}

// ---------- constants ----------
const PREFIX = 'drawparty-v1-';
const CODE_ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PARAMS = new URLSearchParams(location.search);
const LOCAL = PARAMS.has('local');            // test mode: tabs on one device via BroadcastChannel
const PEER_OPTS = { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:global.stun.twilio.com:3478' }] } };
const COLORS = ['#000000', '#ffffff', '#8a8a8a', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#8e24aa', '#f06292', '#795548'];
const SIZES = [3, 7, 14, 28];
const TEAMS = [{ name: 'Red', color: '#ef5350' }, { name: 'Blue', color: '#42a5f5' }, { name: 'Green', color: '#66bb6a' }, { name: 'Gold', color: '#ffca28' }];
const TIERS = ['easy', 'medium', 'hard', 'expert'];
const DEFAULT_SETTINGS = {
  mode: 'solo', teamCount: 2, whoGuesses: 'team', target: 100, guessPts: 10, drawPts: 5, speedBonus: true,
  roundTime: 80, choices: 3, difficulty: 'mixed', hints: true, clearBy: 'drawer', maxPlayers: 12,
  decks: ['classic', 'extended']
};
const CHOOSE_MS = 15000, REVEAL_MS = 6000, DRAWER_GRACE_MS = 15000;

// In ?local test mode every tab is its own player, so identity lives in sessionStorage.
const ME = LOCAL ? {
  pid: sessionStorage.getItem('dp_pid') || (() => { const p = uid() + uid(); sessionStorage.setItem('dp_pid', p); return p; })(),
  get name() { return sessionStorage.getItem('dp_name') || ''; }, setName(n) { sessionStorage.setItem('dp_name', n); }
} : {
  pid: LS.get('pid') || (() => { const p = uid() + uid(); LS.set('pid', p); return p; })(),
  get name() { return LS.get('name', ''); }, setName(n) { LS.set('name', n); }
};

// ---------- word decks ----------
const Decks = {
  custom() { return LS.get('customDecks', []); },
  all() { return [...(window.BUILTIN_DECKS || []), ...this.custom()]; },
  count(d) { return TIERS.reduce((a, k) => a + (d[k] || []).length, 0); },
  add(d) { const c = this.custom(); c.push(d); return LS.set('customDecks', c); },
  remove(id) { LS.set('customDecks', this.custom().filter(d => d.id !== id)); },
  parse(name, text, defDiff = 'medium') {
    const deck = { id: 'c_' + uid(), name: name || 'My deck', easy: [], medium: [], hard: [], expert: [] };
    const push = (w, d) => {
      w = String(w || '').replace(/\s+/g, ' ').trim();
      if (!w || w.length > 40 || w.startsWith('#')) return;
      d = String(d || defDiff).toLowerCase().trim();
      if (!TIERS.includes(d)) d = defDiff;
      deck[d].push(w);
    };
    text = String(text).replace(/^\uFEFF/, '');
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    if (json) {
      if (Array.isArray(json)) json.forEach(x => typeof x === 'string' ? push(x) : push(x.word || x.w, x.difficulty || x.d));
      else {
        if (json.name && !name) deck.name = String(json.name).slice(0, 30);
        if (Array.isArray(json.words)) json.words.forEach(x => typeof x === 'string' ? push(x) : push(x.word || x.w, x.difficulty || x.d));
        TIERS.forEach(t => Array.isArray(json[t]) && json[t].forEach(x => push(x, t)));
      }
    } else {
      text.split(/\r?\n/).forEach(line => {
        const m = line.split(/[,;\t]/);
        if (m.length > 1 && TIERS.includes(m[m.length - 1].trim().toLowerCase())) push(m.slice(0, -1).join(' '), m[m.length - 1]);
        else push(line);
      });
    }
    TIERS.forEach(t => deck[t] = [...new Set(deck[t])]);
    return deck;
  }
};

// ---------- networking ----------
class PeerNet {
  constructor() { this.h = {}; this.conns = new Map(); this.peer = null; }
  on(ev, fn) { this.h[ev] = fn; }
  emit(ev, ...a) { this.h[ev] && this.h[ev](...a); }
  _wire(c, id) {
    c.on('data', d => this.emit('data', id || c.peer, d));
    c.on('close', () => { if (this.conns.get(id || c.peer) === c) { this.conns.delete(id || c.peer); this.emit('close', id || c.peer); } });
    c.on('error', () => {});
  }
  host(code) {
    return new Promise((res, rej) => {
      if (typeof Peer === 'undefined') return rej(new Error('PeerJS failed to load'));
      const p = new Peer(PREFIX + code, PEER_OPTS);
      let opened = false;
      p.on('open', () => { opened = true; this.peer = p; res(); });
      p.on('error', e => { if (!opened) { p.destroy(); rej(e); } });
      p.on('connection', c => {
        c.on('open', () => { const old = this.conns.get(c.peer); if (old && old !== c) try { old.close(); } catch (e) {} this.conns.set(c.peer, c); this.emit('conn', c.peer); });
        this._wire(c);
      });
      p.on('disconnected', () => { setTimeout(() => { try { if (!p.destroyed) p.reconnect(); } catch (e) {} }, 1500); });
    });
  }
  join(code) {
    return new Promise((res, rej) => {
      if (typeof Peer === 'undefined') return rej(new Error('PeerJS failed to load'));
      const p = new Peer(PEER_OPTS);
      const t = setTimeout(() => { p.destroy(); rej(new Error('timeout')); }, 15000);
      p.on('error', e => { clearTimeout(t); p.destroy(); rej(e); });
      p.on('open', () => {
        const c = p.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        c.on('open', () => { clearTimeout(t); this.peer = p; this.conns.set('host', c); this._wire(c, 'host'); res(); });
      });
    });
  }
  send(id, msg) { const c = this.conns.get(id); if (c && c.open) try { c.send(msg); } catch (e) {} }
  drop(id) { const c = this.conns.get(id); if (c) { this.conns.delete(id); try { c.close(); } catch (e) {} } }
  close() { try { this.peer && this.peer.destroy(); } catch (e) {} this.conns.clear(); }
}

class LocalNet { // BroadcastChannel transport for testing in several tabs
  constructor() { this.h = {}; this.conns = new Set(); }
  on(ev, fn) { this.h[ev] = fn; }
  emit(ev, ...a) { this.h[ev] && this.h[ev](...a); }
  host(code) {
    this.id = 'host'; this.ch = new BroadcastChannel(PREFIX + code);
    this.ch.onmessage = e => {
      const m = e.data; if (m.to !== 'host') return;
      if (m.k === 'hi') { this.conns.add(m.from); this.ch.postMessage({ to: m.from, from: 'host', k: 'ok' }); this.emit('conn', m.from); }
      else if (m.k === 'bye') { this.conns.delete(m.from); this.emit('close', m.from); }
      else if (this.conns.has(m.from)) this.emit('data', m.from, m.d);
    };
    return Promise.resolve();
  }
  join(code) {
    return new Promise((res, rej) => {
      this.id = uid(); this.ch = new BroadcastChannel(PREFIX + code);
      const t = setTimeout(() => rej(new Error('timeout')), 4000);
      this.ch.onmessage = e => {
        const m = e.data; if (m.to !== this.id) return;
        if (m.k === 'ok') { clearTimeout(t); this.conns.add('host'); res(); }
        else if (m.k === 'bye') { this.conns.delete('host'); this.emit('close', 'host'); }
        else this.emit('data', 'host', m.d);
      };
      this.ch.postMessage({ to: 'host', from: this.id, k: 'hi' });
    });
  }
  send(id, msg) { if (this.conns.has(id)) this.ch.postMessage({ to: id === 'host' ? 'host' : id, from: this.id, d: msg }); }
  drop(id) { this.conns.delete(id); this.ch.postMessage({ to: id, from: this.id, k: 'bye' }); }
  close() { try { if (this.id !== 'host') this.ch.postMessage({ to: 'host', from: this.id, k: 'bye' }); this.ch.close(); } catch (e) {} this.conns.clear(); }
}
const makeNet = () => LOCAL ? new LocalNet() : new PeerNet();

// ---------- HOST (authoritative game server) ----------
class Host {
  constructor(net, code, saved) {
    this.net = net; this.code = code; this.pid = ME.pid;
    this.cidPid = new Map(); this.pidCid = new Map(); this.seen = new Map();
    this.used = new Set(LS.get('usedWords', []));
    if (saved) Object.assign(this, saved);
    else {
      this.s = {
        phase: 'lobby', settings: { ...DEFAULT_SETTINGS, ...LS.get('settings', {}) },
        players: [], teams: TEAMS.map(t => ({ ...t, score: 0 })), drawerId: null, turn: 0, round: 1,
        mask: [], deadline: 0, lastWord: '', turnGains: {}, winner: null, editScores: false, msg: ''
      };
      this.strokes = []; this.secret = ''; this.choices = []; this.revealed = [];
      this.teamTurn = -1; this.teamPtr = [-1, -1, -1, -1]; this.soloPtr = -1; this.turnStart = 0; this.drawerGoneAt = 0;
    }
    this.s.players.forEach(p => { if (p.id !== this.pid) p.connected = false; });
    this.s.settings.decks = this.s.settings.decks.filter(id => Decks.all().some(d => d.id === id));
    if (!this.s.settings.decks.length) this.s.settings.decks = ['classic'];
    net.on('conn', cid => this.seen.set(cid, now()));
    net.on('data', (cid, m) => this.onData(cid, m));
    net.on('close', cid => this.onClose(cid));
    this.tickT = setInterval(() => this.tick(), 250);
    this.pingT = setInterval(() => this.ping(), 3000);
    this.addPlayer(this.pid, ME.name, true);
  }
  destroy() { clearInterval(this.tickT); clearInterval(this.pingT); this.net.close(); }
  snapshot() {
    const { s, strokes, secret, choices, revealed, teamTurn, teamPtr, soloPtr, turnStart, code } = this;
    return { code, time: now(), data: { s, strokes, secret, choices, revealed, teamTurn, teamPtr, soloPtr, turnStart } };
  }
  save() { clearTimeout(this.saveT); this.saveT = setTimeout(() => LS.set('hostSave', this.snapshot()), 400); }

  // --- players ---
  player(pid) { return this.s.players.find(p => p.id === pid); }
  connected() { return this.s.players.filter(p => p.connected); }
  cleanName(name, pid) {
    let n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';
    const base = n; let i = 2;
    while (this.s.players.some(p => p.id !== pid && p.name.toLowerCase() === n.toLowerCase())) n = base.slice(0, 13) + ' ' + i++;
    return n;
  }
  balancedTeam() {
    const n = this.s.settings.teamCount, c = Array(n).fill(0);
    this.s.players.forEach(p => { if (p.team < n) c[p.team]++; });
    return c.indexOf(Math.min(...c));
  }
  addPlayer(pid, name, isHost) {
    let p = this.player(pid);
    if (p) { p.connected = true; p.name = this.cleanName(name, pid); if (pid === this.s.drawerId) this.drawerGoneAt = 0; }
    else {
      p = { id: pid, name: this.cleanName(name, pid), team: this.balancedTeam(), score: 0, connected: true, guessed: false, host: !!isHost };
      this.s.players.push(p);
      this.feed({ k: 'sys', text: `${p.name} joined` });
    }
    this.push();
    return p;
  }
  onData(cid, m) {
    if (!m || typeof m !== 'object') return;
    this.seen.set(cid, now());
    if (m.t === 'hello') {
      const pid = String(m.pid || '').slice(0, 40); if (!pid || pid === this.pid) return;
      const existing = this.player(pid);
      if (!existing && this.connected().length >= this.s.settings.maxPlayers) { this.net.send(cid, { t: 'reject', why: 'Room is full' }); return; }
      const oldCid = this.pidCid.get(pid); if (oldCid && oldCid !== cid) { this.cidPid.delete(oldCid); }
      this.cidPid.set(cid, pid); this.pidCid.set(pid, cid);
      this.addPlayer(pid, m.name);
      this.sendTo(pid, { t: 'welcome', pid, hostPid: this.pid, code: this.code });
      this.sendTo(pid, { t: 'strokes', strokes: this.strokes });
      if (pid === this.s.drawerId) {
        if (this.s.phase === 'drawing') this.sendTo(pid, { t: 'word', word: this.secret });
        if (this.s.phase === 'choosing') this.sendTo(pid, { t: 'choices', words: this.choices });
      }
      this.push(true);
      return;
    }
    const pid = this.cidPid.get(cid);
    if (pid) this.handle(pid, m);
  }
  onClose(cid) {
    const pid = this.cidPid.get(cid); if (!pid) return;
    this.cidPid.delete(cid); if (this.pidCid.get(pid) === cid) this.pidCid.delete(pid);
    const p = this.player(pid);
    if (p && p.connected) {
      p.connected = false; this.feed({ k: 'sys', text: `${p.name} disconnected` });
      if (pid === this.s.drawerId) this.drawerGoneAt = now();
      if (this.s.phase === 'lobby') this.s.players = this.s.players.filter(x => x.id !== pid);
      this.push();
    }
  }
  ping() {
    const t = now();
    for (const [cid, pid] of this.cidPid) {
      if (t - (this.seen.get(cid) || 0) > 12000) { this.net.drop(cid); this.onClose(cid); }
      else this.sendTo(pid, { t: 'ping' });
    }
  }

  // --- messaging ---
  sendTo(pid, msg) {
    if (pid === this.pid) { queueMicrotask(() => App.onMsg(msg)); return; }
    const cid = this.pidCid.get(pid); if (cid) this.net.send(cid, msg);
  }
  broadcast(msg, except) { this.s.players.forEach(p => { if (p.id !== except && (p.connected || p.id === this.pid)) this.sendTo(p.id, msg); }); }
  feed(f, only) { if (only) this.sendTo(only, { t: 'feed', f }); else this.broadcast({ t: 'feed', f }); }
  pub() {
    const s = this.s;
    return { ...s, remaining: s.deadline ? Math.max(0, s.deadline - now()) : 0, total: s.phase === 'drawing' ? s.settings.roundTime * 1000 : s.phase === 'choosing' ? CHOOSE_MS : REVEAL_MS, code: this.code,
      deckInfo: Decks.all().map(d => ({ id: d.id, name: d.name, n: Decks.count(d) })) };
  }
  push(now_) {
    const go = () => { this.pushQ = false; this.broadcast({ t: 'state', s: this.pub() }); this.save(); };
    if (now_) return go();
    if (!this.pushQ) { this.pushQ = true; queueMicrotask(go); }
  }

  // --- message handling ---
  handle(pid, m) {
    const s = this.s, isHost = pid === this.pid, p = this.player(pid);
    if (!p) return;
    switch (m.t) {
      case 'pong': return;
      case 'team':
        if (s.phase === 'lobby' && s.settings.mode === 'teams') {
          const target = isHost && m.pid ? this.player(m.pid) : p;
          if (target) { target.team = clamp(m.team | 0, 0, s.settings.teamCount - 1); this.push(); }
        } return;
      case 'settings':
        if (!isHost || s.phase !== 'lobby') return;
        this.applySettings(m.settings); return;
      case 'shuffle':
        if (!isHost || s.phase !== 'lobby') return;
        shuffle([...s.players]).forEach((x, i) => x.team = i % s.settings.teamCount); this.push(); return;
      case 'start': if (isHost) this.startGame(); return;
      case 'pick':
        if (s.phase === 'choosing' && pid === s.drawerId && this.choices[m.i | 0]) this.beginDrawing(this.choices[m.i | 0].w); return;
      case 's': case 'p': case 'undo':
        if (s.phase !== 'drawing' || pid !== s.drawerId) return;
        if (m.t === 's') {
          if (!Array.isArray(m.pts) || this.strokes.length > 4000) return;
          const st = { id: String(m.id).slice(0, 30), c: String(m.c).slice(0, 9), w: clamp(+m.w || 3, 1, 60), pts: m.pts.slice(0, 2000).map(Number) };
          this.strokes.push(st); this.broadcast({ t: 's', ...st }, pid);
        } else if (m.t === 'p') {
          const st = this.strokes.find(x => x.id === m.id); if (!st || !Array.isArray(m.pts) || st.pts.length > 20000) return;
          const pts = m.pts.slice(0, 2000).map(Number); st.pts.push(...pts); this.broadcast({ t: 'p', id: st.id, pts }, pid);
        } else {
          this.strokes.pop(); this.broadcast({ t: 'strokes', strokes: this.strokes });
        }
        this.save(); return;
      case 'clear':
        if (s.phase === 'drawing' && (pid === s.drawerId || s.settings.clearBy === 'everyone' || isHost)) {
          this.strokes = []; this.broadcast({ t: 'strokes', strokes: [] });
          if (pid !== s.drawerId) this.feed({ k: 'sys', text: `${p.name} cleared the canvas` });
        } return;
      case 'guess': this.guess(p, String(m.text || '').slice(0, 60)); return;
      case 'skip':
        if (isHost && (s.phase === 'drawing' || s.phase === 'choosing')) { this.feed({ k: 'sys', text: `Word skipped${s.phase === 'drawing' ? ` (it was “${this.secret}”)` : ''}` }); if (this.secret) this.used.add(this.secret); this.offerWords(); } return;
      case 'endturn': if (isHost && (s.phase === 'drawing' || s.phase === 'choosing')) this.endTurn('Host ended the turn'); return;
      case 'next': if (isHost && s.phase === 'reveal') this.afterReveal(); return;
      case 'editscores': if (isHost) { s.editScores = !s.editScores; this.push(); } return;
      case 'award':
        if (!isHost) return;
        if (m.team != null && s.teams[m.team]) s.teams[m.team].score = Math.max(0, s.teams[m.team].score + (m.d | 0));
        else { const x = this.player(m.pid); if (x) x.score = Math.max(0, x.score + (m.d | 0)); }
        this.push(); return;
      case 'remove':
        if (!isHost || m.pid === this.pid) return;
        { const x = this.player(m.pid); if (!x || x.connected) return; s.players = s.players.filter(y => y.id !== m.pid); this.push(); } return;
      case 'lobby':
        if (!isHost) return;
        this.toLobby(); return;
      case 'chat':
        if (s.phase === 'lobby' || s.phase === 'gameover') this.feed({ k: 'chat', name: p.name, team: s.settings.mode === 'teams' ? p.team : null, text: String(m.text || '').slice(0, 80) });
        return;
      case 'leave':
        if (pid !== this.pid) { const cid = this.pidCid.get(pid); if (cid) { this.net.drop(cid); this.onClose(cid); } }
        return;
    }
  }
  applySettings(n) {
    const s = this.s.settings, num = (v, lo, hi, d) => Number.isFinite(+v) ? clamp(Math.round(+v), lo, hi) : d;
    if (n.mode === 'solo' || n.mode === 'teams') s.mode = n.mode;
    s.teamCount = num(n.teamCount, 2, 4, s.teamCount);
    if (['team', 'everyone'].includes(n.whoGuesses)) s.whoGuesses = n.whoGuesses;
    s.target = num(n.target, 1, 9999, s.target);
    s.guessPts = num(n.guessPts, 0, 999, s.guessPts);
    s.drawPts = num(n.drawPts, 0, 999, s.drawPts);
    s.roundTime = num(n.roundTime, 15, 600, s.roundTime);
    s.choices = num(n.choices, 1, 3, s.choices);
    s.maxPlayers = num(n.maxPlayers, 2, 30, s.maxPlayers);
    if (['easy', 'medium', 'hard', 'mixed'].includes(n.difficulty)) s.difficulty = n.difficulty;
    if (['drawer', 'everyone'].includes(n.clearBy)) s.clearBy = n.clearBy;
    if (typeof n.speedBonus === 'boolean') s.speedBonus = n.speedBonus;
    if (typeof n.hints === 'boolean') s.hints = n.hints;
    if (Array.isArray(n.decks)) { const ids = Decks.all().map(d => d.id); s.decks = n.decks.filter(d => ids.includes(d)); if (!s.decks.length) s.decks = [ids[0]]; }
    this.s.players.forEach(p => { if (p.team >= s.teamCount) p.team = this.balancedTeam(); });
    LS.set('settings', s);
    this.push();
  }

  // --- game flow ---
  startGame() {
    const s = this.s;
    if (this.connected().length < 2) { this.feed({ k: 'sys', text: 'Need at least 2 players to start' }, this.pid); return; }
    if (s.settings.mode === 'teams') {
      const filled = new Set(this.connected().map(p => p.team));
      if (filled.size < 2) { this.feed({ k: 'sys', text: 'Put players on at least 2 different teams' }, this.pid); return; }
    }
    this.s.players = s.players.filter(p => p.connected);
    s.players.forEach(p => { p.score = 0; p.guessed = false; });
    s.teams.forEach(t => t.score = 0);
    s.turn = 0; s.round = 1; s.winner = null; s.editScores = false;
    this.teamTurn = -1; this.teamPtr = [-1, -1, -1, -1]; this.soloPtr = -1;
    this.feed({ k: 'sys', text: 'Game started! First to ' + s.settings.target + ' points wins.' });
    this.nextTurn();
  }
  toLobby() {
    const s = this.s;
    s.phase = 'lobby'; s.drawerId = null; s.deadline = 0; s.winner = null; s.mask = []; s.editScores = false;
    s.players = s.players.filter(p => p.connected); s.players.forEach(p => { p.score = 0; p.guessed = false; });
    s.teams.forEach(t => t.score = 0);
    this.strokes = []; this.secret = ''; this.broadcast({ t: 'strokes', strokes: [] });
    this.push();
  }
  nextDrawer() {
    const s = this.s, ps = s.players;
    if (s.settings.mode === 'solo') {
      for (let k = 1; k <= ps.length; k++) {
        const i = (this.soloPtr + k) % ps.length;
        if (ps[i].connected) { if (i <= this.soloPtr && s.turn > 0) s.round++; this.soloPtr = i; return ps[i]; }
      }
      return null;
    }
    const n = s.settings.teamCount;
    for (let k = 1; k <= n; k++) {
      const t = (this.teamTurn + k) % n;
      const members = ps.filter(p => p.team === t);
      if (!members.some(p => p.connected)) continue;
      if (t <= this.teamTurn && s.turn > 0) s.round++;
      this.teamTurn = t;
      for (let j = 1; j <= members.length; j++) {
        const i = (this.teamPtr[t] + j) % members.length;
        if (members[i].connected) { this.teamPtr[t] = i; return members[i]; }
      }
    }
    return null;
  }
  nextTurn() {
    const s = this.s;
    if (this.connected().length < 2) { this.feed({ k: 'sys', text: 'Not enough players — back to the lobby' }); this.toLobby(); return; }
    const d = this.nextDrawer();
    if (!d) { this.toLobby(); return; }
    s.turn++; s.drawerId = d.id; this.drawerGoneAt = 0;
    s.players.forEach(p => p.guessed = false);
    s.turnGains = {}; s.lastWord = '';
    this.offerWords();
  }
  offerWords() {
    const s = this.s;
    this.strokes = []; this.broadcast({ t: 'strokes', strokes: [] });
    this.secret = ''; s.mask = [];
    this.choices = this.pickWords(s.settings.choices);
    if (this.choices.length === 1) { this.beginDrawing(this.choices[0].w); return; }
    s.phase = 'choosing'; s.deadline = now() + CHOOSE_MS;
    this.sendTo(s.drawerId, { t: 'choices', words: this.choices });
    this.push();
  }
  pools() {
    const sel = this.s.settings.decks, pools = { easy: [], medium: [], hard: [], expert: [] };
    Decks.all().filter(d => sel.includes(d.id)).forEach(d => TIERS.forEach(t => (d[t] || []).forEach(w => pools[t].push(w))));
    return pools;
  }
  pickWords(n) {
    const pools = this.pools(), diff = this.s.settings.difficulty;
    let tiers = diff === 'easy' ? { easy: 1 } : diff === 'medium' ? { medium: 1 } : diff === 'hard' ? { hard: .75, expert: .25 } : { easy: .35, medium: .4, hard: .2, expert: .05 };
    let avail = Object.keys(tiers).filter(t => pools[t].length);
    if (!avail.length) { tiers = { easy: 1, medium: 1, hard: 1, expert: 1 }; avail = TIERS.filter(t => pools[t].length); }
    if (!avail.length) return [{ w: 'cat', d: 'easy' }];
    const out = [], chosen = new Set();
    for (let k = 0; k < n * 40 && out.length < n; k++) {
      let r = Math.random() * avail.reduce((a, t) => a + tiers[t], 0), t = avail[0];
      for (const x of avail) { r -= tiers[x]; if (r <= 0) { t = x; break; } }
      const w = rnd(pools[t]);
      if (chosen.has(w) || (this.used.has(w) && k < n * 30)) continue;
      chosen.add(w); out.push({ w, d: t });
    }
    if (this.used.size > 6000) this.used.clear();
    return out;
  }
  buildMask() {
    const w = this.secret, rev = new Set(this.revealed);
    return [...w].map((c, i) => /[a-z0-9]/i.test(norm(c) || '') ? (rev.has(i) ? c : '_') : c === ' ' ? ' ' : c);
  }
  beginDrawing(word) {
    const s = this.s;
    this.secret = word; this.revealed = []; this.turnStart = now(); this.hintsGiven = 0;
    s.phase = 'drawing'; s.deadline = now() + s.settings.roundTime * 1000; s.mask = this.buildMask();
    const dr = this.player(s.drawerId);
    // Teams mode: if the drawer has no teammate online, let everyone guess this turn.
    s.openGuess = s.settings.mode !== 'teams' || s.settings.whoGuesses === 'everyone' || !s.players.some(p => p.connected && p.id !== s.drawerId && dr && p.team === dr.team);
    this.sendTo(s.drawerId, { t: 'word', word });
    const d = this.player(s.drawerId);
    this.feed({ k: 'sys', text: `${d ? d.name : '?'} is drawing` });
    this.push();
  }
  eligible(p) {
    const s = this.s, d = this.player(s.drawerId);
    if (!d || p.id === d.id || p.guessed) return false;
    return s.openGuess || p.team === d.team;
  }
  guess(p, text) {
    const s = this.s; text = text.trim(); if (!text) return;
    const team = s.settings.mode === 'teams' ? p.team : null;
    if (s.phase !== 'drawing') { this.feed({ k: 'chat', name: p.name, team, text }); return; }
    if (p.id === s.drawerId) { this.feed({ k: 'sys', text: 'No hints in the chat — just draw! 😄' }, p.id); return; }
    const match = isMatch(text, this.secret);
    if (!this.eligible(p)) {
      if (p.guessed) this.feed({ k: 'sys', text: 'You already got it!' }, p.id);
      else if (match) this.feed({ k: 'sys', text: 'It isn’t your team’s turn to guess.' }, p.id);
      else this.feed({ k: 'chat', name: p.name, team, text });
      return;
    }
    if (match) return this.correct(p);
    if (isClose(text, this.secret)) this.feed({ k: 'close', text: `“${text}” is close!` }, p.id);
    this.feed({ k: 'guess', name: p.name, team, text });
  }
  correct(p) {
    const s = this.s, st = s.settings, d = this.player(s.drawerId);
    const frac = clamp((s.deadline - now()) / (st.roundTime * 1000), 0, 1);
    const gp = st.speedBonus ? Math.round(st.guessPts * (0.5 + 0.5 * frac)) : st.guessPts;
    const gain = (id, v) => { s.turnGains[id] = (s.turnGains[id] || 0) + v; };
    p.guessed = true; p.score += gp; gain(p.id, gp);
    let dp = 0;
    if (d && (st.mode === 'solo' || p.team === d.team)) { dp = st.drawPts; d.score += dp; gain(d.id, dp); }
    if (st.mode === 'teams') {
      s.teams[p.team].score += gp; gain('t' + p.team, gp);
      if (d && p.team === d.team && dp) { s.teams[d.team].score += dp; gain('t' + d.team, dp); }
    }
    this.feed({ k: 'ok', name: p.name, text: `${p.name} guessed it! +${gp}` });
    this.sendTo(p.id, { t: 'gotit', word: this.secret });
    const left = s.players.filter(x => x.connected && this.eligible(x));
    if (st.mode === 'teams' || !left.length) this.endTurn(st.mode === 'teams' ? `${TEAMS[p.team].name} team got it!` : 'Everyone guessed it!');
    else {
      // once someone guesses, shorten the clock a little for the rest (keeps game moving)
      s.deadline = Math.min(s.deadline, now() + Math.max(15000, (s.deadline - now()) * 0.75));
      this.push();
    }
  }
  endTurn(why) {
    const s = this.s;
    if (this.secret) { this.used.add(this.secret); LS.set('usedWords', [...this.used].slice(-6000)); }
    s.lastWord = this.secret || '—';
    s.msg = why || '';
    s.phase = 'reveal'; s.deadline = now() + REVEAL_MS; s.mask = [];
    this.secret = '';
    this.push();
  }
  winnerCheck() {
    const s = this.s, T = s.settings.target;
    if (s.settings.mode === 'teams') {
      const live = s.teams.slice(0, s.settings.teamCount).map((t, i) => ({ ...t, i }));
      const best = Math.max(...live.map(t => t.score));
      const top = live.filter(t => t.score === best);
      if (best >= T && top.length === 1) return { team: top[0].i, name: top[0].name + ' team', score: best };
    } else {
      const best = Math.max(...s.players.map(p => p.score));
      const top = s.players.filter(p => p.score === best);
      if (best >= T && top.length === 1) return { pid: top[0].id, name: top[0].name, score: best };
    }
    return null;
  }
  afterReveal() {
    const s = this.s, w = this.winnerCheck();
    if (w) { s.phase = 'gameover'; s.winner = w; s.deadline = 0; this.feed({ k: 'ok', text: `🏆 ${w.name} wins with ${w.score} points!` }); this.push(); return; }
    this.nextTurn();
  }
  tick() {
    const s = this.s, t = now();
    if (s.phase === 'choosing' && t >= s.deadline) { const c = rnd(this.choices); if (c) this.beginDrawing(c.w); }
    else if (s.phase === 'drawing') {
      if (t >= s.deadline) return this.endTurn('Time’s up!');
      if (this.drawerGoneAt && t - this.drawerGoneAt > DRAWER_GRACE_MS) { this.drawerGoneAt = 0; return this.endTurn('The drawer left'); }
      if (s.settings.hints) {
        const total = s.settings.roundTime * 1000, frac = (t - this.turnStart) / total;
        const letters = [...this.secret].map((c, i) => /[a-z0-9]/i.test(norm(c)) ? i : -1).filter(i => i >= 0 && !this.revealed.includes(i));
        const want = this.secret.replace(/[^a-z]/gi, '').length >= 4 ? (frac > .75 ? 2 : frac > .5 ? 1 : 0) : 0;
        if (this.revealed.length < want && letters.length > 1) { this.revealed.push(rnd(letters)); s.mask = this.buildMask(); this.push(); }
      }
    } else if (s.phase === 'choosing' && this.drawerGoneAt && t - this.drawerGoneAt > DRAWER_GRACE_MS) { this.drawerGoneAt = 0; this.endTurn('The drawer left'); }
    else if (s.phase === 'reveal' && t >= s.deadline) this.afterReveal();
  }
}

// ---------- drawing board ----------
const Board = {
  W: 800, H: 600, strokes: [], byId: new Map(), color: '#000000', size: 7, eraser: false, seq: 0,
  init() {
    this.cv = $('#board'); this.ctx = this.cv.getContext('2d');
    new ResizeObserver(() => this.resize()).observe($('#boardWrap'));
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 300));
    const cv = this.cv; let cur = null, pend = [], last = null;
    const pos = e => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * this.W * 10) / 10, Math.round((e.clientY - r.top) / r.height * this.H * 10) / 10]; };
    const flush = () => { if (cur && pend.length) { App.send({ t: 'p', id: cur.id, pts: pend }); pend = []; } };
    setInterval(flush, 40);
    cv.addEventListener('pointerdown', e => {
      if (!App.canDraw() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      const p = pos(e); last = p;
      cur = { id: ME.pid.slice(0, 5) + '-' + (++this.seq), c: this.eraser ? '#ffffff' : this.color, w: this.eraser ? Math.max(this.size, 14) : this.size, pts: [...p] };
      this.add({ ...cur, pts: [...p] });
      App.send({ t: 's', ...cur }); pend = [];
    });
    cv.addEventListener('pointermove', e => {
      if (!cur) return; e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const add = [];
      for (const ev of (evs.length ? evs : [e])) { const p = pos(ev); if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) continue; last = p; add.push(p[0], p[1]); }
      if (add.length) { this.points(cur.id, add); pend.push(...add); }
    });
    const up = () => { flush(); cur = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
  },
  resize() {
    const wrap = $('#boardWrap'); if (!wrap.clientWidth) return;
    let w = wrap.clientWidth, h = wrap.clientHeight;
    if (w / h > 4 / 3) w = h * 4 / 3; else h = w * 3 / 4;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    Object.assign(this.cv.style, { width: w + 'px', height: h + 'px', left: (wrap.clientWidth - w) / 2 + 'px', top: (wrap.clientHeight - h) / 2 + 'px' });
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.k = this.cv.width / this.W; this.redraw();
  },
  redraw() {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff'; c.fillRect(0, 0, this.cv.width, this.cv.height);
    this.strokes.forEach(s => this.draw(s, 0));
  },
  draw(s, from) {
    const c = this.ctx, p = s.pts, n = p.length / 2; if (!n || !this.k) return;
    c.setTransform(this.k, 0, 0, this.k, 0, 0);
    c.strokeStyle = c.fillStyle = s.c; c.lineWidth = s.w; c.lineCap = c.lineJoin = 'round';
    if (n === 1) { c.beginPath(); c.arc(p[0], p[1], s.w / 2, 0, Math.PI * 2); c.fill(); return; }
    const a = Math.max(0, from - 1);
    c.beginPath(); c.moveTo(p[a * 2], p[a * 2 + 1]);
    for (let i = a + 1; i < n; i++) c.lineTo(p[i * 2], p[i * 2 + 1]);
    c.stroke();
  },
  add(s) { s = { ...s, pts: [...s.pts] }; this.strokes.push(s); this.byId.set(s.id, s); this.draw(s, 0); },
  points(id, pts) { const s = this.byId.get(id); if (!s) return; const from = s.pts.length / 2; s.pts.push(...pts); this.draw(s, from); },
  setAll(list) { this.strokes = []; this.byId.clear(); (list || []).forEach(s => { s = { ...s, pts: [...s.pts] }; this.strokes.push(s); this.byId.set(s.id, s); }); this.redraw(); }
};

// ---------- sound ----------
const Sound = {
  on: LS.get('sound', true), ac: null,
  beep(f = 660, d = .12, type = 'sine', vol = .08) {
    if (!this.on) return;
    try {
      this.ac = this.ac || new (window.AudioContext || window.webkitAudioContext)();
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type; o.frequency.value = f; g.gain.value = vol; o.connect(g); g.connect(this.ac.destination);
      g.gain.exponentialRampToValueAtTime(.0001, this.ac.currentTime + d); o.start(); o.stop(this.ac.currentTime + d);
    } catch (e) {}
  },
  ok() { this.beep(660, .1); setTimeout(() => this.beep(990, .15), 90); },
  tick() { this.beep(1200, .04, 'square', .03); },
  turn() { this.beep(520, .12, 'triangle'); }
};

// ---------- APP (UI + client) ----------
const App = {
  role: null, net: null, host: null, code: '', hostPid: null, s: null, myWord: '', choices: [], feed: [],
  deadlineLocal: 0, lastHostMsg: 0, reconnecting: false, wake: null, lastPhase: null,

  init() {
    $('#nameIn').value = ME.name;
    const room = (PARAMS.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (room) $('#codeIn').value = room;
    $('#nameIn').addEventListener('input', e => ME.setName(e.target.value.trim().slice(0, 16)));
    $('#createBtn').onclick = () => this.create();
    $('#joinBtn').onclick = () => this.join($('#codeIn').value);
    $('#codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') this.join($('#codeIn').value); });
    $('#decksBtnHome').onclick = () => this.openDecks();
    $('#shareBtn').onclick = () => this.share();
    $('#startBtn').onclick = () => this.send({ t: 'start' });
    $('#leaveBtn').onclick = () => this.leave();
    $('#lobbyChat').onsubmit = e => { e.preventDefault(); const v = $('#lobbyChatIn').value.trim(); if (v) this.send({ t: 'chat', text: v }); $('#lobbyChatIn').value = ''; };
    $('#guessForm').onsubmit = e => { e.preventDefault(); const v = $('#guessIn').value.trim(); if (v) this.send({ t: 'guess', text: v }); $('#guessIn').value = ''; };
    $('#menuBtn').onclick = () => { $('#hostMenu').classList.toggle('hidden', this.role !== 'host'); $('#soundBtn').textContent = '🔊 Sound: ' + (Sound.on ? 'on' : 'off'); $('#menu').classList.remove('hidden'); };
    $('#menu').onclick = e => {
      const a = e.target.closest('[data-act]'); if (e.target === $('#menu')) return $('#menu').classList.add('hidden'); if (!a) return;
      const act = a.dataset.act; $('#menu').classList.add('hidden');
      if (act === 'leave') return this.leave();
      if (act === 'sound') { Sound.on = !Sound.on; LS.set('sound', Sound.on); return; }
      if (act === 'lobby' && !confirm('Go back to the lobby? Scores will reset.')) return;
      if (act !== 'close') this.send({ t: act });
    };
    $('#decks').onclick = e => { if (e.target === $('#decks') || e.target.dataset.close) $('#decks').classList.add('hidden'); };
    $('#deckAddBtn').onclick = () => this.addDeckFromInputs();
    $('#deckFile').onchange = e => this.importDeckFile(e.target.files[0]);
    $('#resetUsedBtn').onclick = () => { LS.del('usedWords'); if (this.host) this.host.used.clear(); toast('Played-word history cleared'); };
    this.buildTools();
    Board.init();
    this.renderResume();
    setInterval(() => this.uiTick(), 250);
    setInterval(() => this.watchdog(), 2000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { this.watchdog(true); this.keepAwake(); } });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !LOCAL) navigator.serviceWorker.register('sw.js').catch(() => {});
  },

  needName() {
    const n = $('#nameIn').value.trim();
    if (!n) { toast('Enter your name first'); $('#nameIn').focus(); return null; }
    ME.setName(n.slice(0, 16)); return n;
  },
  busy(on, txt) { ['#createBtn', '#joinBtn'].forEach(s => $(s).disabled = on); if (txt) toast(txt, on ? 15000 : 2600); else if (!on) $('#toast').classList.add('hidden'); },

  async create(resume) {
    if (!this.needName()) return;
    this.busy(true, resume ? 'Resuming game…' : 'Creating game…');
    let saved = resume ? LS.get('hostSave') : null;
    for (let attempt = 0; attempt < (saved ? 10 : 5); attempt++) {
      const code = saved ? saved.code : Array.from({ length: 5 }, () => rnd([...CODE_ALPH])).join('');
      const net = makeNet();
      try {
        await net.host(code);
        this.role = 'host'; this.net = net; this.code = code; this.hostPid = ME.pid;
        this.host = new Host(net, code, saved && saved.data);
        LS.set('lastRoom', { code, role: 'host', time: now() });
        this.busy(false); this.show();
        this.host.push(true);
        return;
      } catch (e) {
        net.close();
        if (saved && String(e.type || e.message).includes('unavailable')) { await new Promise(r => setTimeout(r, 3000)); continue; }
        if (!saved && String(e.type || '').includes('unavailable-id')) continue;
        this.busy(false); toast('Could not create game: ' + this.errText(e), 5000); return;
      }
    }
    this.busy(false); toast('Could not reclaim that room code. Try a new game.', 5000);
  },
  errText(e) {
    const t = String((e && (e.type || e.message)) || e);
    if (t.includes('timeout') || t.includes('peer-unavailable')) return 'game not found (check the code, and that the host is still in the game)';
    if (t.includes('network') || t.includes('server-error') || t.includes('socket')) return 'no connection to the matchmaking server (are you online?)';
    if (t.includes('browser-incompatible')) return 'this browser does not support WebRTC';
    return t;
  },
  async join(code, silent) {
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (code.length !== 5) { toast('Enter the 5-letter room code'); return false; }
    if (!silent && !this.needName()) return false;
    if (!silent) this.busy(true, 'Joining ' + code + '…');
    const net = makeNet();
    try {
      await net.join(code);
    } catch (e) {
      net.close(); if (!silent) { this.busy(false); toast('Could not join: ' + this.errText(e), 5000); }
      return false;
    }
    if (this.net && this.net !== net) this.net.close();
    this.role = 'client'; this.net = net; this.code = code; this.lastHostMsg = now();
    net.on('data', (_, m) => { this.lastHostMsg = now(); this.onMsg(m); });
    net.on('close', () => this.lost());
    net.send('host', { t: 'hello', pid: ME.pid, name: ME.name });
    LS.set('lastRoom', { code, role: 'client', time: now() });
    if (!silent) this.busy(false);
    return true;
  },
  lost() {
    if (this.role !== 'client' || this.reconnecting) return;
    this.reconnecting = true; this.showConn('Connection lost — reconnecting…');
    const tryIt = async () => {
      if (this.role !== 'client') return;
      const ok = await this.join(this.code, true);
      if (ok) { this.reconnecting = false; this.hideConn(); toast('Reconnected'); }
      else setTimeout(tryIt, 3000);
    };
    setTimeout(tryIt, 800);
  },
  watchdog(force) {
    if (this.role === 'client' && !this.reconnecting && (force ? now() - this.lastHostMsg > 6000 : now() - this.lastHostMsg > 10000)) {
      try { this.net.close(); } catch (e) {}
      this.lost();
    }
    if (this.role === 'host' && this.net && this.net.peer && this.net.peer.disconnected && !this.net.peer.destroyed) { try { this.net.peer.reconnect(); } catch (e) {} }
  },
  showConn(txt) {
    const c = $('#conn'); c.innerHTML = ''; c.append(el('span', {}, txt), el('button', { class: 'btn small', onclick: () => this.leave() }, 'Leave'));
    c.classList.remove('hidden');
  },
  hideConn() { $('#conn').classList.add('hidden'); },
  leave() {
    if (this.role === 'host' && !confirm('Leave and end the game for everyone?')) return;
    if (this.role === 'client-ended') this.role = 'gone';
    if (this.role === 'client') this.send({ t: 'leave' });
    if (this.host) this.host.broadcast({ t: 'ended' }, ME.pid);
    const net = this.net, host = this.host;
    this.role = null;
    setTimeout(() => {
      if (host) { host.destroy(); LS.del('hostSave'); }
      else if (net) net.close();
      LS.del('lastRoom');
      this.net = null; this.host = null; this.s = null; this.reconnecting = false; this.feed = []; this.myWord = '';
      this.hideConn(); this.releaseWake();
      history.replaceState(null, '', location.pathname + (LOCAL ? '?local' : ''));
      this.show(); this.renderResume();
    }, 50);
  },
  renderResume() {
    const box = $('#resumeBox'); box.innerHTML = '';
    const hs = LS.get('hostSave'), lr = LS.get('lastRoom');
    if (hs && now() - hs.time < 3 * 3600e3) box.append(el('button', { class: 'btn', onclick: () => this.create(true) }, `↩ Resume hosting ${hs.code}`));
    else if (lr && lr.role === 'client' && now() - lr.time < 3 * 3600e3) box.append(el('button', { class: 'btn', onclick: () => this.join(lr.code) }, `↩ Rejoin ${lr.code}`));
    box.classList.toggle('hidden', !box.children.length);
  },
  send(m) {
    if (this.role === 'host') this.host.handle(ME.pid, m);
    else if (this.net) this.net.send('host', m);
  },

  // --- incoming ---
  onMsg(m) {
    if (!m) return;
    switch (m.t) {
      case 'ping': if (this.role === 'client') this.net.send('host', { t: 'pong' }); return;
      case 'welcome': this.hostPid = m.hostPid; this.code = m.code; return;
      case 'reject': toast(m.why, 5000); this.role = null; this.net && this.net.close(); this.show(); return;
      case 'ended': toast('The host ended the game', 4000); this.role = 'client-ended'; this.leave(); return;
      case 'state': this.setState(m.s); return;
      case 'choices': this.choices = m.words; this.render(); return;
      case 'word': this.myWord = m.word; this.render(); return;
      case 'gotit': this.myWord = m.word; Sound.ok(); this.render(); return;
      case 'strokes': Board.setAll(m.strokes); return;
      case 's': Board.add(m); return;
      case 'p': Board.points(m.id, m.pts); return;
      case 'feed': this.addFeed(m.f); return;
    }
  },
  setState(s) {
    const prev = this.s; this.s = s;
    this.deadlineLocal = now() + (s.remaining || 0);
    if (!(s.phase === 'drawing' && (s.drawerId === ME.pid || this.amGuessed()))) this.myWord = '';
    if (s.phase !== 'choosing') this.choices = [];
    if (prev && prev.phase !== s.phase) {
      if (s.phase === 'choosing' || s.phase === 'drawing') Sound.turn();
      if (s.phase === 'gameover') this.confetti();
    }
    if (s.phase !== 'lobby') this.keepAwake(); else this.releaseWake();
    this.show(); this.render();
  },
  amGuessed() { const me = this.s && this.s.players.find(p => p.id === ME.pid); return me && me.guessed; },
  addFeed(f) {
    this.feed.push(f); if (this.feed.length > 120) this.feed.shift();
    if (f.k === 'ok' && !this.amGuessed()) Sound.beep(880, .08);
    this.renderFeed();
  },
  canDraw() { const s = this.s; return s && s.phase === 'drawing' && s.drawerId === ME.pid; },

  // --- screens ---
  show() {
    const ph = this.s ? this.s.phase : null;
    const scr = !this.role || !ph ? 'home' : ph === 'lobby' ? 'lobby' : 'game';
    ['home', 'lobby', 'game'].forEach(id => $('#' + id).classList.toggle('hidden', id !== scr));
    if (scr === 'game' && this.lastScr !== 'game') requestAnimationFrame(() => Board.resize());
    if (scr === 'lobby' && this.code) { const u = new URL(location.href); u.search = (LOCAL ? '?local&' : '?') + 'room=' + this.code; history.replaceState(null, '', u); }
    this.lastScr = scr;
  },
  render() {
    const s = this.s; if (!s) return;
    if (s.phase === 'lobby') this.renderLobby(); else this.renderGame();
    this.renderFeed();
  },
  teamTag(t) { const T = TEAMS[t]; return el('span', { class: 'badge', style: `background:${T.color};color:#111` }, T.name); },

  renderLobby() {
    const s = this.s, st = s.settings, isHost = this.role === 'host', teams = st.mode === 'teams';
    $('#roomCode').textContent = s.code || this.code;
    const con = s.players.filter(p => p.connected);
    $('#pCount').textContent = `(${con.length}/${st.maxPlayers})`;
    const tp = $('#teamPick'); tp.innerHTML = ''; tp.classList.toggle('hidden', !teams);
    if (teams) {
      const me = s.players.find(p => p.id === ME.pid);
      for (let i = 0; i < st.teamCount; i++) tp.append(el('button', { class: 'btn small' + (me && me.team === i ? ' primary' : ''), style: me && me.team === i ? `background:${TEAMS[i].color}` : '', onclick: () => this.send({ t: 'team', team: i }) }, 'Join ' + TEAMS[i].name));
      if (isHost) tp.append(el('button', { class: 'btn small ghost', onclick: () => this.send({ t: 'shuffle' }) }, '🔀 Shuffle'));
    }
    const ul = $('#playerList'); ul.innerHTML = '';
    const order = teams ? [...s.players].sort((a, b) => a.team - b.team) : s.players;
    order.forEach(p => {
      ul.append(el('li', {},
        el('span', { class: 'dot' + (p.connected ? '' : ' off') }),
        el('span', { class: 'nm' }, p.name + (p.id === ME.pid ? ' (you)' : '')),
        p.host ? el('span', { class: 'badge' }, 'host') : null,
        teams ? (isHost ? el('button', { class: 'btn small', style: `background:${TEAMS[p.team].color};color:#111`, onclick: () => this.send({ t: 'team', pid: p.id, team: (p.team + 1) % st.teamCount }) }, TEAMS[p.team].name) : this.teamTag(p.team)) : null));
    });
    this.renderSettings(isHost);
    $('#startBtn').classList.toggle('hidden', !isHost);
    $('#waitHost').classList.toggle('hidden', isHost);
    $('#hostOnly').textContent = isHost ? '' : '(set by host)';
  },
  renderSettings(isHost) {
    const st = this.s.settings, box = $('#settings');
    if (isHost && box.contains(document.activeElement) && document.activeElement.type === 'number') return; // don't clobber typing
    box.innerHTML = ''; if (isHost) box.removeAttribute('data-ro'); else box.setAttribute('data-ro', '');
    const set = patch => this.send({ t: 'settings', settings: patch });
    const sel = (label, key, opts) => {
      const s = el('select', { onchange: e => set({ [key]: isNaN(+e.target.value) ? e.target.value : +e.target.value }) }, opts.map(([v, t]) => el('option', { value: v, selected: String(st[key]) === String(v) }, t)));
      if (!isHost) s.disabled = true; box.append(el('label', {}, label), s);
    };
    const num = (label, key, min, max) => {
      const i = el('input', { type: 'number', min, max, value: st[key], inputmode: 'numeric', onchange: e => set({ [key]: +e.target.value }) });
      if (!isHost) i.disabled = true; box.append(el('label', {}, label), i);
    };
    const chk = (label, key) => { const i = el('input', { type: 'checkbox', checked: !!st[key], onchange: e => set({ [key]: e.target.checked }) }); if (!isHost) i.disabled = true; box.append(el('label', {}, label), i); };
    sel('Mode', 'mode', [['solo', 'Every player for themselves'], ['teams', 'Teams']]);
    if (st.mode === 'teams') {
      sel('Number of teams', 'teamCount', [[2, '2 teams'], [3, '3 teams'], [4, '4 teams']]);
      sel('Who can guess', 'whoGuesses', [['team', 'Drawer’s team only'], ['everyone', 'Everyone (steal points)']]);
    }
    num('Points to win', 'target', 1, 9999);
    num('Points per correct guess', 'guessPts', 0, 999);
    num('Points for the drawer', 'drawPts', 0, 999);
    chk('Faster guess = more points', 'speedBonus');
    num('Seconds to draw', 'roundTime', 15, 600);
    sel('Word choices for drawer', 'choices', [[1, '1 (no choice)'], [2, '2'], [3, '3']]);
    sel('Difficulty', 'difficulty', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'], ['mixed', 'Mixed']]);
    chk('Reveal letter hints', 'hints');
    sel('Who can clear the canvas', 'clearBy', [['drawer', 'Drawer only'], ['everyone', 'Everyone']]);
    num('Max players', 'maxPlayers', 2, 30);
    const dk = el('div', { class: 'decks full' }, el('b', {}, 'Word decks'));
    (this.s.deckInfo || []).forEach(d => {
      const c = el('input', { type: 'checkbox', checked: st.decks.includes(d.id), onchange: e => set({ decks: e.target.checked ? [...st.decks, d.id] : st.decks.filter(x => x !== d.id) }) });
      if (!isHost) c.disabled = true;
      dk.append(el('label', {}, c, `${d.name} `, el('span', { class: 'muted' }, `(${d.n.toLocaleString()} words)`)));
    });
    if (isHost) dk.append(el('button', { class: 'btn small', onclick: () => this.openDecks() }, '📚 Manage / import decks'));
    box.append(dk);
  },

  renderGame() {
    const s = this.s, st = s.settings, me = s.players.find(p => p.id === ME.pid), drawer = s.players.find(p => p.id === s.drawerId);
    const iDraw = s.drawerId === ME.pid, teams = st.mode === 'teams';
    // header
    const who = drawer ? (iDraw ? 'You are drawing' : `${drawer.name}${teams ? ' (' + TEAMS[drawer.team].name + ')' : ''} is drawing`) : '';
    $('#turnInfo').textContent = s.phase === 'gameover' ? 'Game over' : `Round ${s.round} · ${who}`;
    const mk = $('#wordMask'); mk.innerHTML = ''; mk.classList.remove('word');
    if (s.phase === 'drawing' && this.myWord) { mk.textContent = this.myWord; mk.classList.add('word'); }
    else if (s.phase === 'drawing') { s.mask.forEach(c => mk.append(c === ' ' ? el('span', { class: 'gap' }) : c)); mk.append(el('span', { class: 'muted', style: 'font-size:.5em;letter-spacing:0' }, ' ' + s.mask.filter(c => c !== ' ').length)); }
    else if (s.phase === 'choosing') mk.textContent = iDraw ? 'Pick a word!' : '…';
    else mk.textContent = '';
    // tools
    $('#tools').classList.toggle('hidden', !(iDraw && s.phase === 'drawing'));
    $('#viewerTools').classList.toggle('hidden', !(!iDraw && s.phase === 'drawing' && (st.clearBy === 'everyone' || this.role === 'host')));
    // overlay
    const ov = $('#overlay'); ov.innerHTML = '';
    if (s.phase === 'choosing') {
      if (iDraw && this.choices.length) {
        ov.append(el('h2', {}, 'Choose a word to draw'), el('div', { class: 'choices' }, this.choices.map((c, i) => el('button', { class: 'btn primary', onclick: () => this.send({ t: 'pick', i }) }, c.w, el('span', { class: 'diff' }, c.d)))));
      } else ov.append(el('h2', {}, drawer ? `${drawer.name} is choosing a word…` : 'Getting ready…'));
    } else if (s.phase === 'reveal') {
      const gains = Object.entries(s.turnGains || {}).filter(([k]) => teams ? k.startsWith('t') : !k.startsWith('t'))
        .map(([k, v]) => [teams ? TEAMS[+k.slice(1)].name + ' team' : (s.players.find(p => p.id === k) || {}).name || '?', v]).sort((a, b) => b[1] - a[1]);
      ov.append(...[el('div', { class: 'muted' }, s.msg || ''), el('div', {}, 'The word was'), el('div', { class: 'bigword' }, s.lastWord),
        gains.length ? el('div', { class: 'reveal-list' }, gains.map(([n, v]) => el('div', {}, el('span', {}, n), el('span', { class: 'plus' }, '+' + v)))) : el('div', { class: 'muted' }, 'Nobody got it this time.'),
        this.role === 'host' ? el('button', { class: 'btn primary', onclick: () => this.send({ t: 'next' }) }, 'Next ▶') : null].filter(Boolean));
    } else if (s.phase === 'gameover') {
      const w = s.winner || {};
      const iWon = teams ? me && me.team === w.team : w.pid === ME.pid;
      ov.append(...[el('div', { style: 'font-size:56px' }, '🏆'), el('h2', {}, iWon ? 'You win!' : `${w.name} wins!`), el('div', { class: 'muted' }, `${w.score} points`), this.scoreTable(),
        this.role === 'host' ? el('div', { class: 'row' }, el('button', { class: 'btn primary', onclick: () => this.send({ t: 'start' }) }, '🔁 Play again'), el('button', { class: 'btn', onclick: () => this.send({ t: 'lobby' }) }, 'Lobby')) : el('div', { class: 'muted' }, 'Waiting for host…')].filter(Boolean));
    }
    ov.classList.toggle('hidden', !ov.children.length);
    // guess box
    const gi = $('#guessIn'), canGuess = s.phase === 'drawing' && !iDraw && me && !me.guessed && (s.openGuess || (drawer && me.team === drawer.team));
    gi.disabled = s.phase === 'drawing' && iDraw;
    gi.placeholder = iDraw && s.phase === 'drawing' ? 'You’re drawing!' : canGuess ? 'Type your guess…' : me && me.guessed && s.phase === 'drawing' ? 'You got it! Chat…' : 'Chat…';
    this.renderScores();
  },
  scoreTable() {
    const s = this.s, teams = s.settings.mode === 'teams';
    const rows = teams ? s.teams.slice(0, s.settings.teamCount).map(t => [t.name + ' team', t.score]) : s.players.map(p => [p.name, p.score]);
    rows.sort((a, b) => b[1] - a[1]);
    return el('div', { class: 'reveal-list' }, rows.map(([n, v], i) => el('div', {}, el('span', {}, `${i + 1}. ${n}`), el('b', {}, v))));
  },
  renderScores() {
    const s = this.s, box = $('#scores'), teams = s.settings.mode === 'teams', edit = s.editScores && this.role === 'host';
    box.innerHTML = '';
    const adj = (attrs) => edit ? el('span', { class: 'adj' }, el('button', { class: 'btn small', onclick: () => this.send({ t: 'award', ...attrs, d: -1 }) }, '−'), el('button', { class: 'btn small', onclick: () => this.send({ t: 'award', ...attrs, d: 1 }) }, '+')) : null;
    if (teams) {
      s.teams.slice(0, s.settings.teamCount).forEach((t, i) => {
        const mem = s.players.filter(p => p.team === i);
        box.append(el('div', { class: 'sc' + (mem.some(p => p.id === s.drawerId) ? ' drawer' : ''), style: `border-left-color:${t.color}` },
          el('div', {}, el('b', {}, t.name), el('div', { class: 'members' }, mem.map(p => (p.id === s.drawerId ? '✏️' : '') + (p.guessed ? '✅' : '') + p.name + (p.connected ? '' : ' 💤')).join(', '))),
          el('span', { class: 'pts' }, t.score), adj({ team: i })));
      });
    } else {
      [...s.players].sort((a, b) => b.score - a.score).forEach(p => box.append(el('div', { class: 'sc' + (p.id === s.drawerId ? ' drawer' : '') + (p.guessed ? ' got' : '') },
        el('span', {}, (p.id === s.drawerId ? '✏️ ' : '') + p.name + (p.id === ME.pid ? ' (you)' : '') + (p.connected ? '' : ' 💤')), el('span', { class: 'pts' }, p.score), adj({ pid: p.id }))));
    }
    box.append(el('div', { class: 'sc muted' }, `🎯 ${s.settings.target}`));
  },
  renderFeed() {
    const s = this.s; if (!s) return;
    const box = s.phase === 'lobby' ? $('#lobbyFeed') : $('#feed');
    box.innerHTML = '';
    this.feed.slice(-80).forEach(f => {
      const tc = f.team != null && TEAMS[f.team] ? TEAMS[f.team].color : null;
      if (f.k === 'sys') box.append(el('div', { class: 'f-sys' }, f.text));
      else if (f.k === 'ok') box.append(el('div', { class: 'f-ok' }, '✅ ' + f.text));
      else if (f.k === 'close') box.append(el('div', { class: 'f-close' }, '🔥 ' + f.text));
      else box.append(el('div', {}, el('b', { style: tc ? `color:${tc}` : '' }, f.name + ': '), f.text));
    });
    box.scrollTop = box.scrollHeight;
  },
  uiTick() {
    const s = this.s; if (!s || s.phase === 'lobby') return;
    const t = $('#timer'), rem = Math.max(0, this.deadlineLocal - now()), sec = Math.ceil(rem / 1000);
    if (s.phase === 'gameover') { t.innerHTML = '<span>🏁</span>'; t.style.setProperty('--p', '100%'); return; }
    t.innerHTML = `<span>${sec}</span>`;
    t.style.setProperty('--p', (s.total ? clamp(rem / s.total * 100, 0, 100) : 0) + '%');
    const low = s.phase === 'drawing' && sec <= 10; t.classList.toggle('low', low);
    if (low && sec !== this.lastSec && sec > 0) Sound.tick();
    this.lastSec = sec;
  },

  // --- drawing tools ---
  buildTools() {
    const pal = $('#palette');
    COLORS.forEach(c => pal.append(el('div', { class: 'swatch' + (c === Board.color ? ' on' : ''), style: `background:${c}`, onclick: e => { Board.color = c; Board.eraser = false; this.syncTools(); } })));
    const sz = $('#sizes');
    SIZES.forEach(w => sz.append(el('div', { class: 'size' + (w === Board.size ? ' on' : ''), 'data-w': w, onclick: () => { Board.size = w; this.syncTools(); } }, el('i', { style: `width:${Math.max(4, w * .8)}px;height:${Math.max(4, w * .8)}px` }))));
    $('#eraserBtn').onclick = () => { Board.eraser = !Board.eraser; this.syncTools(); };
    $('#undoBtn').onclick = () => this.send({ t: 'undo' });
    $('#clearBtn').onclick = () => this.send({ t: 'clear' });
    $('#clearBtnAll').onclick = () => { if (confirm('Clear the drawing for everyone?')) this.send({ t: 'clear' }); };
  },
  syncTools() {
    [...$('#palette').children].forEach((d, i) => d.classList.toggle('on', !Board.eraser && COLORS[i] === Board.color));
    [...$('#sizes').children].forEach(d => d.classList.toggle('on', +d.dataset.w === Board.size));
    $('#eraserBtn').classList.toggle('on', Board.eraser);
  },

  // --- misc ---
  async share() {
    const url = location.origin + location.pathname + (LOCAL ? '?local&' : '?') + 'room=' + this.code;
    const text = `Join my DrawParty game! Code: ${this.code}`;
    try { if (navigator.share) { await navigator.share({ title: 'DrawParty', text, url }); return; } } catch (e) { return; }
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch (e) { prompt('Copy this link:', url); }
  },
  async keepAwake() { try { if ('wakeLock' in navigator && !this.wake && !document.hidden) { this.wake = await navigator.wakeLock.request('screen'); this.wake.addEventListener('release', () => this.wake = null); } } catch (e) {} },
  releaseWake() { try { this.wake && this.wake.release(); } catch (e) {} this.wake = null; },
  confetti() {
    const c = el('canvas', { class: 'confetti' }); document.body.append(c);
    const x = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
    const P = Array.from({ length: 140 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * .5, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 3, r: Math.random() * 6.3, c: rnd(COLORS.slice(3)) }));
    let f = 0; const step = () => { x.clearRect(0, 0, c.width, c.height); P.forEach(p => { p.x += p.vx; p.y += p.vy; p.r += .1; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.fillRect(-4, -2, 8, 4); x.restore(); }); if (++f < 220) requestAnimationFrame(step); else c.remove(); };
    step(); Sound.ok();
  },

  // --- decks UI ---
  openDecks() { this.renderDecks(); $('#decks').classList.remove('hidden'); },
  renderDecks() {
    const box = $('#deckList'); box.innerHTML = '';
    Decks.all().forEach(d => box.append(el('div', { class: 'deck' },
      el('span', { class: 'nm' }, d.name, ' ', el('span', { class: 'cnt' }, `${Decks.count(d).toLocaleString()} words · ` + TIERS.filter(t => (d[t] || []).length).map(t => `${t} ${d[t].length}`).join(', '))),
      el('button', { class: 'btn small', onclick: () => this.exportDeck(d) }, '⬇'),
      d.builtin ? el('span', { class: 'badge' }, 'built-in') : el('button', { class: 'btn small danger', onclick: () => { if (confirm(`Delete deck “${d.name}”?`)) { Decks.remove(d.id); this.renderDecks(); this.decksChanged(); } } }, '🗑'))));
  },
  decksChanged() { if (this.host) { const ids = Decks.all().map(d => d.id); this.host.s.settings.decks = this.host.s.settings.decks.filter(id => ids.includes(id)); if (!this.host.s.settings.decks.length) this.host.s.settings.decks = ['classic']; this.host.push(); } },
  addDeck(name, text) {
    const d = Decks.parse(name, text, $('#deckDefDiff').value);
    const n = Decks.count(d);
    if (!n) { toast('No words found'); return; }
    if (Decks.add(d)) {
      toast(`Added “${d.name}” with ${n} words`);
      if (this.host) { this.host.s.settings.decks.push(d.id); LS.set('settings', this.host.s.settings); }
      $('#deckPaste').value = ''; $('#deckName').value = '';
      this.renderDecks(); this.decksChanged();
    }
  },
  addDeckFromInputs() { const t = $('#deckPaste').value; if (!t.trim()) { toast('Paste words or choose a file'); return; } this.addDeck($('#deckName').value.trim(), t); },
  importDeckFile(f) {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => this.addDeck($('#deckName').value.trim() || f.name.replace(/\.[^.]+$/, ''), r.result);
    r.readAsText(f); $('#deckFile').value = '';
  },
  exportDeck(d) {
    const data = JSON.stringify({ name: d.name, easy: d.easy || [], medium: d.medium || [], hard: d.hard || [], expert: d.expert || [] }, null, 1);
    const a = el('a', { href: URL.createObjectURL(new Blob([data], { type: 'application/json' })), download: d.name.replace(/[^\w-]+/g, '_') + '.json' });
    document.body.append(a); a.click(); a.remove();
  }
};

window.addEventListener('DOMContentLoaded', () => App.init());
