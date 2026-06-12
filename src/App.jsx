/*
 * SQUISH LAB — interactive squishy collector game.
 * Single-file React app: soft-body canvas physics, layered material system,
 * pack opening, binder collection, retention systems, easter eggs.
 *
 * DEPLOY: the production version adds — Stripe payments for premium packs,
 * a $4.99 season pass, direct cosmetic purchases and a one-time Supporter
 * unlock; server-side save data + accounts; leaderboards and a DNA-code
 * sharing backend; and jurisdiction-appropriate transparent odds disclosure
 * for any pack purchasable with real money.
 */
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';

/* ============================== utils ============================== */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const choice = (arr) => arr[(Math.random() * arr.length) | 0];
const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// Real local dates so streaks/dailies survive across sessions.
function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysBetween(a, b) {
  if (!a || !b) return 0;
  return Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 86400000);
}

/* ============================== storage ============================== */
// DEPLOY: replace with server-side saves + accounts. The artifact host
// provides window.storage; for local/standalone builds we shim it with
// localStorage, and fall back to in-memory if even that is unavailable.
const storage = (() => {
  const mem = {};
  const native = () =>
    typeof window !== 'undefined' && window.storage && typeof window.storage.get === 'function'
      ? window.storage : null;
  const ls = (() => {
    try {
      const t = '__sqt'; window.localStorage.setItem(t, '1'); window.localStorage.removeItem(t);
      return window.localStorage;
    } catch { return null; }
  })();
  return {
    async get(key) {
      try {
        const n = native();
        if (n) return await n.get(key);
        if (ls) { const v = ls.getItem('squishlab:' + key); return v == null ? undefined : JSON.parse(v); }
        return mem[key];
      } catch { return undefined; }
    },
    async set(key, value) {
      try {
        const n = native();
        if (n) return await n.set(key, value);
        if (ls) ls.setItem('squishlab:' + key, JSON.stringify(value)); else mem[key] = value;
      } catch { /* save failures are non-fatal */ }
    },
    async delete(key) {
      try {
        const n = native();
        if (n) return await n.delete(key);
        if (ls) ls.removeItem('squishlab:' + key); else delete mem[key];
      } catch { /* ignore */ }
    },
  };
})();

/* ============================== haptics + audio ============================== */

const FX = { sound: true, haptics: false }; // mirrored from settings for non-React code

function haptic(pattern) {
  try { if (FX.haptics && navigator.vibrate) navigator.vibrate(pattern); } catch { /* unsupported */ }
}

// All sound is synthesized with the Web Audio API — no external files.
const audio = {
  ctx: null,
  ensure() {
    if (!FX.sound) return null;
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    } catch { return null; }
  },
  tone({ freq = 440, end = 0, dur = 0.15, type = 'sine', vol = 0.2, delay = 0 }) {
    const ctx = this.ensure(); if (!ctx) return;
    try {
      const t0 = ctx.currentTime + delay;
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t0);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, end || freq), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol), t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t0); o.stop(t0 + dur + 0.05);
    } catch { /* ignore */ }
  },
  squish(intensity) { // volume scales with squish intensity
    const v = clamp(intensity, 0, 1);
    this.tone({ freq: 150 + v * 160, end: 70, dur: 0.12 + v * 0.1, type: 'triangle', vol: 0.04 + v * 0.22 });
  },
  pop() { this.tone({ freq: 700, end: 120, dur: 0.09, type: 'square', vol: 0.12 }); },
  boing(v = 0.6) {
    this.tone({ freq: 130, end: 320, dur: 0.18, type: 'sine', vol: 0.12 * v });
    this.tone({ freq: 260, end: 110, dur: 0.22, type: 'triangle', vol: 0.08 * v, delay: 0.04 });
  },
  flip() { this.tone({ freq: 900, end: 1400, dur: 0.07, type: 'sine', vol: 0.1 }); },
  coin() { this.tone({ freq: 880, end: 1320, dur: 0.1, type: 'square', vol: 0.07 }); this.tone({ freq: 1320, dur: 0.12, type: 'square', vol: 0.06, delay: 0.08 }); },
  tear() { this.tone({ freq: 240, end: 1800, dur: 0.22, type: 'sawtooth', vol: 0.07 }); },
  rare(tier) { // ascending fanfare; bigger for higher tiers
    const base = [523, 659, 784, 1046];
    const n = tier === 'secret' ? 6 : tier === 'legendary' ? 5 : tier === 'epic' ? 4 : 2;
    for (let i = 0; i < n; i++) {
      this.tone({ freq: base[i % 4] * (1 + (i >> 2)), dur: 0.16, type: 'triangle', vol: 0.12, delay: i * 0.09 });
    }
    if (tier === 'secret') this.tone({ freq: 2093, dur: 0.7, type: 'sine', vol: 0.1, delay: 0.55 });
  },
  yay() { [523, 659, 784].forEach((f, i) => this.tone({ freq: f, dur: 0.12, type: 'triangle', vol: 0.1, delay: i * 0.07 })); },
};

/* ============================== catalog ============================== */

const RARITIES = {
  common:    { label: 'Common',      color: '#9aa3ad', gp: 50 },
  uncommon:  { label: 'Uncommon',    color: '#4cc56f', gp: 100 },
  rare:      { label: 'Rare',        color: '#3e8ef7', gp: 250 },
  epic:      { label: 'Epic',        color: '#a55cf6', gp: 600 },
  legendary: { label: 'Legendary',   color: '#f3b93c', gp: 1500 },
  secret:    { label: 'Secret Rare', color: '#ff5dd2', gp: 3000 },
};
const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'secret'];

// cat: shape | body | core | skin | acc | eyes | mouth
// starter: unlocked for new players. egg: only from easter eggs (never in packs).
const ITEMS = [
  // shapes
  { id: 'shape_blob',     cat: 'shape', name: 'Blob',        rarity: 'common',    starter: 1, icon: '🫧' },
  { id: 'shape_ball',     cat: 'shape', name: 'Ball',        rarity: 'common',    starter: 1, icon: '⚪' },
  { id: 'shape_star',     cat: 'shape', name: 'Star',        rarity: 'common',    icon: '⭐' },
  { id: 'shape_heart',    cat: 'shape', name: 'Heart',       rarity: 'common',    icon: '💗' },
  { id: 'shape_cube',     cat: 'shape', name: 'Cube',        rarity: 'uncommon',  icon: '🧊' },
  { id: 'shape_donut',    cat: 'shape', name: 'Donut',       rarity: 'uncommon',  icon: '🍩' },
  { id: 'shape_ghost',    cat: 'shape', name: 'Ghost',       rarity: 'rare',      icon: '👻' },
  { id: 'shape_boba',     cat: 'shape', name: 'Boba Tea',    rarity: 'rare',      icon: '🧋' },
  { id: 'shape_beignet',  cat: 'shape', name: 'Beignet',     rarity: 'rare',      set: 'bayou', icon: '🍞' },
  { id: 'shape_axolotl',  cat: 'shape', name: 'Axolotl',     rarity: 'epic',      icon: '🦎' },
  { id: 'shape_crawfish', cat: 'shape', name: 'Crawfish',    rarity: 'epic',      set: 'bayou', icon: '🦞' },
  { id: 'shape_gator',    cat: 'shape', name: 'Lil Gator',   rarity: 'legendary', set: 'bayou', icon: '🐊' },
  { id: 'shape_duck',     cat: 'shape', name: 'Rubber Duck', rarity: 'secret',    egg: 1, icon: '🦆' },
  // bodies (physics feel)
  { id: 'body_slime',   cat: 'body', name: 'Slime',        rarity: 'common',   starter: 1, icon: '🟢' },
  { id: 'body_jello',   cat: 'body', name: 'Jello',        rarity: 'common',   starter: 1, icon: '🍮' },
  { id: 'body_foam',    cat: 'body', name: 'Memory Foam',  rarity: 'common',   icon: '🛏️' },
  { id: 'body_dough',   cat: 'body', name: 'Dough',        rarity: 'uncommon', icon: '🥟' },
  { id: 'body_stress',  cat: 'body', name: 'Stress Ball',  rarity: 'uncommon', icon: '🥎' },
  { id: 'body_balloon', cat: 'body', name: 'Water Balloon', rarity: 'rare',    icon: '🎈' },
  { id: 'body_gummy',   cat: 'body', name: 'Swamp Gummy',  rarity: 'rare',     set: 'bayou', icon: '🐻' },
  { id: 'body_cloud',   cat: 'body', name: 'Cloud Puff',   rarity: 'epic',     icon: '☁️' },
  // cores (visible inside)
  { id: 'core_none',      cat: 'core', name: 'Plain',        rarity: 'common',   starter: 1, icon: '◌' },
  { id: 'core_bubbles',   cat: 'core', name: 'Bubbles',      rarity: 'common',   starter: 1, icon: '🫧' },
  { id: 'core_glitter',   cat: 'core', name: 'Glitter',      rarity: 'common',   icon: '✨' },
  { id: 'core_sparkle',   cat: 'core', name: 'Sparkle Dust', rarity: 'uncommon', icon: '💫' },
  { id: 'core_lava',      cat: 'core', name: 'Lava Swirl',   rarity: 'uncommon', icon: '🌋' },
  { id: 'core_fish',      cat: 'core', name: 'Tiny Fish',    rarity: 'rare',     icon: '🐟' },
  { id: 'core_galaxy',    cat: 'core', name: 'Galaxy',       rarity: 'rare',     icon: '🌌' },
  { id: 'core_fireflies', cat: 'core', name: 'Fireflies',    rarity: 'rare',     set: 'bayou', icon: '🪲' },
  { id: 'core_nebula',    cat: 'core', name: 'Nebula',       rarity: 'epic',     icon: '🌠' },
  { id: 'core_pearl',     cat: 'core', name: 'Pearl Swirl',  rarity: 'epic',     set: 'bayou', icon: '🦪' },
  { id: 'core_gold',      cat: 'core', name: 'Gold Flakes',  rarity: 'legendary', icon: '🪙' },
  // skins (finish)
  { id: 'skin_glossy',      cat: 'skin', name: 'Glossy',      rarity: 'common',   starter: 1, icon: '🔮' },
  { id: 'skin_matte',       cat: 'skin', name: 'Matte',       rarity: 'common',   starter: 1, icon: '🎨' },
  { id: 'skin_metallic',    cat: 'skin', name: 'Metallic',    rarity: 'uncommon', icon: '🔩' },
  { id: 'skin_translucent', cat: 'skin', name: 'Translucent', rarity: 'uncommon', icon: '🪟' },
  { id: 'skin_iridescent',  cat: 'skin', name: 'Iridescent',  rarity: 'rare',     icon: '🦋' },
  { id: 'skin_holo',        cat: 'skin', name: 'Holographic', rarity: 'epic',     icon: '📀' },
  { id: 'skin_prism',       cat: 'skin', name: 'Prismatic',   rarity: 'secret',   icon: '🌈' },
  { id: 'skin_rainbow',     cat: 'skin', name: 'Rainbow',     rarity: 'secret',   egg: 1, icon: '🌈' },
  // accessories
  { id: 'acc_none',       cat: 'acc', name: 'None',            rarity: 'common',   starter: 1, icon: '∅' },
  { id: 'acc_bow',        cat: 'acc', name: 'Bow',             rarity: 'common',   icon: '🎀' },
  { id: 'acc_cap',        cat: 'acc', name: 'Tiny Cap',        rarity: 'common',   icon: '🧢' },
  { id: 'acc_flower',     cat: 'acc', name: 'Flower',          rarity: 'common',   icon: '🌼' },
  { id: 'acc_sunglasses', cat: 'acc', name: 'Sunglasses',      rarity: 'uncommon', icon: '🕶️' },
  { id: 'acc_tophat',     cat: 'acc', name: 'Top Hat',         rarity: 'uncommon', icon: '🎩' },
  { id: 'acc_chef',       cat: 'acc', name: 'Chef Hat',        rarity: 'uncommon', set: 'bayou', icon: '👨‍🍳' },
  { id: 'acc_antenna',    cat: 'acc', name: 'Boing Antenna',   rarity: 'rare',     icon: '📡' },
  { id: 'acc_beads',      cat: 'acc', name: 'Mardi Gras Beads', rarity: 'rare',    set: 'bayou', icon: '📿' },
  { id: 'acc_halo',       cat: 'acc', name: 'Halo',            rarity: 'epic',     icon: '😇' },
  { id: 'acc_crown',      cat: 'acc', name: 'Crown',           rarity: 'legendary', icon: '👑' },
  { id: 'acc_wings',      cat: 'acc', name: 'Angel Wings',     rarity: 'secret',   icon: '🪽' },
  // face parts
  { id: 'eyes_dot',     cat: 'eyes', name: 'Dot Eyes',     rarity: 'common',   starter: 1, icon: '👀' },
  { id: 'eyes_happy',   cat: 'eyes', name: 'Happy Eyes',   rarity: 'common',   starter: 1, icon: '😊' },
  { id: 'eyes_sparkle', cat: 'eyes', name: 'Sparkle Eyes', rarity: 'common',   icon: '🤩' },
  { id: 'eyes_sleepy',  cat: 'eyes', name: 'Sleepy Eyes',  rarity: 'uncommon', icon: '😪' },
  { id: 'eyes_anime',   cat: 'eyes', name: 'Anime Eyes',   rarity: 'rare',     icon: '✨' },
  { id: 'eyes_hearts',  cat: 'eyes', name: 'Heart Eyes',   rarity: 'epic',     icon: '😍' },
  { id: 'mouth_smile', cat: 'mouth', name: 'Smile',     rarity: 'common',   starter: 1, icon: '🙂' },
  { id: 'mouth_cat',   cat: 'mouth', name: 'Cat Mouth', rarity: 'common',   starter: 1, icon: '😺' },
  { id: 'mouth_open',  cat: 'mouth', name: 'Wahoo',     rarity: 'common',   icon: '😮' },
  { id: 'mouth_blep',  cat: 'mouth', name: 'Blep',      rarity: 'uncommon', icon: '😛' },
];
const ITEM_BY_ID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
const itemsOf = (cat) => ITEMS.filter((i) => i.cat === cat);
const PULL_POOL = ITEMS.filter((i) => !i.starter && !i.egg);

const SETS = {
  bayou: { name: 'Bayou Set', reward: 'mystery' },
};
const setItems = (key) => ITEMS.filter((i) => i.set === key);

const CAT_LABEL = {
  shape: 'Shapes', body: 'Body Material', core: 'Core', skin: 'Skin Finish',
  acc: 'Accessories', eyes: 'Eyes', mouth: 'Mouths',
};

/* ============================== packs / economy ============================== */

const PACKS = {
  standard: {
    id: 'standard', name: 'Standard Pack', cost: 500, cards: 5, color: '#7ec8ff',
    desc: 'Mostly Common & Uncommon pulls.',
    odds: { common: 60, uncommon: 25, rare: 11, epic: 3.5, legendary: 0.5, secret: 0 },
  },
  holo: {
    id: 'holo', name: 'Holo Pack', cost: 1500, cards: 5, color: '#c79bff', guarantee: 'rare',
    desc: 'Guaranteed Rare or better. Tiny chance of a Secret Rare.',
    odds: { common: 28, uncommon: 30, rare: 28.8, epic: 10, legendary: 3, secret: 0.2 },
  },
  mystery: {
    id: 'mystery', name: 'Mystery Box', cost: 0, cards: 3, color: '#ffb45c', squeeze: true,
    desc: 'Earned from streaks & secrets. Everything inside is Epic+.',
    odds: { common: 0, uncommon: 0, rare: 0, epic: 72, legendary: 23, secret: 5 },
  },
};
// DEPLOY: premium pack SKUs purchased with real money go here (Stripe), with
// regulator-compliant odds disclosure surfaced at point of sale.

const GOD_PACK_CHANCE = 0.005; // ~0.5%: every card Epic+

function rollRarity(odds, rng = Math.random) {
  let r = rng() * 100;
  for (const k of RARITY_ORDER) { r -= odds[k] || 0; if (r <= 0) return k; }
  return 'common';
}
function pickItemOfRarity(rarity) {
  let idx = RARITY_ORDER.indexOf(rarity);
  while (idx >= 0) {
    const pool = PULL_POOL.filter((i) => i.rarity === RARITY_ORDER[idx]);
    if (pool.length) return choice(pool);
    idx--;
  }
  return choice(PULL_POOL);
}
function generatePack(packId, collection) {
  const def = PACKS[packId];
  const god = Math.random() < GOD_PACK_CHANCE;
  const rarities = [];
  for (let i = 0; i < def.cards; i++) {
    let r = rollRarity(def.odds);
    if (god && RARITY_ORDER.indexOf(r) < 3) r = Math.random() < 0.85 ? 'epic' : 'legendary';
    rarities.push(r);
  }
  if (def.guarantee === 'rare' && !rarities.some((r) => RARITY_ORDER.indexOf(r) >= 2)) {
    rarities[(Math.random() * rarities.length) | 0] = 'rare';
  }
  // Best card last for drama.
  rarities.sort((a, b) => RARITY_ORDER.indexOf(a) - RARITY_ORDER.indexOf(b));
  const owned = { ...collection };
  const cards = rarities.map((r) => {
    const item = pickItemOfRarity(r);
    const dupe = !!owned[item.id];
    owned[item.id] = true;
    return { item, rarity: item.rarity, dupe, gp: dupe ? RARITIES[item.rarity].gp : 0 };
  });
  const best = cards.reduce((m, c) => Math.max(m, RARITY_ORDER.indexOf(c.rarity)), 0);
  return { packId, cards, god, bestRarity: RARITY_ORDER[best] };
}

const CHALLENGE_DEFS = [
  { id: 'squish150', text: 'Squish 150 times', metric: 'squish', target: 150, gp: 120 },
  { id: 'squish300', text: 'Squish 300 times', metric: 'squish', target: 300, gp: 220 },
  { id: 'stretch30', text: 'Stretch a slime-type for 30 seconds', metric: 'slimeStretch', target: 30, gp: 160 },
  { id: 'fling10', text: 'Fling your squishy 10 times', metric: 'fling', target: 10, gp: 110 },
  { id: 'pinch20', text: 'Pinch-squeeze 20 times', metric: 'pinch', target: 20, gp: 110 },
  { id: 'open1', text: 'Open 1 pack', metric: 'pack', target: 1, gp: 150 },
  { id: 'poke40', text: 'Poke 40 jiggles', metric: 'poke', target: 40, gp: 120 },
];
function dailyChallenges(dateStr) {
  const rng = mulberry32(hashStr('ch' + dateStr));
  const pool = [...CHALLENGE_DEFS];
  const out = [];
  while (out.length < 3 && pool.length) out.push(pool.splice((rng() * pool.length) | 0, 1)[0]);
  return out.map((c) => c.id);
}
const streakReward = (day) => 25 + 25 * ((day - 1) % 7); // day 7 also grants a Holo Pack

const XP_PER_SQUISH = 1;
const levelFromXp = (xp) => Math.floor(Math.sqrt(Math.max(0, xp) / 30));
const xpForLevel = (l) => 30 * l * l;

/* ============================== colors / DNA ============================== */

// Pastel-candy palette stored as HSL so reactive modes can shift hue cheaply.
const PALETTE = [
  { h: 340, s: 80, l: 78, name: 'Bubblegum' }, { h: 12, s: 90, l: 74, name: 'Peach' },
  { h: 36, s: 95, l: 72, name: 'Mango' },      { h: 52, s: 92, l: 72, name: 'Lemon' },
  { h: 90, s: 60, l: 70, name: 'Matcha' },     { h: 150, s: 60, l: 68, name: 'Mint' },
  { h: 175, s: 65, l: 66, name: 'Seafoam' },   { h: 200, s: 85, l: 72, name: 'Sky' },
  { h: 225, s: 80, l: 75, name: 'Blueberry' }, { h: 262, s: 70, l: 76, name: 'Lavender' },
  { h: 290, s: 65, l: 75, name: 'Grape Soda' },{ h: 318, s: 75, l: 74, name: 'Taffy' },
  { h: 0, s: 0, l: 88, name: 'Marshmallow' },  { h: 220, s: 15, l: 38, name: 'Storm' },
  { h: 25, s: 45, l: 55, name: 'Cocoa' },      { h: 48, s: 90, l: 60, name: 'Gold' },
];
const hsl = (c, dl = 0, da = 1) => `hsla(${c.h},${c.s}%,${clamp(c.l + dl, 0, 100)}%,${da})`;
const hueShift = (c, dh) => ({ ...c, h: (c.h + dh + 360) % 360 });

const COLOR_MODES = [
  { id: 'solid', name: 'Solid' }, { id: 'gradient', name: 'Gradient' },
  { id: 'marble', name: 'Marble Swirl' }, { id: 'heat', name: 'Heat Map' },
  { id: 'mood', name: 'Mood' }, { id: 'chameleon', name: 'Chameleon' },
];

function defaultConfig() {
  return {
    name: 'Squishy', shape: 'shape_blob', body: 'body_jello', core: 'core_bubbles',
    skin: 'skin_glossy', acc: 'acc_none', eyes: 'eyes_dot', mouth: 'mouth_smile',
    brow: 0, blush: 1, colorMode: 'solid', c1: 0, c2: 7,
    personality: 50, squish: 50, size: 50,
  };
}

// DNA: every squishy serializes to a short shareable code.
// DEPLOY: DNA sharing backend (short links, gallery, moderation) goes here.
const DNA_FIELDS = [
  ['shape', () => itemsOf('shape').map((i) => i.id)],
  ['body', () => itemsOf('body').map((i) => i.id)],
  ['core', () => itemsOf('core').map((i) => i.id)],
  ['skin', () => itemsOf('skin').map((i) => i.id)],
  ['acc', () => itemsOf('acc').map((i) => i.id)],
  ['eyes', () => itemsOf('eyes').map((i) => i.id)],
  ['mouth', () => itemsOf('mouth').map((i) => i.id)],
];
function dnaEncode(cfg) {
  const tok = (n) => clamp(n | 0, 0, 1295).toString(36).padStart(2, '0');
  const parts = DNA_FIELDS.map(([field, list]) => tok(Math.max(0, list().indexOf(cfg[field]))));
  parts.push(tok(cfg.brow), tok(cfg.blush ? 1 : 0),
    tok(Math.max(0, COLOR_MODES.findIndex((m) => m.id === cfg.colorMode))),
    tok(cfg.c1), tok(cfg.c2), tok(cfg.personality), tok(cfg.squish), tok(cfg.size));
  return 'SQ1' + parts.join('').toUpperCase();
}
function dnaDecode(code) {
  try {
    const s = String(code).trim().toUpperCase();
    if (!s.startsWith('SQ1')) return null;
    const body = s.slice(3).toLowerCase();
    if (body.length !== (DNA_FIELDS.length + 8) * 2) return null;
    const vals = [];
    for (let i = 0; i < body.length; i += 2) {
      const v = parseInt(body.slice(i, i + 2), 36);
      if (Number.isNaN(v)) return null;
      vals.push(v);
    }
    const cfg = defaultConfig();
    DNA_FIELDS.forEach(([field, list], i) => {
      const arr = list();
      cfg[field] = arr[clamp(vals[i], 0, arr.length - 1)];
    });
    const n = DNA_FIELDS.length;
    cfg.brow = clamp(vals[n], 0, 3);
    cfg.blush = vals[n + 1] ? 1 : 0;
    cfg.colorMode = COLOR_MODES[clamp(vals[n + 2], 0, COLOR_MODES.length - 1)].id;
    cfg.c1 = clamp(vals[n + 3], 0, PALETTE.length - 1);
    cfg.c2 = clamp(vals[n + 4], 0, PALETTE.length - 1);
    cfg.personality = clamp(vals[n + 5], 0, 100);
    cfg.squish = clamp(vals[n + 6], 0, 100);
    cfg.size = clamp(vals[n + 7], 0, 100);
    return cfg;
  } catch { return null; }
}

/* ============================== shape geometry ============================== */

// Each shape returns N normalized outline points (unit scale, centered).
function shapePoints(shapeId, N) {
  const pts = [];
  const push = (x, y) => pts.push({ x, y });
  switch (shapeId) {
    case 'shape_ball':
      for (let i = 0; i < N; i++) { const a = (i / N) * TAU; push(Math.cos(a), Math.sin(a)); }
      break;
    case 'shape_star':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const r = 0.72 + 0.3 * Math.pow(Math.abs(Math.cos(a * 2.5)), 0.6) * Math.sign(Math.cos(a * 5)) * 0.5 + 0.15 * Math.cos(a * 5);
        push(Math.cos(a - TAU / 4) * r, Math.sin(a - TAU / 4) * r);
      }
      break;
    case 'shape_heart':
      for (let i = 0; i < N; i++) {
        const t = (i / N) * TAU;
        const x = 16 * Math.pow(Math.sin(t), 3);
        const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
        push(x / 16, y / 14 + 0.05);
      }
      break;
    case 'shape_cube':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU + TAU / 8;
        const sq = 0.92 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
        const r = lerp(Math.min(sq, 1.3), 1, 0.18); // soften corners
        push(Math.cos(a) * r, Math.sin(a) * r);
      }
      break;
    case 'shape_donut':
      for (let i = 0; i < N; i++) { const a = (i / N) * TAU; const r = 1 + 0.03 * Math.sin(a * 6); push(Math.cos(a) * r, Math.sin(a) * r * 0.92); }
      break;
    case 'shape_ghost':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU - TAU / 4;
        let r = 1;
        const sy = Math.sin(a);
        if (sy > 0.1) r = 0.96 + 0.09 * Math.sin(a * 7); // wavy hem at the bottom
        push(Math.cos(a) * r * 0.92, sy * r);
      }
      break;
    case 'shape_boba':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU + TAU / 8;
        const sq = 0.9 / Math.max(Math.abs(Math.cos(a)) * 1.25, Math.abs(Math.sin(a)) * 0.85);
        const r = lerp(Math.min(sq, 1.45), 1, 0.3);
        push(Math.cos(a) * r * 0.8, Math.sin(a) * r);
      }
      break;
    case 'shape_beignet':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU + TAU / 8;
        const sq = 0.95 / Math.max(Math.abs(Math.cos(a)) * 0.92, Math.abs(Math.sin(a)) * 1.15);
        const r = lerp(Math.min(sq, 1.35), 1, 0.45); // pillowy square
        push(Math.cos(a) * r, Math.sin(a) * r);
      }
      break;
    case 'shape_axolotl':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const r = 1 + 0.05 * Math.sin(a * 2 + 1) - 0.06 * Math.cos(a);
        push(Math.cos(a) * r * 1.02, Math.sin(a) * r * 0.9);
      }
      break;
    case 'shape_crawfish':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const r = 1 + 0.06 * Math.sin(a * 3);
        push(Math.cos(a) * r * 1.08, Math.sin(a) * r * 0.85);
      }
      break;
    case 'shape_gator':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const r = 1 + 0.05 * Math.sin(a * 2);
        push(Math.cos(a) * r * 1.18, Math.sin(a) * r * 0.78);
      }
      break;
    case 'shape_duck':
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        // round body with a slight head bump up-left
        const bump = Math.exp(-Math.pow(((a + TAU - 4.0) % TAU) - Math.PI, 2)) * 0;
        const r = 1 + 0.04 * Math.sin(a * 2) + bump;
        push(Math.cos(a) * r, Math.sin(a) * r * 0.95);
      }
      break;
    case 'shape_blob':
    default: {
      const seed = hashStr(shapeId);
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const r = 1 + 0.07 * Math.sin(a * 3 + seed) + 0.04 * Math.sin(a * 5 + 1.7);
        push(Math.cos(a) * r, Math.sin(a) * r);
      }
    }
  }
  return pts;
}

/* ============================== soft-body physics ============================== */

// Distinct bounce / reform / stretch per body material.
const BODY_PARAMS = {
  body_slime:   { stiff: 0.045, damp: 0.90, neighbor: 0.30, reform: 0.55, bounce: 0.42, maxStretch: 2.3, press: 3.0 },
  body_jello:   { stiff: 0.085, damp: 0.955, neighbor: 0.42, reform: 1.0, bounce: 0.72, maxStretch: 1.7, press: 2.4 },
  body_foam:    { stiff: 0.020, damp: 0.93, neighbor: 0.25, reform: 0.25, bounce: 0.30, maxStretch: 1.5, press: 2.6 },
  body_dough:   { stiff: 0.016, damp: 0.95, neighbor: 0.22, reform: 0.2, bounce: 0.22, maxStretch: 1.9, press: 3.2 },
  body_stress:  { stiff: 0.14,  damp: 0.90, neighbor: 0.55, reform: 1.6, bounce: 0.62, maxStretch: 1.35, press: 1.7 },
  body_balloon: { stiff: 0.07,  damp: 0.985, neighbor: 0.30, reform: 0.9, bounce: 0.80, maxStretch: 2.0, press: 2.8 },
  body_gummy:   { stiff: 0.10,  damp: 0.93, neighbor: 0.5,  reform: 1.2, bounce: 0.55, maxStretch: 1.6, press: 2.0 },
  body_cloud:   { stiff: 0.012, damp: 0.965, neighbor: 0.18, reform: 0.35, bounce: 0.5, maxStretch: 2.1, press: 3.4 },
};

class SoftBody {
  constructor() {
    this.N = 30;
    this.pts = [];
    this.center = { x: 0, y: 0, vx: 0, vy: 0 };
    this.home = { x: 0, y: 0 };
    this.angle = 0; this.spin = 0;
    this.t = 0;
    this.deform = 0;       // 0..1 average deformation (drives face, sound, core)
    this.wasSquishing = false;
    this.shapeId = 'shape_blob';
    this.params = BODY_PARAMS.body_jello;
    this.firm = 1;
    this.baseR = 80;
    this.pinch = 0;        // 0..1 two-finger squeeze amount
    this.pinchAxis = { x: 1, y: 0 };
    this.scatter = 0;      // >0 while reforming after the confetti-pop egg
    this.impact = 0;       // squash flash on wall hits
    this.impactDir = { x: 0, y: 0 };
  }
  configure(cfg, w, h) {
    const sizeScale = lerp(0.65, 1.25, cfg.size / 100);
    this.baseR = Math.min(w, h) * 0.21 * sizeScale;
    if (this.shapeId !== cfg.shape || !this.rest) this.rest = shapePoints(cfg.shape, this.N);
    this.shapeId = cfg.shape;
    this.params = BODY_PARAMS[cfg.body] || BODY_PARAMS.body_jello;
    // squishiness slider: firm squishies are stiffer and dent less
    this.firm = lerp(0.45, 2.1, 1 - cfg.squish / 100);
    if (!this.pts.length || this.pts.length !== this.N) this.reset(w / 2, h / 2);
    this.home.x = w / 2; this.home.y = h / 2;
    this.w = w; this.h = h;
  }
  reset(cx, cy) {
    this.center = { x: cx ?? this.home.x, y: cy ?? this.home.y, vx: 0, vy: 0 };
    this.angle = 0; this.spin = 0; this.pinch = 0; this.scatter = 0;
    this.pts = this.rest.map((r) => ({
      x: this.center.x + r.x * this.baseR, y: this.center.y + r.y * this.baseR,
      vx: 0, vy: 0, heat: 0,
    }));
  }
  burst() { // confetti-pop easter egg: scatter then slowly reform
    this.scatter = 1;
    for (const p of this.pts) {
      const a = rnd(TAU); const v = rnd(6, 16);
      p.vx += Math.cos(a) * v; p.vy += Math.sin(a) * v;
    }
  }
  // returns {radius} current average radius
  avgRadius() {
    let s = 0;
    for (const p of this.pts) s += dist(p.x, p.y, this.center.x, this.center.y);
    return s / this.pts.length;
  }
  topPoint() {
    let best = this.pts[0];
    for (const p of this.pts) if (p.y < best.y) best = p;
    return best;
  }
  step(input, events) {
    // input: { pointers: [{x,y}], grab: {x,y,vx,vy}|null, sleeping, breathe }
    const P = this.params;
    this.t += 1 / 60;
    const stiff = P.stiff * this.firm;
    const c = this.center;

    // --- center motion: grab spring or gentle drift home ---
    if (input.grab) {
      c.vx += (input.grab.x - c.x) * 0.22; c.vy += (input.grab.y - c.y) * 0.22;
      c.vx *= 0.6; c.vy *= 0.6;
    } else {
      c.vx += (this.home.x - c.x) * 0.0012; c.vy += (this.home.y - c.y) * 0.0012;
      c.vx *= 0.985; c.vy *= 0.985;
    }
    c.x += c.vx; c.y += c.vy;

    // --- wall bounces with squash & stretch ---
    const R = this.baseR * 0.9;
    let bounced = 0;
    if (c.x < R) { c.x = R; if (c.vx < -1) bounced = Math.abs(c.vx); c.vx = Math.abs(c.vx) * P.bounce; this.impactDir = { x: 1, y: 0 }; }
    if (c.x > this.w - R) { c.x = this.w - R; if (c.vx > 1) bounced = Math.abs(c.vx); c.vx = -Math.abs(c.vx) * P.bounce; this.impactDir = { x: -1, y: 0 }; }
    if (c.y < R) { c.y = R; if (c.vy < -1) bounced = Math.abs(c.vy); c.vy = Math.abs(c.vy) * P.bounce; this.impactDir = { x: 0, y: 1 }; }
    if (c.y > this.h - R) { c.y = this.h - R; if (c.vy > 1) bounced = Math.abs(c.vy); c.vy = -Math.abs(c.vy) * P.bounce; this.impactDir = { x: 0, y: -1 }; }
    if (bounced > 2) {
      this.impact = clamp(bounced / 18, 0.2, 1);
      events?.onBounce?.(this.impact);
      // squash the side that hit
      for (const p of this.pts) {
        const dot = (p.x - c.x) * -this.impactDir.x + (p.y - c.y) * -this.impactDir.y;
        if (dot > 0) { p.vx += this.impactDir.x * dot * 0.10; p.vy += this.impactDir.y * dot * 0.10; }
      }
    }
    this.impact *= 0.9;

    // --- spin (circle-gesture egg) ---
    this.angle += this.spin; this.spin *= 0.97;

    // breathing: gentle when idle, slow & deep when asleep
    const breathe = input.sleeping
      ? 1 + 0.035 * Math.sin(this.t * 1.6)
      : 1 + (input.breathe ? 0.014 * Math.sin(this.t * 2.2) : 0);

    if (this.scatter > 0) this.scatter = Math.max(0, this.scatter - 0.012);

    // pinch squeeze: compress along axis, bulge perpendicular (volume-ish)
    const pin = this.pinch; const ax = this.pinchAxis;
    const cosA = Math.cos(this.angle), sinA = Math.sin(this.angle);

    let deformSum = 0;
    const reformK = this.scatter > 0 ? stiff * 0.25 : stiff * lerp(0.6, 1.4, P.reform / 1.6);

    for (let i = 0; i < this.N; i++) {
      const p = this.pts[i];
      const r0 = this.rest[i];
      // rotate rest offset, apply breathing + pinch
      let rx = (r0.x * cosA - r0.y * sinA) * this.baseR * breathe;
      let ry = (r0.x * sinA + r0.y * cosA) * this.baseR * breathe;
      if (pin > 0.01) {
        const along = rx * ax.x + ry * ax.y;
        const px = rx - along * ax.x, py = ry - along * ax.y;
        const sq = 1 - 0.55 * pin, bu = 1 + 0.38 * pin;
        rx = along * sq * ax.x + px * bu; ry = along * sq * ax.y + py * bu;
      }
      const tx = c.x + rx, ty = c.y + ry;

      // spring to target
      p.vx += (tx - p.x) * reformK; p.vy += (ty - p.y) * reformK;

      // neighbor springs keep the surface coherent
      const prev = this.pts[(i + this.N - 1) % this.N];
      const next = this.pts[(i + 1) % this.N];
      p.vx += ((prev.x + next.x) / 2 - p.x) * P.neighbor * 0.2;
      p.vy += ((prev.y + next.y) / 2 - p.y) * P.neighbor * 0.2;

      // touch denting: memory-foam style push away from each pointer
      for (const ptr of input.pointers) {
        const dx = p.x - ptr.x, dy = p.y - ptr.y;
        const d = Math.hypot(dx, dy);
        const dentR = this.baseR * 0.95;
        if (d < dentR && d > 0.001) {
          const f = Math.pow(1 - d / dentR, 2) * (P.press / this.firm);
          p.vx += (dx / d) * f; p.vy += (dy / d) * f;
          p.heat = Math.min(1, p.heat + 0.06);
        }
      }
      p.heat *= 0.985;

      p.vx *= P.damp; p.vy *= P.damp;
      p.x += p.vx; p.y += p.vy;

      // stretch limit
      const cdx = p.x - c.x, cdy = p.y - c.y;
      const cd = Math.hypot(cdx, cdy);
      const restLen = Math.hypot(rx, ry) || 1;
      const maxL = restLen * P.maxStretch * (this.scatter > 0 ? 2.5 : 1);
      if (cd > maxL) { p.x = c.x + (cdx / cd) * maxL; p.y = c.y + (cdy / cd) * maxL; }
      deformSum += Math.abs(cd - restLen) / restLen;
    }

    const rawDeform = deformSum / this.N;
    this.deform = lerp(this.deform, clamp(rawDeform * 1.6, 0, 1), 0.3);

    // squish event detection (hysteresis so one squeeze = one squish;
    // releasing re-arms it so rapid squeezing racks up the counter)
    const touching = input.pointers.length > 0;
    if (!this.wasSquishing && this.deform > 0.13 && touching) {
      this.wasSquishing = true;
      events?.onSquish?.(this.deform);
    } else if (this.wasSquishing && (this.deform < 0.06 || !touching)) {
      this.wasSquishing = false;
    }
  }
}

/* ============================== particles ============================== */

class Particles {
  constructor() { this.arr = []; }
  spawn(type, x, y, n = 6, opts = {}) {
    for (let i = 0; i < n; i++) {
      const a = opts.angle != null ? opts.angle + rnd(-0.5, 0.5) : rnd(TAU);
      const sp = rnd(opts.speed ?? 2, (opts.speed ?? 2) * 2.2);
      this.arr.push({
        type, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (opts.up ?? 0),
        life: 1, decay: rnd(0.01, 0.025) * (opts.slow ? 0.5 : 1),
        size: rnd(3, 8) * (opts.size ?? 1), rot: rnd(TAU), vr: rnd(-0.2, 0.2),
        color: opts.color || `hsl(${rnd(360)|0},85%,70%)`,
      });
    }
    if (this.arr.length > 320) this.arr.splice(0, this.arr.length - 320);
  }
  step() {
    for (const p of this.arr) {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      if (p.type === 'bubble' || p.type === 'zzz') p.vy -= 0.06; else p.vy += 0.08;
      p.vx *= 0.98; p.vy *= 0.98; p.life -= p.decay;
    }
    this.arr = this.arr.filter((p) => p.life > 0);
  }
  draw(ctx) {
    for (const p of this.arr) {
      ctx.save();
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      switch (p.type) {
        case 'sparkle': {
          ctx.beginPath();
          for (let i = 0; i < 4; i++) {
            const a = (i / 4) * TAU;
            ctx.lineTo(Math.cos(a) * p.size, Math.sin(a) * p.size);
            ctx.lineTo(Math.cos(a + TAU / 8) * p.size * 0.35, Math.sin(a + TAU / 8) * p.size * 0.35);
          }
          ctx.closePath(); ctx.fill();
          break;
        }
        case 'bubble':
          ctx.strokeStyle = p.color; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(0, 0, p.size * 0.7, 0, TAU); ctx.stroke();
          break;
        case 'confetti':
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
          break;
        case 'heart': {
          const s = p.size / 2;
          ctx.beginPath();
          ctx.moveTo(0, s);
          ctx.bezierCurveTo(-s * 1.6, -s * 0.4, -s * 0.6, -s * 1.5, 0, -s * 0.4);
          ctx.bezierCurveTo(s * 0.6, -s * 1.5, s * 1.6, -s * 0.4, 0, s);
          ctx.fill();
          break;
        }
        case 'zzz':
          ctx.font = `bold ${(p.size * 2.4) | 0}px ui-rounded, system-ui`;
          ctx.fillText('z', 0, 0);
          break;
        default:
          ctx.beginPath(); ctx.arc(0, 0, p.size * 0.5, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}

/* ============================== drawing ============================== */

function blobPath(ctx, pts) {
  const n = pts.length;
  ctx.beginPath();
  let mx = (pts[n - 1].x + pts[0].x) / 2, my = (pts[n - 1].y + pts[0].y) / 2;
  ctx.moveTo(mx, my);
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
  }
  ctx.closePath();
}

function baseFill(ctx, body, cfg, fx) {
  const c = body.center, r = body.avgRadius();
  let c1 = PALETTE[cfg.c1], c2 = PALETTE[cfg.c2];
  if (cfg.colorMode === 'mood') c1 = hueShift(c1, fx.mood * 140);            // shifts with play intensity
  if (cfg.colorMode === 'chameleon') { const d = (fx.t * 24) % 360; c1 = hueShift(c1, d); c2 = hueShift(c2, d); }
  if (cfg.skin === 'skin_iridescent') c1 = hueShift(c1, body.deform * 160 + Math.sin(fx.t) * 18);
  if (cfg.skin === 'skin_rainbow' || cfg.skin === 'skin_prism') c1 = { h: (fx.t * 60) % 360, s: 85, l: 72 };
  if (fx.golden) c1 = { h: 47, s: 95, l: 62 };

  switch (cfg.colorMode) {
    case 'gradient':
    case 'chameleon': {
      const g = ctx.createLinearGradient(c.x - r, c.y - r, c.x + r, c.y + r);
      g.addColorStop(0, hsl(c1)); g.addColorStop(1, hsl(cfg.colorMode === 'chameleon' ? c2 : c2));
      return g;
    }
    case 'heat': return hsl({ ...c1, s: c1.s * 0.5, l: c1.l * 0.85 });
    default: return hsl(c1);
  }
}

function drawCore(ctx, body, cfg, fx, alpha) {
  const c = body.center, r = body.avgRadius();
  const t = fx.t;
  ctx.save();
  ctx.globalAlpha = alpha;
  const rngStatic = mulberry32(hashStr(cfg.core + 'core'));
  const scatter = (i, m = 1) => {
    const a = rngStatic() * TAU, d = Math.sqrt(rngStatic()) * r * 0.8 * m;
    return { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d, s: rngStatic() };
  };
  switch (cfg.core) {
    case 'core_glitter':
    case 'core_sparkle': {
      const n = cfg.core === 'core_glitter' ? 26 : 40;
      for (let i = 0; i < n; i++) {
        const p = scatter(i);
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 3 + p.s * 20));
        ctx.fillStyle = `hsla(${(p.s * 360) | 0},90%,80%,${tw})`;
        const s = (cfg.core === 'core_glitter' ? 3.2 : 1.8) * (0.5 + p.s);
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
      break;
    }
    case 'core_bubbles': {
      for (let i = 0; i < 12; i++) {
        const p = scatter(i);
        const y = p.y - ((t * 14 * (0.5 + p.s) + p.s * 200) % (r * 1.6)) + r * 0.8;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p.x, y, 3 + p.s * 6, 0, TAU); ctx.stroke();
      }
      break;
    }
    case 'core_lava': {
      for (let i = 0; i < 5; i++) {
        const a = t * 0.5 + i * 2.2;
        const x = c.x + Math.cos(a) * r * 0.4, y = c.y + Math.sin(a * 0.8 + i) * r * 0.45;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.4);
        g.addColorStop(0, 'rgba(255,90,40,0.8)'); g.addColorStop(1, 'rgba(255,160,40,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 0.4, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'core_galaxy':
    case 'core_nebula': {
      ctx.fillStyle = cfg.core === 'core_galaxy' ? 'rgba(20,12,60,0.55)' : 'rgba(60,10,70,0.45)';
      ctx.beginPath(); ctx.arc(c.x, c.y, r * 1.2, 0, TAU); ctx.fill();
      for (let i = 0; i < 30; i++) {
        const p = scatter(i);
        const a = Math.atan2(p.y - c.y, p.x - c.x) + t * 0.15;
        const d = dist(p.x, p.y, c.x, c.y);
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 2 + i));
        ctx.fillStyle = cfg.core === 'core_galaxy'
          ? `rgba(255,255,255,${tw})` : `hsla(${(280 + i * 6) % 360},90%,75%,${tw})`;
        ctx.beginPath(); ctx.arc(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 1 + p.s * 2, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'core_fish': {
      for (let i = 0; i < 3; i++) {
        const a = t * (0.6 + i * 0.15) + i * 2.1;
        const x = c.x + Math.cos(a) * r * 0.5, y = c.y + Math.sin(a) * r * 0.4;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a + TAU / 4);
        ctx.fillStyle = ['#ff9d5c', '#5cc8ff', '#ffd75c'][i];
        ctx.beginPath(); ctx.ellipse(0, 0, 8, 4.5, 0, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(-14, -4); ctx.lineTo(-14, 4); ctx.fill();
        ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(4, -1, 1.2, 0, TAU); ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'core_fireflies': {
      for (let i = 0; i < 9; i++) {
        const p = scatter(i);
        const x = p.x + Math.sin(t * 1.3 + i * 2) * 12, y = p.y + Math.cos(t * 1.1 + i) * 10;
        const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * 2.5 + i * 1.7));
        const g = ctx.createRadialGradient(x, y, 0, x, y, 8);
        g.addColorStop(0, `rgba(220,255,120,${tw})`); g.addColorStop(1, 'rgba(220,255,120,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 8, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'core_pearl': {
      const g = ctx.createRadialGradient(c.x - r * 0.2, c.y - r * 0.2, 0, c.x, c.y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.7)');
      g.addColorStop(0.5, `hsla(${(t * 40) % 360},60%,85%,0.35)`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill();
      break;
    }
    case 'core_gold': {
      for (let i = 0; i < 22; i++) {
        const p = scatter(i);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(t * (0.5 + p.s) + p.s * 9);
        ctx.fillStyle = `hsla(46,95%,${55 + p.s * 25}%,0.9)`;
        ctx.fillRect(-2.6, -1.4, 5.2, 2.8);
        ctx.restore();
      }
      break;
    }
    default: break;
  }
  // midnight easter egg: stars drift inside the squishy
  if (fx.night) {
    for (let i = 0; i < 16; i++) {
      const p = scatter(i, 0.95);
      const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * 1.8 + i * 2.3));
      ctx.fillStyle = `rgba(255,255,230,${tw})`;
      ctx.beginPath(); ctx.arc(p.x, p.y + Math.sin(t + i) * 4, 1.4, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
}

function drawSkinOverlay(ctx, body, cfg, fx) {
  const c = body.center, r = body.avgRadius();
  switch (cfg.skin) {
    case 'skin_glossy': {
      const g = ctx.createRadialGradient(c.x - r * 0.35, c.y - r * 0.45, 0, c.x - r * 0.35, c.y - r * 0.45, r * 0.6);
      g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(c.x - r * 1.5, c.y - r * 1.5, r * 3, r * 3);
      break;
    }
    case 'skin_metallic': {
      const g = ctx.createLinearGradient(c.x - r, c.y - r, c.x + r, c.y + r);
      g.addColorStop(0, 'rgba(255,255,255,0.45)'); g.addColorStop(0.35, 'rgba(120,120,140,0.25)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.5)'); g.addColorStop(0.7, 'rgba(90,90,110,0.3)');
      g.addColorStop(1, 'rgba(255,255,255,0.35)');
      ctx.fillStyle = g; ctx.fillRect(c.x - r * 1.5, c.y - r * 1.5, r * 3, r * 3);
      break;
    }
    case 'skin_holo':
    case 'skin_prism': {
      const off = (fx.t * 80) % (r * 2);
      const g = ctx.createLinearGradient(c.x - r + off, c.y - r, c.x + r + off - r, c.y + r);
      ['#ff5d5d', '#ffd25d', '#7dff5d', '#5dd2ff', '#b75dff'].forEach((col, i, a) =>
        g.addColorStop(i / (a.length - 1), col));
      ctx.globalAlpha = cfg.skin === 'skin_prism' ? 0.4 : 0.25;
      ctx.fillStyle = g; ctx.fillRect(c.x - r * 1.5, c.y - r * 1.5, r * 3, r * 3);
      ctx.globalAlpha = 1;
      // sparkle flecks
      const rng = mulberry32(hashStr('holo'));
      for (let i = 0; i < 14; i++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * r * 0.85;
        const tw = Math.abs(Math.sin(fx.t * 4 + i * 1.9));
        ctx.fillStyle = `rgba(255,255,255,${tw * 0.8})`;
        ctx.beginPath(); ctx.arc(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 1.5, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'skin_iridescent': {
      const g = ctx.createLinearGradient(c.x - r, c.y, c.x + r, c.y);
      const h0 = (body.deform * 300 + fx.t * 30) % 360;
      g.addColorStop(0, `hsla(${h0},80%,75%,0.3)`);
      g.addColorStop(1, `hsla(${(h0 + 90) % 360},80%,75%,0.3)`);
      ctx.fillStyle = g; ctx.fillRect(c.x - r * 1.5, c.y - r * 1.5, r * 3, r * 3);
      break;
    }
    case 'skin_rainbow': {
      const g = ctx.createLinearGradient(c.x - r, c.y - r, c.x + r, c.y + r);
      for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsla(${(i * 60 + fx.t * 50) % 360},90%,70%,0.45)`);
      ctx.fillStyle = g; ctx.fillRect(c.x - r * 1.5, c.y - r * 1.5, r * 3, r * 3);
      break;
    }
    default: break; // matte / translucent need no overlay
  }
  // heat map color mode: glow where touched
  if (cfg.colorMode === 'heat') {
    for (const p of body.pts) {
      if (p.heat > 0.05) {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 26);
        g.addColorStop(0, `hsla(${20 + (1 - p.heat) * 40},95%,60%,${p.heat * 0.75})`);
        g.addColorStop(1, 'rgba(255,80,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, TAU); ctx.fill();
      }
    }
  }
  // marble swirl
  if (cfg.colorMode === 'marble') {
    const c2 = PALETTE[cfg.c2];
    ctx.strokeStyle = hsl(c2, 0, 0.65); ctx.lineWidth = r * 0.13; ctx.lineCap = 'round';
    for (let s = 0; s < 3; s++) {
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const tt = i / 20;
        const a = tt * TAU * 0.9 + s * 2.1 + body.angle;
        const d = r * (0.15 + tt * 0.62);
        const x = c.x + Math.cos(a) * d, y = c.y + Math.sin(a) * d * 0.85;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
  }
}

function drawShapeExtras(ctx, body, cfg, dark) {
  const c = body.center, r = body.avgRadius();
  ctx.save();
  ctx.translate(c.x, c.y); ctx.rotate(body.angle);
  switch (cfg.shape) {
    case 'shape_donut': { // hole + icing drips
      ctx.fillStyle = dark ? '#1c1830' : '#fff';
      ctx.beginPath(); ctx.arc(0, r * 0.06, r * 0.3, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, r * 0.06, r * 0.3, 0, TAU); ctx.stroke();
      break;
    }
    case 'shape_boba': { // straw + pearls
      ctx.fillStyle = 'rgba(80,50,40,0.85)';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.4, r * 0.55 + Math.sin(a) * r * 0.12, r * 0.09, 0, TAU); ctx.fill();
      }
      ctx.save(); ctx.rotate(0.18);
      ctx.fillStyle = '#ff8fb6'; ctx.fillRect(-r * 0.08, -r * 1.25, r * 0.16, r * 0.75);
      ctx.restore();
      break;
    }
    case 'shape_axolotl': { // frilly gills
      ctx.fillStyle = 'rgba(255,120,150,0.9)';
      for (const side of [-1, 1]) {
        for (let i = -1; i <= 1; i++) {
          const a = side * (0.45 + i * 0.28) - TAU / 4 * 0;
          const bx = Math.cos(a - TAU / 4) * r * 1.0 * side * 0 + side * r * 0.92;
          const by = -r * 0.35 + i * r * 0.22;
          ctx.beginPath(); ctx.ellipse(bx, by, r * 0.18, r * 0.07, side * (0.4 + i * 0.2), 0, TAU); ctx.fill();
        }
      }
      break;
    }
    case 'shape_crawfish': { // little claws
      ctx.fillStyle = 'rgba(200,60,50,0.9)';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * r * 1.0, -r * 0.5, r * 0.22, r * 0.14, side * 0.6, 0, TAU); ctx.fill();
        ctx.beginPath();
        ctx.ellipse(side * r * 1.12, -r * 0.62, r * 0.1, r * 0.07, side * 0.9, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'shape_gator': { // snout bumps + tail nub
      ctx.fillStyle = 'rgba(60,120,70,0.8)';
      ctx.beginPath(); ctx.ellipse(-r * 0.45, -r * 0.72, r * 0.12, r * 0.1, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(r * 0.45, -r * 0.72, r * 0.12, r * 0.1, 0, 0, TAU); ctx.fill();
      break;
    }
    case 'shape_duck': { // beak + wing
      ctx.fillStyle = '#ff9d2e';
      ctx.beginPath();
      ctx.ellipse(0, r * 0.18, r * 0.3, r * 0.14, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.ellipse(r * 0.45, r * 0.3, r * 0.28, r * 0.18, -0.5, 0, TAU); ctx.fill();
      break;
    }
    case 'shape_beignet': { // powdered sugar dots
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      const rng = mulberry32(7);
      for (let i = 0; i < 18; i++) {
        const x = (rng() - 0.5) * r * 1.5, y = (rng() - 0.5) * r * 1.3;
        ctx.beginPath(); ctx.arc(x, y, 1.5 + rng() * 2, 0, TAU); ctx.fill();
      }
      break;
    }
    case 'shape_ghost': { // wispy underglow
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.ellipse(0, r * 0.6, r * 0.6, r * 0.18, 0, 0, TAU); ctx.fill();
      break;
    }
    default: break;
  }
  ctx.restore();
}

function drawFace(ctx, body, cfg, fx) {
  const c = body.center, r = body.avgRadius();
  const squint = clamp(body.deform * 2.4, 0, 1);
  const s = r / 80; // face scale
  const lookX = fx.look.x * 6 * s, lookY = fx.look.y * 4 * s;
  const ex = 26 * s, ey = -12 * s; // eye offsets
  const dark = '#3a3450';

  ctx.save();
  ctx.translate(c.x, c.y + body.deform * 4);

  // cheeks puff when squeezed
  if (cfg.blush || squint > 0.3) {
    const puff = 1 + squint * 0.8;
    ctx.fillStyle = `rgba(255,120,150,${0.25 + squint * 0.3})`;
    ctx.beginPath(); ctx.ellipse(-ex * 1.5, 8 * s, 10 * s * puff, 6 * s * puff, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(ex * 1.5, 8 * s, 10 * s * puff, 6 * s * puff, 0, 0, TAU); ctx.fill();
  }

  const drawEye = (sx) => {
    const x = sx * ex + lookX, y = ey + lookY;
    if (fx.sleeping) {
      ctx.strokeStyle = dark; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y + 2 * s, 7 * s, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      return;
    }
    if (fx.dizzy) { // spiral eyes
      ctx.strokeStyle = dark; ctx.lineWidth = 2.2 * s; ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 30; i++) {
        const a = (i / 30) * TAU * 2 + fx.t * 7 * sx;
        const d = (i / 30) * 8 * s;
        const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.stroke();
      return;
    }
    const lid = Math.max(squint, fx.blink); // 0 open → 1 closed
    const open = 1 - lid * 0.92;
    switch (cfg.eyes) {
      case 'eyes_happy':
        ctx.strokeStyle = dark; ctx.lineWidth = 3.4 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(x, y + 4 * s, 7 * s, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
        break;
      case 'eyes_sparkle':
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.ellipse(x, y, 7 * s, 8.5 * s * open, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x - 2 * s, y - 2.5 * s * open, 2.6 * s, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(x + 2.5 * s, y + 2 * s * open, 1.4 * s, 0, TAU); ctx.fill();
        break;
      case 'eyes_sleepy':
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.ellipse(x, y + 2 * s, 6.5 * s, 4 * s * open, 0, 0, Math.PI); ctx.fill();
        ctx.strokeStyle = dark; ctx.lineWidth = 2.4 * s;
        ctx.beginPath(); ctx.moveTo(x - 7 * s, y); ctx.lineTo(x + 7 * s, y); ctx.stroke();
        break;
      case 'eyes_anime':
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.ellipse(x, y, 8 * s, 11 * s * open, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = `hsl(${(cfg.c1 * 22.5) | 0},70%,55%)`;
        ctx.beginPath(); ctx.ellipse(x, y + 2 * s, 5.5 * s, 7 * s * open, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x - 2.5 * s, y - 3 * s * open, 3 * s, 0, TAU); ctx.fill();
        break;
      case 'eyes_hearts': {
        ctx.fillStyle = '#ff4d8d';
        const hs = 6.5 * s * (0.7 + 0.3 * Math.abs(Math.sin(fx.t * 4)));
        ctx.save(); ctx.translate(x, y); ctx.scale(1, open);
        ctx.beginPath();
        ctx.moveTo(0, hs);
        ctx.bezierCurveTo(-hs * 1.7, -hs * 0.4, -hs * 0.7, -hs * 1.6, 0, -hs * 0.4);
        ctx.bezierCurveTo(hs * 0.7, -hs * 1.6, hs * 1.7, -hs * 0.4, 0, hs);
        ctx.fill(); ctx.restore();
        break;
      }
      case 'eyes_dot':
      default:
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.ellipse(x, y, 5.5 * s, 6.5 * s * open, 0, 0, TAU); ctx.fill();
        if (open > 0.4) {
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(x - 1.6 * s, y - 2 * s, 1.8 * s, 0, TAU); ctx.fill();
        }
    }
  };
  drawEye(-1); drawEye(1);

  // eyebrows (style 0 = none)
  if (cfg.brow > 0 && !fx.sleeping) {
    ctx.strokeStyle = dark; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
    const by = ey - 14 * s;
    for (const sx of [-1, 1]) {
      const x = sx * ex + lookX;
      ctx.beginPath();
      if (cfg.brow === 1) { ctx.moveTo(x - 6 * s, by); ctx.lineTo(x + 6 * s, by); }
      else if (cfg.brow === 2) { ctx.moveTo(x - 6 * s, by + sx * 3 * s); ctx.lineTo(x + 6 * s, by - sx * 3 * s); } // determined
      else { ctx.arc(x, by + 3 * s, 6 * s, Math.PI * 1.15, Math.PI * 1.85); } // worried
      ctx.stroke();
    }
  }

  // mouth
  const my = 16 * s + lookY * 0.5;
  ctx.strokeStyle = dark; ctx.fillStyle = dark; ctx.lineWidth = 3.2 * s; ctx.lineCap = 'round';
  const openAmt = fx.yawn ? 1 : clamp(squint * 1.4, 0, 1);
  if (fx.sleeping) {
    ctx.beginPath(); ctx.ellipse(0, my, 4 * s, 5 * s, 0, 0, TAU); ctx.stroke();
  } else if (openAmt > 0.45 || cfg.mouth === 'mouth_open') {
    const oa = Math.max(openAmt, cfg.mouth === 'mouth_open' ? 0.55 : 0);
    ctx.beginPath(); ctx.ellipse(0, my + 2 * s, 8 * s * (0.6 + oa * 0.5), 9 * s * oa + 2 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ff8da6';
    ctx.beginPath(); ctx.ellipse(0, my + 5 * s, 5 * s * (0.6 + oa * 0.4), 4 * s * oa, 0, 0, TAU); ctx.fill();
  } else {
    switch (cfg.mouth) {
      case 'mouth_cat':
        ctx.beginPath();
        ctx.arc(-4 * s, my, 4.5 * s, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.arc(4 * s, my, 4.5 * s, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();
        break;
      case 'mouth_blep':
        ctx.beginPath(); ctx.moveTo(-7 * s, my); ctx.lineTo(7 * s, my); ctx.stroke();
        ctx.fillStyle = '#ff8da6';
        ctx.beginPath(); ctx.ellipse(2 * s, my + 5 * s, 4.5 * s, 5.5 * s, 0, 0, TAU); ctx.fill();
        break;
      case 'mouth_smile':
      default:
        ctx.beginPath(); ctx.arc(0, my - 3 * s, 9 * s, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    }
  }
  ctx.restore();
}

function drawAccessory(ctx, body, cfg, fx) {
  if (cfg.acc === 'acc_none') return;
  const c = body.center, r = body.avgRadius();
  const top = body.topPoint();
  const tilt = Math.atan2(top.x - c.x, -(top.y - c.y)) * 0.5;
  const s = r / 80;
  ctx.save();

  if (cfg.acc === 'acc_sunglasses') {
    ctx.translate(c.x, c.y - 10 * s);
    ctx.fillStyle = '#222'; ctx.strokeStyle = '#222'; ctx.lineWidth = 3 * s;
    ctx.beginPath(); ctx.moveTo(-44 * s, -4 * s); ctx.lineTo(44 * s, -4 * s); ctx.stroke();
    for (const sx of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(sx * 24 * s, 0, 15 * s, 12 * s, 0, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.beginPath(); ctx.ellipse(-28 * s, -3 * s, 5 * s, 3 * s, -0.5, 0, TAU); ctx.fill();
  } else if (cfg.acc === 'acc_beads') {
    ctx.translate(c.x, c.y + r * 0.55);
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.15 + (i / 8) * 0.7);
      ctx.fillStyle = ['#a55cf6', '#4cc56f', '#f3b93c'][i % 3];
      ctx.beginPath(); ctx.arc(-Math.cos(a) * r * 0.75, Math.sin(a) * r * 0.35, 5.5 * s, 0, TAU); ctx.fill();
    }
  } else {
    // hat-style accessories anchor to the topmost surface point so they wobble
    ctx.translate(top.x, top.y); ctx.rotate(tilt);
    switch (cfg.acc) {
      case 'acc_bow':
        ctx.fillStyle = '#ff6fa5';
        for (const sx of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(sx * 26 * s, -22 * s, sx * 30 * s, -4 * s);
          ctx.quadraticCurveTo(sx * 26 * s, 8 * s, 0, 0);
          ctx.fill();
        }
        ctx.fillStyle = '#e8488a';
        ctx.beginPath(); ctx.arc(0, -2 * s, 7 * s, 0, TAU); ctx.fill();
        break;
      case 'acc_cap':
        ctx.fillStyle = '#4e8ef7';
        ctx.beginPath(); ctx.arc(0, -2 * s, 24 * s, Math.PI, 0); ctx.fill();
        ctx.beginPath(); ctx.ellipse(20 * s, -2 * s, 18 * s, 5 * s, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#3a6fd0';
        ctx.beginPath(); ctx.arc(0, -26 * s + 2 * s, 5 * s, 0, TAU); ctx.fill();
        break;
      case 'acc_tophat':
        ctx.fillStyle = '#33304a';
        ctx.beginPath(); ctx.ellipse(0, -2 * s, 30 * s, 7 * s, 0, 0, TAU); ctx.fill();
        ctx.fillRect(-18 * s, -40 * s, 36 * s, 38 * s);
        ctx.fillStyle = '#ff6fa5'; ctx.fillRect(-18 * s, -14 * s, 36 * s, 7 * s);
        break;
      case 'acc_flower':
        ctx.translate(12 * s, -4 * s);
        ctx.fillStyle = '#ffd75c';
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * TAU + fx.t * 0.5;
          ctx.fillStyle = '#ff9fc7';
          ctx.beginPath(); ctx.ellipse(Math.cos(a) * 9 * s, Math.sin(a) * 9 * s, 7 * s, 5 * s, a, 0, TAU); ctx.fill();
        }
        ctx.fillStyle = '#ffd75c';
        ctx.beginPath(); ctx.arc(0, 0, 6 * s, 0, TAU); ctx.fill();
        break;
      case 'acc_chef':
        ctx.fillStyle = '#fff';
        ctx.fillRect(-20 * s, -26 * s, 40 * s, 22 * s);
        for (const dx of [-14, 0, 14]) {
          ctx.beginPath(); ctx.arc(dx * s, -28 * s, 12 * s, 0, TAU); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.1)'; ctx.lineWidth = 2;
        ctx.strokeRect(-20 * s, -10 * s, 40 * s, 6 * s);
        break;
      case 'acc_antenna': {
        const wob = Math.sin(fx.t * 6) * 8 * s * (1 + body.deform * 3);
        ctx.strokeStyle = '#888'; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(wob * 0.5, -20 * s, wob, -36 * s); ctx.stroke();
        ctx.fillStyle = '#ff5d5d';
        ctx.beginPath(); ctx.arc(wob, -40 * s, 7 * s, 0, TAU); ctx.fill();
        break;
      }
      case 'acc_halo':
        ctx.strokeStyle = '#ffd75c'; ctx.lineWidth = 5 * s;
        ctx.save(); ctx.translate(0, -18 * s - Math.sin(fx.t * 2) * 3 * s);
        ctx.beginPath(); ctx.ellipse(0, 0, 26 * s, 8 * s, 0, 0, TAU); ctx.stroke();
        ctx.restore();
        break;
      case 'acc_crown':
        ctx.fillStyle = '#ffcf3e';
        ctx.beginPath();
        ctx.moveTo(-22 * s, 0); ctx.lineTo(-22 * s, -20 * s); ctx.lineTo(-11 * s, -8 * s);
        ctx.lineTo(0, -24 * s); ctx.lineTo(11 * s, -8 * s); ctx.lineTo(22 * s, -20 * s); ctx.lineTo(22 * s, 0);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ff5d8d';
        ctx.beginPath(); ctx.arc(0, -5 * s, 4 * s, 0, TAU); ctx.fill();
        break;
      case 'acc_wings':
        ctx.restore(); ctx.save();
        ctx.translate(c.x, c.y);
        const flap = Math.sin(fx.t * 3) * 0.2;
        for (const sx of [-1, 1]) {
          ctx.save(); ctx.rotate(sx * flap);
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.beginPath();
          ctx.moveTo(sx * r * 0.8, -r * 0.1);
          ctx.quadraticCurveTo(sx * r * 1.7, -r * 0.9, sx * r * 1.5, -r * 0.1);
          ctx.quadraticCurveTo(sx * r * 1.45, r * 0.25, sx * r * 0.8, r * 0.15);
          ctx.fill();
          ctx.restore();
        }
        break;
      default: break;
    }
  }
  ctx.restore();
}

function drawFlair(ctx, body, fx) {
  const c = body.center, r = body.avgRadius();
  if (fx.level >= 10) { // aura
    const g = ctx.createRadialGradient(c.x, c.y, r * 0.9, c.x, c.y, r * 1.45);
    const hue = (fx.t * 40) % 360;
    g.addColorStop(0, `hsla(${hue},90%,70%,0)`);
    g.addColorStop(0.6, `hsla(${hue},90%,70%,${0.18 + 0.06 * Math.sin(fx.t * 3)})`);
    g.addColorStop(1, 'hsla(0,0%,100%,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c.x, c.y, r * 1.5, 0, TAU); ctx.fill();
  }
  if (fx.golden) {
    const g = ctx.createRadialGradient(c.x, c.y, r * 0.6, c.x, c.y, r * 1.7);
    g.addColorStop(0, 'rgba(255,210,80,0)');
    g.addColorStop(0.7, `rgba(255,200,60,${0.25 + 0.1 * Math.sin(fx.t * 6)})`);
    g.addColorStop(1, 'rgba(255,200,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c.x, c.y, r * 1.7, 0, TAU); ctx.fill();
  }
  if (fx.level >= 20) { // mini crown badge above (separate from acc_crown)
    const top = body.topPoint();
    ctx.save(); ctx.translate(top.x, top.y - 14); ctx.scale(0.5, 0.5);
    ctx.fillStyle = '#ffcf3e';
    ctx.beginPath();
    ctx.moveTo(-16, 8); ctx.lineTo(-16, -8); ctx.lineTo(-8, 0); ctx.lineTo(0, -12);
    ctx.lineTo(8, 0); ctx.lineTo(16, -8); ctx.lineTo(16, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

// Master scene draw — called every frame from the Play tab's rAF loop.
function drawSquishy(ctx, body, cfg, fx, particles) {
  const c = body.center, r = body.avgRadius();

  // soft drop shadow
  ctx.fillStyle = fx.dark ? 'rgba(0,0,0,0.35)' : 'rgba(120,90,160,0.15)';
  ctx.beginPath();
  ctx.ellipse(c.x, Math.min(c.y + r * 1.15, fx.h - 8), r * 0.75 * (1 + body.deform * 0.4), r * 0.16, 0, 0, TAU);
  ctx.fill();

  blobPath(ctx, body.pts);
  ctx.save();
  const translucent = cfg.skin === 'skin_translucent';
  ctx.globalAlpha = translucent ? 0.62 : 1;
  ctx.fillStyle = baseFill(ctx, body, cfg, fx);
  ctx.fill();
  ctx.globalAlpha = 1;

  // clip to the body for core + skin effects
  ctx.clip();
  // core shows through more when translucent or stretched thin
  const coreAlpha = clamp((translucent ? 0.85 : 0.45) + body.deform * 0.8, 0, 1);
  drawCore(ctx, body, cfg, fx, coreAlpha);
  drawSkinOverlay(ctx, body, cfg, fx);
  // inner rim light for squishy depth
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 5;
  blobPath(ctx, body.pts);
  ctx.stroke();
  ctx.restore();

  // outline
  blobPath(ctx, body.pts);
  ctx.strokeStyle = fx.dark ? 'rgba(255,255,255,0.25)' : 'rgba(80,60,120,0.25)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  drawShapeExtras(ctx, body, cfg, fx.dark);
  drawFace(ctx, body, cfg, fx);
  drawAccessory(ctx, body, cfg, fx);
  drawFlair(ctx, body, fx);
  particles.draw(ctx);
}

/* ============================== Play tab ============================== */

function PlayView({ cfg, dark, level, xp, lifeSquish, onMetric, onEgg, care, onCareWake, toast }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const bodyRef = useRef(null);
  const partsRef = useRef(new Particles());
  const stateRef = useRef(null);
  const propsRef = useRef({});
  propsRef.current = { cfg, dark, level, onMetric, onEgg, care, onCareWake, toast };

  if (!bodyRef.current) bodyRef.current = new SoftBody();
  if (!stateRef.current) {
    stateRef.current = {
      pointers: new Map(), grab: null, grabVel: { x: 0, y: 0 },
      lastInteract: performance.now(), sleeping: false, careAsleep: !!care,
      dizzyUntil: 0, shakeAcc: 0, lastVxSign: 0, flips: 0, flipWindow: 0,
      blink: 0, blinkAt: performance.now() + 2000, look: { x: 0, y: 0 }, lookTarget: { x: 0, y: 0 },
      lookAt: 0, yawnUntil: 0, yawnAt: performance.now() + 40000,
      combo: 0, lastSquishAt: 0, goldenUntil: 0,
      holdStart: 0, circleAcc: 0, lastAngle: null,
      pinchD0: 0, pinchCounted: false,
      tapBuf: [], cornerTaps: [], zzzAt: 0, stretchAcc: 0, moodAcc: 0,
    };
  }

  const wake = useCallback(() => {
    const st = stateRef.current;
    st.lastInteract = performance.now();
    if (st.sleeping || st.careAsleep) {
      st.sleeping = false;
      if (st.careAsleep) { // gentle care mechanic: happy burst on return
        st.careAsleep = false;
        const b = bodyRef.current;
        partsRef.current.spawn('heart', b.center.x, b.center.y - b.baseR, 14, { speed: 3, up: 2, color: '#ff6fa5' });
        audio.yay(); haptic([20, 40, 20]);
        propsRef.current.onCareWake?.();
      }
    }
  }, []);

  // --- pointer handling: Pointer Events cover touch + mouse, incl. multi-touch ---
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const down = (e) => {
      e.preventDefault();
      cv.setPointerCapture?.(e.pointerId);
      audio.ensure();
      const p = pos(e);
      const st = stateRef.current;
      const b = bodyRef.current;
      const now = performance.now();
      wake();
      st.pointers.set(e.pointerId, { ...p, lx: p.x, ly: p.y, vx: 0, vy: 0, t0: now, sx: p.x, sy: p.y, moved: 0 });

      // corner egg: 5 quick taps in the top-left corner → Rainbow skin
      if (p.x < 70 && p.y < 70) {
        st.cornerTaps = st.cornerTaps.filter((t) => now - t < 2500);
        st.cornerTaps.push(now);
        if (st.cornerTaps.length >= 5) { st.cornerTaps = []; propsRef.current.onEgg('rainbow'); }
      }

      const dInside = dist(p.x, p.y, b.center.x, b.center.y);
      if (st.pointers.size === 1 && dInside < b.baseR * 1.15) {
        st.grab = e.pointerId;
        st.grabVel = { x: 0, y: 0 };
        st.holdStart = now;
        st.circleAcc = 0; st.lastAngle = null;
      }
      if (st.pointers.size === 2) {
        const [a, bb] = [...st.pointers.values()];
        st.pinchD0 = dist(a.x, a.y, bb.x, bb.y);
        st.pinchCounted = false;
        st.grab = null; // two fingers = squeeze, not drag
      }
    };

    const move = (e) => {
      const st = stateRef.current;
      const pt = st.pointers.get(e.pointerId);
      if (!pt) return;
      e.preventDefault();
      const p = pos(e);
      pt.vx = lerp(pt.vx, p.x - pt.lx, 0.5); pt.vy = lerp(pt.vy, p.y - pt.ly, 0.5);
      pt.moved += dist(p.x, p.y, pt.lx, pt.ly);
      pt.lx = pt.x; pt.ly = pt.y; pt.x = p.x; pt.y = p.y;
      wake();

      const b = bodyRef.current;
      if (st.grab === e.pointerId) {
        st.grabVel = { x: pt.vx, y: pt.vy };
        // shake → dizzy: rapid horizontal direction flips
        const sign = pt.vx > 4 ? 1 : pt.vx < -4 ? -1 : 0;
        const now = performance.now();
        if (sign && sign !== st.lastVxSign && Math.abs(pt.vx) > 7) {
          if (now - st.flipWindow > 1400) { st.flips = 0; st.flipWindow = now; }
          st.flips++; st.lastVxSign = sign;
          if (st.flips >= 5) { st.dizzyUntil = now + 3500; st.flips = 0; haptic([10, 30, 10, 30, 10]); }
        } else if (sign) st.lastVxSign = sign;
        // circle-gesture egg → spin
        const a = Math.atan2(p.y - b.center.y, p.x - b.center.x);
        if (st.lastAngle != null) {
          let da = a - st.lastAngle;
          if (da > Math.PI) da -= TAU; if (da < -Math.PI) da += TAU;
          st.circleAcc += da;
          if (Math.abs(st.circleAcc) > TAU * 1.15) {
            b.spin += Math.sign(st.circleAcc) * 0.28;
            st.circleAcc = 0;
            audio.boing(0.5);
          }
        }
        st.lastAngle = a;
      }
      // pinch squeeze
      if (st.pointers.size === 2) {
        const [a, bb] = [...st.pointers.values()];
        const d = dist(a.x, a.y, bb.x, bb.y);
        const amt = clamp((st.pinchD0 - d) / Math.max(60, st.pinchD0), 0, 1);
        b.pinch = lerp(b.pinch, amt, 0.4);
        const dx = bb.x - a.x, dy = bb.y - a.y, len = Math.hypot(dx, dy) || 1;
        b.pinchAxis = { x: dx / len, y: dy / len };
        if (amt > 0.45 && !st.pinchCounted) { st.pinchCounted = true; propsRef.current.onMetric('pinch', 1); }
      }
    };

    const up = (e) => {
      const st = stateRef.current;
      const pt = st.pointers.get(e.pointerId);
      if (!pt) return;
      const b = bodyRef.current;
      const now = performance.now();
      const dur = now - pt.t0;

      if (st.grab === e.pointerId) {
        st.grab = null; st.lastAngle = null;
        const speed = Math.hypot(st.grabVel.x, st.grabVel.y);
        if (speed > 9) { // fling!
          b.center.vx = clamp(st.grabVel.x * 1.1, -40, 40);
          b.center.vy = clamp(st.grabVel.y * 1.1, -40, 40);
          propsRef.current.onMetric('fling', 1);
        }
      }
      // quick tap = poke jiggle (+ pattern egg buffer)
      if (dur < 220 && pt.moved < 14) {
        const d = dist(pt.x, pt.y, b.center.x, b.center.y);
        if (d < b.baseR * 1.3) {
          propsRef.current.onMetric('poke', 1);
          propsRef.current.onMetric('squish', 1); // pokes count as squishes too
          audio.pop(); haptic(8);
          for (const q of b.pts) {
            const dd = dist(q.x, q.y, pt.x, pt.y);
            if (dd < b.baseR) { const f = (1 - dd / b.baseR) * 7; const a = Math.atan2(q.y - pt.y, q.x - pt.x); q.vx += Math.cos(a) * f; q.vy += Math.sin(a) * f; }
          }
          // pattern egg: tap top, bottom, left, right (relative to the squishy)
          const dx = pt.x - b.center.x, dy = pt.y - b.center.y;
          const zone = Math.abs(dy) > Math.abs(dx) ? (dy < 0 ? 'T' : 'B') : (dx < 0 ? 'L' : 'R');
          st.tapBuf = st.tapBuf.filter((z) => now - z.t < 6000);
          st.tapBuf.push({ zone, t: now });
          const seq = st.tapBuf.map((z) => z.zone).join('');
          if (seq.endsWith('TBLR')) { st.tapBuf = []; propsRef.current.onEgg('duck'); }
        }
      }
      st.pointers.delete(e.pointerId);
      if (st.pointers.size < 2) { /* pinch released — body.pinch eases out in loop */ }
    };

    cv.addEventListener('pointerdown', down, { passive: false });
    cv.addEventListener('pointermove', move, { passive: false });
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    return () => {
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
    };
  }, [wake]);

  // --- main loop: physics + render at display rate (60fps target) ---
  useEffect(() => {
    let raf, w = 0, h = 0, dpr = 1;
    const cv = canvasRef.current, wrap = wrapRef.current;
    const ctx = cv.getContext('2d');
    const fit = () => {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, r.width); h = Math.max(1, r.height);
      cv.width = w * dpr; cv.height = h * dpr;
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const { cfg, dark, level, onMetric } = propsRef.current;
      const st = stateRef.current;
      const b = bodyRef.current;
      const parts = partsRef.current;
      const now = performance.now();

      b.configure(cfg, w, h);

      // sleep after 2 minutes idle (or care-sleepy on return after 3+ days)
      if (!st.sleeping && !st.careAsleep && now - st.lastInteract > 120000) st.sleeping = true;
      const sleeping = st.sleeping || st.careAsleep;

      // squeeze & hold 10s → confetti pop egg
      if (st.grab != null && st.holdStart && now - st.holdStart > 10000) {
        st.holdStart = now + 1e9;
        b.burst();
        parts.spawn('confetti', b.center.x, b.center.y, 40, { speed: 5 });
        audio.pop(); audio.yay(); haptic([30, 50, 30]);
      }

      // build physics input
      const ptrs = [...st.pointers.values()];
      const grabPt = st.grab != null ? st.pointers.get(st.grab) : null;
      if (st.pointers.size < 2) b.pinch *= 0.85;
      b.step(
        { pointers: ptrs, grab: grabPt, sleeping, breathe: ptrs.length === 0 },
        {
          onSquish: (d) => {
            onMetric('squish', 1);
            audio.squish(d); haptic(Math.round(8 + d * 20));
            st.moodAcc = Math.min(1, st.moodAcc + 0.15);
            // golden-glow egg: 100 squishes, none more than 3s apart
            st.combo = now - st.lastSquishAt < 3000 ? st.combo + 1 : 1;
            st.lastSquishAt = now;
            if (st.combo >= 100) {
              st.combo = 0; st.goldenUntil = now + 20000;
              propsRef.current.toast('✨ Golden glow! ✨');
              audio.rare('epic');
            }
            if (d > 0.3) {
              const edge = choice(b.pts);
              parts.spawn(Math.random() < 0.5 ? 'sparkle' : 'bubble', edge.x, edge.y, 3 + (d * 6) | 0, { speed: 2, color: 'rgba(255,255,255,0.9)' });
            }
          },
          onBounce: (i) => { audio.boing(i); haptic(Math.round(i * 25)); st.moodAcc = Math.min(1, st.moodAcc + 0.1); },
        }
      );

      // slime-type stretch challenge time
      if (grabPt && b.deform > 0.2 && (cfg.body === 'body_slime' || cfg.body === 'body_gummy')) {
        st.stretchAcc += 1 / 60;
        if (st.stretchAcc >= 1) { onMetric('slimeStretch', Math.floor(st.stretchAcc)); st.stretchAcc %= 1; }
      }

      // idle face life, scaled by personality (chill ↔ hyper)
      const hyper = cfg.personality / 100;
      if (now > st.blinkAt) { st.blink = 1; st.blinkAt = now + lerp(4200, 1600, hyper) + rnd(1500); }
      st.blink = Math.max(0, st.blink - 0.12);
      if (now > st.lookAt) {
        st.lookTarget = { x: rnd(-1, 1) * lerp(0.3, 1, hyper), y: rnd(-0.6, 0.6) * lerp(0.3, 1, hyper) };
        st.lookAt = now + lerp(4000, 1400, hyper) + rnd(2000);
      }
      if (now > st.yawnAt) { st.yawnUntil = now + 1400; st.yawnAt = now + lerp(70000, 35000, 1 - hyper) + rnd(20000); }
      st.look.x = lerp(st.look.x, sleeping ? 0 : st.lookTarget.x, 0.04);
      st.look.y = lerp(st.look.y, sleeping ? 0 : st.lookTarget.y, 0.04);
      st.moodAcc *= 0.997;

      // floating Zzz while asleep
      if (sleeping && now > st.zzzAt) {
        st.zzzAt = now + 1100;
        const top = b.topPoint();
        parts.spawn('zzz', top.x + 14, top.y - 6, 1, { speed: 0.4, up: 0.8, slow: true, color: dark ? '#cfc8ff' : '#8a7fd6' });
      }
      // level 5+ sparkle trail while moving fast
      if (level >= 5 && Math.hypot(b.center.vx, b.center.vy) > 5 && Math.random() < 0.5) {
        parts.spawn('sparkle', b.center.x + rnd(-20, 20), b.center.y + rnd(-20, 20), 1, { speed: 0.6, color: '#ffe27a' });
      }

      parts.step();

      // render
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const night = new Date().getHours() === 0; // midnight easter egg
      const fx = {
        t: b.t, w, h, dark: dark || night, night,
        sleeping, dizzy: now < st.dizzyUntil, blink: st.blink,
        look: st.look, yawn: now < st.yawnUntil,
        golden: now < st.goldenUntil, mood: st.moodAcc, level,
      };
      if (night) { // starfield backdrop at midnight
        const rng = mulberry32(99);
        ctx.fillStyle = 'rgba(255,255,240,0.8)';
        for (let i = 0; i < 40; i++) {
          const x = rng() * w, y = rng() * h;
          const tw = 0.3 + 0.7 * Math.abs(Math.sin(b.t * 1.5 + i));
          ctx.globalAlpha = tw;
          ctx.fillRect(x, y, 2, 2);
        }
        ctx.globalAlpha = 1;
      }
      drawSquishy(ctx, b, cfg, fx, parts);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  const nextXp = xpForLevel(level + 1);
  const prevXp = xpForLevel(level);
  const xpPct = clamp(((xp - prevXp) / Math.max(1, nextXp - prevXp)) * 100, 0, 100);

  return (
    <div className="play-wrap" ref={wrapRef}>
      <canvas ref={canvasRef} className="play-canvas" />
      <div className="play-hud-top">
        <div className="hud-pill" title="Lifetime squishes">
          🫳 {lifeSquish.toLocaleString()}
        </div>
        <div className="hud-pill" title="Squishy level">
          Lv {level}
          <span className="xp-bar"><span style={{ width: xpPct + '%' }} /></span>
        </div>
      </div>
      <button
        className="reset-physics"
        onClick={() => { bodyRef.current.reset(); toast('Physics reset'); }}
      >↺ Reset physics</button>
    </div>
  );
}

/* ============================== Customize tab ============================== */

// Small non-interactive live preview (idle breathing only).
function MiniSquishy({ cfg, dark, height = 190 }) {
  const wrapRef = useRef(null);
  const cvRef = useRef(null);
  const bodyRef = useRef(null);
  const partsRef = useRef(new Particles());
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const darkRef = useRef(dark); darkRef.current = dark;
  if (!bodyRef.current) bodyRef.current = new SoftBody();

  useEffect(() => {
    let raf, w = 0, h = 0, dpr = 1;
    const cv = cvRef.current, wrap = wrapRef.current;
    const ctx = cv.getContext('2d');
    const fit = () => {
      const r = wrap.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, r.width); h = Math.max(1, r.height);
      cv.width = w * dpr; cv.height = h * dpr;
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(wrap);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const b = bodyRef.current;
      b.configure({ ...cfgRef.current, size: Math.min(cfgRef.current.size, 60) }, w, h);
      b.step({ pointers: [], grab: null, sleeping: false, breathe: true }, {});
      partsRef.current.step();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawSquishy(ctx, b, cfgRef.current, {
        t: b.t, w, h, dark: darkRef.current, night: false, sleeping: false,
        dizzy: false, blink: 0, look: { x: Math.sin(b.t * 0.7) * 0.4, y: 0 },
        yawn: false, golden: false, mood: 0, level: 0,
      }, partsRef.current);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return (
    <div ref={wrapRef} className="mini-preview" style={{ height }}>
      <canvas ref={cvRef} />
    </div>
  );
}

function ItemChip({ item, owned, active, onPick, toast }) {
  return (
    <button
      className={`chip ${active ? 'active' : ''} ${owned ? '' : 'locked'}`}
      style={active ? { borderColor: RARITIES[item.rarity].color } : undefined}
      onClick={() => {
        if (!owned) { toast('🔒 Find it in packs!'); return; }
        onPick(item.id);
      }}
    >
      <span className="chip-icon">{owned ? item.icon : '🔒'}</span>
      <span>{owned ? item.name : '???'}</span>
    </button>
  );
}

function CustomizeView({ cfg, setCfg, collection, onSaveSquishy, savedSquishies, onLoadSaved, toast, dark }) {
  const [dnaIn, setDnaIn] = useState('');
  const [nameIn, setNameIn] = useState('');
  const owned = (id) => !!collection[id];
  const set = (k, v) => setCfg((c) => ({ ...c, [k]: v }));
  const code = useMemo(() => dnaEncode(cfg), [cfg]);

  const surprise = () => {
    const pick = (cat) => choice(itemsOf(cat).filter((i) => owned(i.id)) || []).id;
    setCfg((c) => ({
      ...c,
      shape: pick('shape'), body: pick('body'), core: pick('core'), skin: pick('skin'),
      acc: pick('acc'), eyes: pick('eyes'), mouth: pick('mouth'),
      brow: (Math.random() * 4) | 0, blush: Math.random() < 0.7 ? 1 : 0,
      colorMode: choice(COLOR_MODES).id,
      c1: (Math.random() * PALETTE.length) | 0, c2: (Math.random() * PALETTE.length) | 0,
      personality: (Math.random() * 101) | 0, squish: (20 + Math.random() * 80) | 0,
      size: (30 + Math.random() * 60) | 0,
    }));
    audio.yay(); haptic(15);
  };

  const catRow = (cat, field) => (
    <div className="section" key={cat}>
      <h3>{CAT_LABEL[cat]}</h3>
      <div className="chip-row">
        {itemsOf(cat).map((it) => (
          <ItemChip key={it.id} item={it} owned={owned(it.id)} active={cfg[field] === it.id}
            onPick={(id) => { set(field, id); audio.flip(); }} toast={toast} />
        ))}
      </div>
    </div>
  );

  return (
    <div className="scroll-view">
      <div className="preview-sticky">
        <MiniSquishy cfg={cfg} dark={dark} />
        <button className="btn btn-fun" onClick={surprise}>🎲 Surprise Me</button>
      </div>

      {catRow('shape', 'shape')}
      {catRow('body', 'body')}
      {catRow('core', 'core')}
      {catRow('skin', 'skin')}

      <div className="section">
        <h3>Colors</h3>
        <div className="chip-row">
          {COLOR_MODES.map((m) => (
            <button key={m.id} className={`chip ${cfg.colorMode === m.id ? 'active' : ''}`}
              onClick={() => set('colorMode', m.id)}>{m.name}</button>
          ))}
        </div>
        <div className="swatch-row">
          {PALETTE.map((c, i) => (
            <button key={i} title={c.name}
              className={`swatch ${cfg.c1 === i ? 'sel' : ''}`}
              style={{ background: hsl(c) }}
              onClick={() => set('c1', i)} />
          ))}
        </div>
        {(cfg.colorMode === 'gradient' || cfg.colorMode === 'marble' || cfg.colorMode === 'chameleon') && (
          <div className="swatch-row">
            {PALETTE.map((c, i) => (
              <button key={i} title={c.name}
                className={`swatch ${cfg.c2 === i ? 'sel' : ''}`}
                style={{ background: hsl(c) }}
                onClick={() => set('c2', i)} />
            ))}
          </div>
        )}
      </div>

      <div className="section">
        <h3>Face</h3>
        <div className="chip-row">
          {itemsOf('eyes').map((it) => (
            <ItemChip key={it.id} item={it} owned={owned(it.id)} active={cfg.eyes === it.id}
              onPick={(id) => set('eyes', id)} toast={toast} />
          ))}
        </div>
        <div className="chip-row">
          {itemsOf('mouth').map((it) => (
            <ItemChip key={it.id} item={it} owned={owned(it.id)} active={cfg.mouth === it.id}
              onPick={(id) => set('mouth', id)} toast={toast} />
          ))}
        </div>
        <div className="chip-row">
          {['No Brows', 'Straight', 'Determined', 'Worried'].map((b, i) => (
            <button key={b} className={`chip ${cfg.brow === i ? 'active' : ''}`}
              onClick={() => set('brow', i)}>{b}</button>
          ))}
          <button className={`chip ${cfg.blush ? 'active' : ''}`}
            onClick={() => set('blush', cfg.blush ? 0 : 1)}>😊 Blush</button>
        </div>
        <label className="slider-row">
          <span>😌 Chill</span>
          <input type="range" min="0" max="100" value={cfg.personality}
            onChange={(e) => set('personality', +e.target.value)} />
          <span>Hyper 🤪</span>
        </label>
      </div>

      {catRow('acc', 'acc')}

      <div className="section">
        <h3>Feel</h3>
        <label className="slider-row">
          <span>🫠 Soft</span>
          <input type="range" min="0" max="100" value={cfg.squish}
            onChange={(e) => set('squish', +e.target.value)} />
          <span>Firm 🧱</span>
        </label>
        <label className="slider-row">
          <span>🐁 Small</span>
          <input type="range" min="0" max="100" value={cfg.size}
            onChange={(e) => set('size', +e.target.value)} />
          <span>Big 🐘</span>
        </label>
      </div>

      <div className="section">
        <h3>DNA Code</h3>
        {/* DEPLOY: DNA sharing backend — short links, gallery, moderation */}
        <div className="dna-row">
          <code className="dna-code">{code}</code>
          <button className="btn" onClick={async () => {
            try { await navigator.clipboard.writeText(code); toast('DNA copied!'); }
            catch { toast('Copy not available — long-press to copy'); }
          }}>Copy</button>
        </div>
        <div className="dna-row">
          <input className="input" placeholder="Paste a DNA code…" value={dnaIn}
            onChange={(e) => setDnaIn(e.target.value)} />
          <button className="btn" onClick={() => {
            const c = dnaDecode(dnaIn);
            if (c) { setCfg((old) => ({ ...c, name: old.name })); setDnaIn(''); toast('Squishy recreated! 🧬'); audio.yay(); }
            else toast('Hmm, that DNA looks scrambled');
          }}>Apply</button>
        </div>
      </div>

      <div className="section">
        <h3>Save to Collection</h3>
        <div className="dna-row">
          <input className="input" placeholder="Name your squishy…" maxLength={20}
            value={nameIn} onChange={(e) => setNameIn(e.target.value)} />
          <button className="btn btn-fun" onClick={() => {
            const name = nameIn.trim() || 'Squishy';
            onSaveSquishy(name);
            setNameIn('');
          }}>💾 Save</button>
        </div>
        {savedSquishies.length > 0 && (
          <div className="chip-row" style={{ marginTop: 8 }}>
            {savedSquishies.map((s, i) => (
              <button key={i} className="chip" onClick={() => onLoadSaved(i)}>
                🧸 {s.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div style={{ height: 24 }} />
    </div>
  );
}

/* ============================== Binder tab ============================== */

function ItemCard({ item, owned, onTap }) {
  const rar = RARITIES[item.rarity];
  const shiny = owned && RARITY_ORDER.indexOf(item.rarity) >= 2;
  return (
    <button
      className={`card ${owned ? '' : 'card-locked'} ${item.rarity === 'secret' && owned ? 'card-secret' : ''}`}
      style={{ '--rar': rar.color }}
      onClick={onTap}
    >
      {shiny && <span className="holo-layer" />}
      <span className="card-icon">{owned ? item.icon : '❓'}</span>
      <span className="card-name">{owned ? item.name : '???'}</span>
      <span className="card-rar" style={{ color: rar.color }}>{owned ? rar.label : '· · ·'}</span>
      {item.set && owned && <span className="card-set">🌿</span>}
    </button>
  );
}

function BinderView({ collection, onEquip, toast }) {
  const [page, setPage] = useState(0);
  const [flip, setFlip] = useState('');
  const binderRef = useRef(null);
  const all = ITEMS.filter((i) => !i.id.endsWith('_none'));
  const pages = Math.ceil(all.length / 9);
  const slice = all.slice(page * 9, page * 9 + 9);
  const ownedCount = all.filter((i) => collection[i.id]).length;

  // holo shimmer follows pointer or device tilt
  useEffect(() => {
    const el = binderRef.current;
    if (!el) return;
    const setVars = (x, y) => { el.style.setProperty('--mx', x); el.style.setProperty('--my', y); };
    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      setVars(((e.clientX - r.left) / r.width).toFixed(3), ((e.clientY - r.top) / r.height).toFixed(3));
    };
    const onTilt = (e) => {
      if (e.gamma == null) return;
      setVars(clamp(0.5 + e.gamma / 60, 0, 1).toFixed(3), clamp(0.5 + (e.beta - 45) / 60, 0, 1).toFixed(3));
    };
    el.addEventListener('pointermove', onMove);
    window.addEventListener('deviceorientation', onTilt);
    return () => { el.removeEventListener('pointermove', onMove); window.removeEventListener('deviceorientation', onTilt); };
  }, []);

  const turn = (dir) => {
    const next = clamp(page + dir, 0, pages - 1);
    if (next === page) return;
    setFlip(dir > 0 ? 'flip-l' : 'flip-r');
    audio.flip(); haptic(6);
    setTimeout(() => { setPage(next); setFlip(''); }, 160);
  };

  return (
    <div className="scroll-view" ref={binderRef}>
      <div className="binder-head">
        <h2>Binder</h2>
        <span className="muted">{ownedCount}/{all.length} collected</span>
      </div>

      {Object.entries(SETS).map(([key, s]) => {
        const items = setItems(key);
        const got = items.filter((i) => collection[i.id]).length;
        return (
          <div className="set-tracker" key={key}>
            <span>🌿 {s.name}: {got}/{items.length}</span>
            <span className="set-bar"><span style={{ width: (got / items.length) * 100 + '%' }} /></span>
            {got === items.length && <span className="set-done">Complete! 🎁</span>}
          </div>
        );
      })}

      <div className={`binder-page ${flip}`}>
        <div className="binder-grid">
          {slice.map((it) => (
            <ItemCard key={it.id} item={it} owned={!!collection[it.id]}
              onTap={() => {
                if (!collection[it.id]) { toast('🔒 Still hidden… open packs to find it!'); return; }
                onEquip(it);
              }} />
          ))}
          {Array.from({ length: 9 - slice.length }).map((_, i) => <div key={i} className="card card-empty" />)}
        </div>
      </div>

      <div className="binder-nav">
        <button className="btn" disabled={page === 0} onClick={() => turn(-1)}>‹ Prev</button>
        <span className="muted">Page {page + 1}/{pages}</span>
        <button className="btn" disabled={page === pages - 1} onClick={() => turn(1)}>Next ›</button>
      </div>
      <p className="muted center">Tap an unlocked card to equip it on your squishy.</p>
      <div style={{ height: 24 }} />
    </div>
  );
}

/* ============================== Packs tab ============================== */

function OddsTable({ odds }) {
  // Pull odds shown transparently on every pack.
  // DEPLOY: paid packs require regulator-compliant odds disclosure at purchase.
  return (
    <div className="odds">
      {RARITY_ORDER.filter((r) => (odds[r] || 0) > 0).map((r) => (
        <span key={r} style={{ color: RARITIES[r].color }}>
          {RARITIES[r].label} {odds[r]}%
        </span>
      ))}
    </div>
  );
}

function PacksView({ game, onBuyPack, onClaimFreePack, onClaimChallenge, toast }) {
  const { gp, tokens, streak, dailies, freePack } = game;
  const today = todayStr();
  const freeAvailable = freePack !== today;
  const cyclePos = streak.count > 0 ? ((streak.count - 1) % 7) + 1 : 0;
  const challenges = dailies.ids.map((id) => CHALLENGE_DEFS.find((c) => c.id === id)).filter(Boolean);

  return (
    <div className="scroll-view">
      <div className="section">
        <h3>🎁 Daily Freebie</h3>
        <div className="pack-row">
          <div className="pack-tile" style={{ '--pc': PACKS.standard.color }}>
            <div className="pack-art">🎁</div>
            <strong>Free Standard Pack</strong>
            <span className="muted">{freeAvailable ? 'Ready to open!' : 'Come back tomorrow ✨'}</span>
            <button className="btn btn-fun" disabled={!freeAvailable} onClick={onClaimFreePack}>
              {freeAvailable ? 'Open Free Pack' : 'Claimed ✓'}
            </button>
          </div>
        </div>
      </div>

      <div className="section">
        <h3>🛍️ Pack Shop</h3>
        {/* DEPLOY: Stripe-powered premium packs, season pass and Supporter unlock slot in here. */}
        <div className="pack-row">
          {['standard', 'holo'].map((id) => {
            const def = PACKS[id];
            const tok = tokens[id] || 0;
            const afford = gp >= def.cost;
            return (
              <div key={id} className={`pack-tile ${id === 'holo' ? 'pack-holo' : ''}`} style={{ '--pc': def.color }}>
                <div className="pack-art">{id === 'holo' ? '🌈' : '📦'}</div>
                <strong>{def.name}</strong>
                <span className="muted">{def.desc}</span>
                <OddsTable odds={def.odds} />
                {tok > 0 && (
                  <button className="btn btn-fun" onClick={() => onBuyPack(id, true)}>
                    Open free ×{tok}
                  </button>
                )}
                <button className="btn" disabled={!afford} onClick={() => onBuyPack(id, false)}>
                  {def.cost.toLocaleString()} GP
                </button>
              </div>
            );
          })}
          <div className="pack-tile pack-mystery" style={{ '--pc': PACKS.mystery.color }}>
            <div className="pack-art">❔</div>
            <strong>Mystery Box</strong>
            <span className="muted">{PACKS.mystery.desc}</span>
            <OddsTable odds={PACKS.mystery.odds} />
            <button className="btn btn-fun" disabled={!(tokens.mystery > 0)}
              onClick={() => onBuyPack('mystery', true)}>
              {tokens.mystery > 0 ? `Squeeze open ×${tokens.mystery}` : 'None yet…'}
            </button>
          </div>
        </div>
      </div>

      <div className="section">
        <h3>🔥 Login Streak — Day {streak.count}</h3>
        <div className="streak-cal">
          {Array.from({ length: 7 }).map((_, i) => {
            const day = i + 1;
            const done = day <= cyclePos;
            return (
              <div key={i} className={`streak-day ${done ? 'done' : ''} ${day === cyclePos ? 'today' : ''}`}>
                <span className="sd-num">Day {day}</span>
                <span className="sd-reward">{day === 7 ? '🎴' : `${25 + 25 * (day - 1)}`}</span>
              </div>
            );
          })}
        </div>
        <p className="muted">Day 7 of every streak week = free Holo Pack!</p>
      </div>

      <div className="section">
        <h3>📋 Daily Challenges</h3>
        {challenges.map((c) => {
          const prog = Math.min(dailies.prog[c.metric] || 0, c.target);
          const done = prog >= c.target;
          const claimed = dailies.claimed[c.id];
          return (
            <div key={c.id} className="challenge">
              <div className="ch-info">
                <span>{c.text}</span>
                <span className="ch-bar"><span style={{ width: (prog / c.target) * 100 + '%' }} /></span>
                <span className="muted">{prog}/{c.target}</span>
              </div>
              <button className={`btn ${done && !claimed ? 'btn-fun' : ''}`} disabled={!done || claimed}
                onClick={() => onClaimChallenge(c.id)}>
                {claimed ? '✓' : `+${c.gp} GP`}
              </button>
            </div>
          );
        })}
        <p className="muted">Challenges reset daily.</p>
      </div>
      <div style={{ height: 24 }} />
    </div>
  );
}

/* ============================== pack opening ritual ============================== */

function ConfettiBurst({ rainbow, count = 50 }) {
  const pieces = useMemo(() => Array.from({ length: count }).map((_, i) => ({
    dx: rnd(-160, 160), dy: rnd(-260, -40), rot: rnd(-720, 720),
    delay: rnd(0.15), size: rnd(6, 12),
    color: rainbow ? `hsl(${(i * 360) / count},90%,60%)` : `hsl(${rnd(360) | 0},85%,65%)`,
  })), [count, rainbow]);
  return (
    <div className="confetti-wrap" aria-hidden>
      {pieces.map((p, i) => (
        <span key={i} style={{
          '--dx': p.dx + 'px', '--dy': p.dy + 'px', '--rot': p.rot + 'deg',
          width: p.size, height: p.size * 0.6, background: p.color, animationDelay: p.delay + 's',
        }} />
      ))}
    </div>
  );
}

function PackOpenOverlay({ def, result, onDone }) {
  const [stage, setStage] = useState('tease'); // tease → reveal → summary
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [shake, setShake] = useState(false);
  const [confetti, setConfetti] = useState(null);
  const [tear, setTear] = useState(0);
  const [squeeze, setSqueeze] = useState(0);
  const dragRef = useRef(null);
  const squeezeRef = useRef({ held: false, raf: 0 });
  const glow = RARITIES[result.bestRarity].color; // pack glows the best rarity inside

  // Mystery Box: squeeze (hold) until it bursts
  useEffect(() => {
    if (!def.squeeze || stage !== 'tease') return;
    let raf;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      setSqueeze((s) => {
        const next = clamp(s + (squeezeRef.current.held ? 0.014 : -0.02), 0, 1);
        if (next >= 1) { cancelAnimationFrame(raf); openIt(); }
        return next;
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.squeeze, stage]);

  const openIt = () => {
    audio.tear(); haptic([15, 30, 40]);
    setStage('reveal');
  };

  const flipCard = () => {
    if (flipped) return;
    setFlipped(true);
    const card = result.cards[idx];
    const tierIdx = RARITY_ORDER.indexOf(card.rarity);
    haptic(tierIdx >= 3 ? [30, 40, 60] : 25); // haptic thump per flip
    if (tierIdx >= 2) audio.rare(card.rarity); else audio.flip();
    if (tierIdx >= 3) { setShake(true); setTimeout(() => setShake(false), 450); } // Epic+: screen shake
    if (tierIdx >= 4) setConfetti({ rainbow: card.rarity === 'secret', key: Math.random() }); // Legendary+: confetti
  };
  const next = () => {
    setConfetti(null);
    if (idx + 1 < result.cards.length) { setIdx(idx + 1); setFlipped(false); }
    else setStage('summary');
  };

  const card = result.cards[idx];
  const refund = result.cards.reduce((s, c) => s + c.gp, 0);

  return (
    <div className={`overlay pack-overlay ${shake ? 'screen-shake' : ''}`}>
      {confetti && <ConfettiBurst key={confetti.key} rainbow={confetti.rainbow} />}

      {stage === 'tease' && (
        <div className="tease">
          {result.god && <div className="god-banner">⚡ GOD PACK ⚡</div>}
          <div
            className="pack-3d"
            style={{
              '--pc': def.color, boxShadow: `0 0 ${40 + tear * 60}px ${glow}, 0 0 120px ${glow}55`,
              transform: def.squeeze
                ? `scale(${1 + squeeze * 0.12}, ${1 - squeeze * 0.22}) rotate(${Math.sin(squeeze * 40) * squeeze * 4}deg)`
                : `rotate(${tear * 6 - 3}deg)`,
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              audio.ensure();
              if (def.squeeze) { squeezeRef.current.held = true; haptic(10); }
              else dragRef.current = e.clientX;
            }}
            onPointerMove={(e) => {
              if (def.squeeze || dragRef.current == null) return;
              const t = clamp(Math.abs(e.clientX - dragRef.current) / 170, 0, 1);
              setTear(t);
              if (t >= 1) { dragRef.current = null; openIt(); }
            }}
            onPointerUp={() => { dragRef.current = null; squeezeRef.current.held = false; if (!def.squeeze) setTear(0); }}
          >
            <div className="pack-face">
              <span className="pack-emoji">{def.squeeze ? '❔' : def.id === 'holo' ? '🌈' : '📦'}</span>
              <strong>{def.name}</strong>
              <span className="pack-brand">SQUISH LAB</span>
            </div>
            {!def.squeeze && (
              <div className="tear-strip" style={{ '--tear': tear }}>
                <span>✂️ - - - - - - - - -</span>
              </div>
            )}
            {def.squeeze && <div className="squeeze-meter"><span style={{ width: squeeze * 100 + '%' }} /></div>}
          </div>
          <p className="tease-hint">
            {def.squeeze ? 'Squeeze and HOLD until it bursts!' : 'Swipe across to tear it open'}
          </p>
        </div>
      )}

      {stage === 'reveal' && (
        <div className="reveal">
          {result.god && <div className="god-banner">⚡ GOD PACK ⚡</div>}
          <div className="reveal-count">{idx + 1} / {result.cards.length}</div>
          <div
            className={`big-card ${flipped ? 'flipped' : ''} ${flipped && card.rarity === 'secret' ? 'card-secret' : ''}`}
            style={{ '--rar': RARITIES[card.rarity].color }}
            onClick={() => (flipped ? next() : flipCard())}
          >
            <div className="big-card-inner">
              <div className="big-card-back"><span>🧪</span><strong>SQUISH LAB</strong></div>
              <div className="big-card-front">
                <span className="bc-icon">{card.item.icon}</span>
                <strong className="bc-name">{card.item.name}</strong>
                <span className="bc-cat">{CAT_LABEL[card.item.cat]}</span>
                <span className="bc-rar" style={{ color: RARITIES[card.rarity].color }}>
                  {RARITIES[card.rarity].label}
                </span>
                {card.dupe
                  ? <span className="bc-dupe">Duplicate → +{card.gp} GP</span>
                  : <span className="bc-new">NEW!</span>}
              </div>
            </div>
          </div>
          <p className="tease-hint">{flipped ? 'Tap for the next card' : 'Tap to flip'}</p>
        </div>
      )}

      {stage === 'summary' && (
        <div className="summary">
          <h2>{result.god ? '⚡ GOD PACK!! ⚡' : 'Nice pulls!'}</h2>
          <div className="summary-grid">
            {result.cards.map((c, i) => (
              <div key={i} className={`card mini ${c.rarity === 'secret' ? 'card-secret' : ''}`}
                style={{ '--rar': RARITIES[c.rarity].color }}>
                <span className="card-icon">{c.item.icon}</span>
                <span className="card-name">{c.item.name}</span>
                <span className="card-rar" style={{ color: RARITIES[c.rarity].color }}>
                  {c.dupe ? `+${c.gp} GP` : 'NEW'}
                </span>
              </div>
            ))}
          </div>
          {refund > 0 && <p className="muted">Duplicates converted: +{refund} GP 💰</p>}
          <button className="btn btn-fun big" onClick={() => onDone(result)}>Sweet! ✨</button>
        </div>
      )}
    </div>
  );
}

/* ============================== intro + settings ============================== */

const INTRO_STEPS = [
  { icon: '🧪', title: 'Welcome to Squish Lab!', text: 'Meet your very own squishy. Poke it, stretch it, pinch it, fling it — it loves all of it.' },
  { icon: '💰', title: 'Earn Goo Points', text: 'Every squish earns Goo Points (GP). Spend them on packs full of new shapes, materials and accessories.' },
  { icon: '🎁', title: 'Your starter gift', text: 'Here\'s your starter squishy and a FREE pack to rip open right now. Go get \'em!' },
];

function IntroOverlay({ onFinish }) {
  const [step, setStep] = useState(0);
  const s = INTRO_STEPS[step];
  return (
    <div className="overlay intro-overlay">
      <div className="intro-card">
        <div className="intro-icon">{s.icon}</div>
        <h2>{s.title}</h2>
        <p>{s.text}</p>
        <div className="intro-dots">
          {INTRO_STEPS.map((_, i) => <span key={i} className={i === step ? 'on' : ''} />)}
        </div>
        <button className="btn btn-fun big" onClick={() => {
          audio.ensure(); audio.flip(); haptic(10);
          if (step < INTRO_STEPS.length - 1) setStep(step + 1); else onFinish();
        }}>
          {step < INTRO_STEPS.length - 1 ? 'Next →' : 'Open my free pack! 🎁'}
        </button>
      </div>
    </div>
  );
}

function SettingsModal({ settings, onChange, onClose, onResetPhysics, onWipe }) {
  const [wipeStage, setWipeStage] = useState(0); // wipe requires two confirms
  const Toggle = ({ k, label }) => (
    <button className={`toggle ${settings[k] ? 'on' : ''}`}
      onClick={() => onChange({ ...settings, [k]: !settings[k] })}>
      <span>{label}</span><span className="knob" />
    </button>
  );
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Settings</h2>
        <Toggle k="sound" label="🔊 Sound" />
        <Toggle k="haptics" label="📳 Haptics" />
        <Toggle k="dark" label="🌙 Dark mode" />
        <button className="btn" onClick={() => { onResetPhysics(); onClose(); }}>↺ Reset physics</button>
        <button className="btn btn-danger" onClick={() => {
          if (wipeStage === 0) setWipeStage(1);
          else if (wipeStage === 1) setWipeStage(2);
          else { onWipe(); onClose(); }
        }}>
          {wipeStage === 0 ? '🗑️ Wipe save data'
            : wipeStage === 1 ? 'Really? Everything will be lost!'
            : 'Tap once more to confirm wipe'}
        </button>
        <button className="btn" onClick={onClose}>Close</button>
        <p className="muted center">Squish Lab prototype — all currency is pretend 💛</p>
      </div>
    </div>
  );
}

/* ============================== App root ============================== */

const DEFAULT_GAME = () => ({
  v: 1, gp: 750, lifeSquish: 0, xp: 0,
  collection: Object.fromEntries(ITEMS.filter((i) => i.starter).map((i) => [i.id, true])),
  saved: [], cfg: defaultConfig(),
  streak: { last: null, count: 0 },
  dailies: { date: null, ids: [], prog: {}, claimed: {} },
  freePack: null,
  tokens: { standard: 0, holo: 0, mystery: 0 },
  setRewards: {},
  settings: { sound: true, haptics: true, dark: false },
  intro: false, lastSeen: null,
});

// Streak / dailies / care all key off real calendar dates.
function processDailies(g) {
  const today = todayStr();
  const msgs = [];
  const g2 = { ...g, tokens: { ...g.tokens } };
  if (g2.intro && g2.streak.last !== today) {
    const diff = daysBetween(g2.streak.last, today);
    const count = g2.streak.last && diff === 1 ? g2.streak.count + 1 : 1;
    const gain = streakReward(count);
    g2.gp += gain;
    g2.streak = { last: today, count };
    msgs.push(`🔥 Day ${count} streak! +${gain} GP`);
    if (count % 7 === 0) { g2.tokens.holo += 1; msgs.push('🎴 Streak week complete — free Holo Pack!'); }
  }
  if (g2.dailies.date !== today) {
    g2.dailies = { date: today, ids: dailyChallenges(today), prog: {}, claimed: {} };
  }
  const away = g2.lastSeen ? daysBetween(g2.lastSeen, today) : 0;
  g2.lastSeen = today;
  return [g2, msgs, away >= 3];
}

export default function App() {
  const [game, setGame] = useState(null);
  const [tab, setTab] = useState('play');
  const [packOpen, setPackOpen] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [showSettings, setShowSettings] = useState(false);
  const [physKey, setPhysKey] = useState(0);
  const [care, setCare] = useState(false);
  const gameRef = useRef(null);
  gameRef.current = game;
  const prevLevelRef = useRef(0);

  const toast = useCallback((msg) => {
    const id = Math.random();
    setToasts((t) => [...t.slice(-3), { id, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2600);
  }, []);

  /* ---- load save (handles first-time players gracefully) ---- */
  useEffect(() => {
    (async () => {
      let g = DEFAULT_GAME();
      try {
        const saved = await storage.get('save');
        if (saved && typeof saved === 'object') {
          g = {
            ...g, ...saved,
            collection: { ...g.collection, ...(saved.collection || {}) },
            tokens: { ...g.tokens, ...(saved.tokens || {}) },
            settings: { ...g.settings, ...(saved.settings || {}) },
            cfg: { ...defaultConfig(), ...(saved.cfg || {}) },
            streak: { ...g.streak, ...(saved.streak || {}) },
            dailies: { ...g.dailies, ...(saved.dailies || {}) },
            saved: Array.isArray(saved.saved) ? saved.saved : [],
          };
        }
      } catch { /* corrupted save → fresh start */ }
      const [g2, msgs, careFlag] = processDailies(g);
      setGame(g2);
      setCare(careFlag && g2.intro);
      prevLevelRef.current = levelFromXp(g2.xp);
      msgs.forEach((m, i) => setTimeout(() => toast(m), 700 + i * 1000));
    })();
  }, [toast]);

  /* ---- persist: debounced on change, flushed when backgrounded ---- */
  useEffect(() => {
    if (!game) return;
    FX.sound = game.settings.sound;
    FX.haptics = game.settings.haptics;
    const t = setTimeout(() => storage.set('save', game), 800);
    return () => clearTimeout(t);
  }, [game]);
  useEffect(() => {
    const flush = () => { if (gameRef.current) storage.set('save', gameRef.current); };
    const onVis = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', flush); };
  }, []);

  const level = game ? levelFromXp(game.xp) : 0;
  useEffect(() => {
    if (game && level > prevLevelRef.current) {
      prevLevelRef.current = level;
      toast(`⬆️ ${game.cfg.name} reached Lv ${level}!` +
        (level === 5 ? ' ✨ Sparkle trail!' : level === 10 ? ' 🌟 Aura unlocked!' : level === 20 ? ' 👑 Crown unlocked!' : ''));
      audio.yay();
    }
  }, [level, game, toast]);

  /* ---- gameplay events ---- */
  const onMetric = useCallback((metric, n = 1) => {
    setGame((g) => {
      if (!g) return g;
      const g2 = { ...g, dailies: { ...g.dailies, prog: { ...g.dailies.prog, [metric]: (g.dailies.prog[metric] || 0) + n } } };
      if (metric === 'squish') {
        g2.lifeSquish = g.lifeSquish + n;
        g2.xp = g.xp + XP_PER_SQUISH * n;
        const gpGain = Math.floor(g2.lifeSquish / 10) - Math.floor(g.lifeSquish / 10); // 1 GP per 10 squishes
        if (gpGain) g2.gp = g.gp + gpGain;
      }
      return g2;
    });
  }, []);

  const onEgg = useCallback((type) => {
    const g = gameRef.current;
    if (!g) return;
    if (type === 'rainbow' && !g.collection.skin_rainbow) {
      setGame((p) => ({ ...p, collection: { ...p.collection, skin_rainbow: true } }));
      toast('🌈 SECRET: Rainbow skin unlocked forever!');
      audio.rare('secret'); haptic([30, 50, 30, 50, 30]);
    } else if (type === 'duck' && !g.collection.shape_duck) {
      setGame((p) => ({
        ...p,
        collection: { ...p.collection, shape_duck: true },
        tokens: { ...p.tokens, mystery: p.tokens.mystery + 1 },
      }));
      toast('🦆 SECRET: Rubber Duck + a Mystery Box!');
      audio.rare('secret'); haptic([30, 50, 30, 50, 30]);
    }
  }, [toast]);

  const onCareWake = useCallback(() => {
    setGame((p) => ({ ...p, gp: p.gp + 50 }));
    setCare(false);
    toast('🥰 Your squishy missed you! +50 GP welcome-back gift');
  }, [toast]);

  /* ---- packs ---- */
  const buyPack = useCallback((id, useToken) => {
    const g = gameRef.current;
    const def = PACKS[id];
    if (!g || !def) return;
    if (useToken) {
      if ((g.tokens[id] || 0) < 1) return;
      setGame((p) => ({ ...p, tokens: { ...p.tokens, [id]: p.tokens[id] - 1 } }));
    } else {
      if (g.gp < def.cost) { toast('Not enough GP — keep squishing! 🫳'); return; }
      setGame((p) => ({ ...p, gp: p.gp - def.cost }));
      audio.coin();
    }
    setPackOpen({ def, result: generatePack(id, g.collection) });
  }, [toast]);

  const claimFreePack = useCallback(() => {
    const g = gameRef.current;
    const today = todayStr();
    if (!g || g.freePack === today) return;
    setGame((p) => ({ ...p, freePack: today }));
    setPackOpen({ def: PACKS.standard, result: generatePack('standard', g.collection) });
  }, []);

  const finishPack = useCallback((result) => {
    const g = gameRef.current;
    if (!g) return;
    const col = { ...g.collection };
    let gp = g.gp;
    for (const c of result.cards) {
      if (c.dupe) gp += c.gp; else col[c.item.id] = true;
    }
    let tokens = { ...g.tokens };
    const setRewards = { ...g.setRewards };
    const completed = [];
    for (const [key, s] of Object.entries(SETS)) {
      if (!setRewards[key] && setItems(key).every((i) => col[i.id])) {
        setRewards[key] = true;
        tokens.mystery += 1;
        completed.push(s.name);
      }
    }
    setGame((p) => ({
      ...p, collection: col, gp, tokens, setRewards,
      xp: p.xp + 25,
      dailies: { ...p.dailies, prog: { ...p.dailies.prog, pack: (p.dailies.prog.pack || 0) + 1 } },
    }));
    setPackOpen(null);
    completed.forEach((name, i) =>
      setTimeout(() => { toast(`🏆 ${name} complete! Bonus Mystery Box!`); audio.rare('legendary'); }, 400 + i * 1200));
  }, [toast]);

  const claimChallenge = useCallback((id) => {
    const g = gameRef.current;
    const def = CHALLENGE_DEFS.find((c) => c.id === id);
    if (!g || !def || g.dailies.claimed[id]) return;
    if ((g.dailies.prog[def.metric] || 0) < def.target) return;
    setGame((p) => ({
      ...p, gp: p.gp + def.gp,
      dailies: { ...p.dailies, claimed: { ...p.dailies.claimed, [id]: true } },
    }));
    audio.coin(); haptic(15);
    toast(`✅ Challenge complete! +${def.gp} GP`);
  }, [toast]);

  /* ---- customize / binder ---- */
  const setCfg = useCallback((updater) => {
    setGame((g) => ({ ...g, cfg: typeof updater === 'function' ? updater(g.cfg) : updater }));
  }, []);

  const equipItem = useCallback((item) => {
    const field = item.cat; // cat names mirror cfg fields
    setGame((g) => ({ ...g, cfg: { ...g.cfg, [field]: item.id } }));
    toast(`Equipped ${item.icon} ${item.name}!`);
    audio.flip();
    setTab('play');
  }, [toast]);

  const saveSquishy = useCallback((name) => {
    setGame((g) => ({
      ...g,
      cfg: { ...g.cfg, name },
      saved: [...g.saved.filter((s) => s.name !== name), { name, dna: dnaEncode(g.cfg) }].slice(-12),
    }));
    toast(`💾 ${name} saved to your collection!`);
    audio.yay();
  }, [toast]);

  const loadSaved = useCallback((i) => {
    const g = gameRef.current;
    const s = g?.saved[i];
    if (!s) return;
    const cfg = dnaDecode(s.dna);
    if (cfg) { setGame((p) => ({ ...p, cfg: { ...cfg, name: s.name } })); toast(`🧸 ${s.name} is back!`); }
  }, [toast]);

  const finishIntro = useCallback(() => {
    const g = gameRef.current;
    setGame((p) => {
      const [g2, , ] = processDailies({ ...p, intro: true });
      return g2;
    });
    // the promised free starter pack, opened immediately
    setPackOpen({ def: PACKS.standard, result: generatePack('standard', g.collection) });
  }, []);

  const wipeSave = useCallback(async () => {
    await storage.delete('save');
    const fresh = DEFAULT_GAME();
    const [g2] = processDailies(fresh);
    setGame(g2);
    setTab('play');
    setPhysKey((k) => k + 1);
    toast('Save wiped — fresh lab, fresh squishy 🧪');
  }, [toast]);

  if (!game) {
    return (
      <div className="app">
        <style>{CSS}</style>
        <div className="loading">🧪<br />Squish Lab…</div>
      </div>
    );
  }

  const dark = game.settings.dark;

  return (
    <div className={`app ${dark ? 'dark' : ''}`}>
      <style>{CSS}</style>

      <header className="header">
        <span className="logo">🧪 Squish Lab</span>
        <div className="header-right">
          <span className="hud-pill gp-pill">💰 {game.gp.toLocaleString()} GP</span>
          <span className="hud-pill">🔥 {game.streak.count}</span>
          <button className="icon-btn" onClick={() =>
            setGame((g) => ({ ...g, settings: { ...g.settings, sound: !g.settings.sound } }))}>
            {game.settings.sound ? '🔊' : '🔇'}
          </button>
          <button className="icon-btn" onClick={() => setShowSettings(true)}>⚙️</button>
        </div>
      </header>

      <main className="main">
        {tab === 'play' && (
          <PlayView key={physKey} cfg={game.cfg} dark={dark} level={level} xp={game.xp}
            lifeSquish={game.lifeSquish} onMetric={onMetric} onEgg={onEgg}
            care={care} onCareWake={onCareWake} toast={toast} />
        )}
        {tab === 'customize' && (
          <CustomizeView cfg={game.cfg} setCfg={setCfg} collection={game.collection}
            onSaveSquishy={saveSquishy} savedSquishies={game.saved} onLoadSaved={loadSaved}
            toast={toast} dark={dark} />
        )}
        {tab === 'packs' && (
          <PacksView game={game} onBuyPack={buyPack} onClaimFreePack={claimFreePack}
            onClaimChallenge={claimChallenge} toast={toast} />
        )}
        {tab === 'binder' && (
          <BinderView collection={game.collection} onEquip={equipItem} toast={toast} />
        )}
      </main>

      <nav className="tabbar">
        {[['play', '🫳', 'Play'], ['customize', '🎨', 'Customize'], ['packs', '🎁', 'Packs'], ['binder', '📒', 'Binder']].map(([id, icon, label]) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => { setTab(id); audio.flip(); haptic(5); }}>
            <span className="tab-icon">{icon}</span>
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className="toast">{t.msg}</div>)}
      </div>

      {!game.intro && <IntroOverlay onFinish={finishIntro} />}
      {packOpen && <PackOpenOverlay def={packOpen.def} result={packOpen.result} onDone={finishPack} />}
      {showSettings && (
        <SettingsModal settings={game.settings}
          onChange={(s) => setGame((g) => ({ ...g, settings: s }))}
          onClose={() => setShowSettings(false)}
          onResetPhysics={() => { setPhysKey((k) => k + 1); setTab('play'); toast('Physics reset'); }}
          onWipe={wipeSave} />
      )}
    </div>
  );
}

/* ============================== styles ============================== */

const CSS = `
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body, #root { height: 100%; margin: 0; }
body { overscroll-behavior: none; }

.app {
  --bg: linear-gradient(160deg, #ffeef7 0%, #eef3ff 55%, #f0fff4 100%);
  --bg-flat: #fff5fa;
  --panel: rgba(255,255,255,0.85);
  --panel-solid: #ffffff;
  --text: #4a4063;
  --muted: #9a90b8;
  --accent: #ff6fa5;
  --accent2: #7ec8ff;
  --shadow: 0 6px 20px rgba(150,120,200,0.18);
  height: 100%; height: 100dvh;
  display: flex; flex-direction: column;
  background: var(--bg);
  color: var(--text);
  font-family: ui-rounded, "SF Pro Rounded", "Comic Sans MS", "Baloo 2", system-ui, sans-serif;
  user-select: none; -webkit-user-select: none;
  overflow: hidden;
}
.app.dark {
  --bg: linear-gradient(160deg, #241f3d 0%, #1b2335 55%, #1d2b2a 100%);
  --bg-flat: #241f3d;
  --panel: rgba(40,35,70,0.85);
  --panel-solid: #2c2750;
  --text: #e8e2ff;
  --muted: #9a92c2;
  --shadow: 0 6px 20px rgba(0,0,0,0.4);
}
.loading { margin: auto; font-size: 28px; text-align: center; line-height: 1.6; animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.5; transform: scale(0.96); } }

.header {
  display: flex; align-items: center; justify-content: space-between;
  padding: calc(env(safe-area-inset-top, 0px) + 10px) 14px 10px;
  flex: none;
}
.logo { font-weight: 800; font-size: 17px; letter-spacing: 0.5px; white-space: nowrap; }
.header-right { display: flex; gap: 6px; align-items: center; }
.hud-pill {
  background: var(--panel); border-radius: 999px; padding: 6px 10px;
  font-size: 12px; font-weight: 700; box-shadow: var(--shadow);
  display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;
}
.icon-btn {
  background: var(--panel); border: none; border-radius: 999px;
  width: 38px; height: 38px; font-size: 17px; box-shadow: var(--shadow);
  cursor: pointer; color: var(--text);
}
.icon-btn:active { transform: scale(0.9); }

.main { flex: 1; min-height: 0; display: flex; flex-direction: column; }

/* ----- tab bar ----- */
.tabbar {
  flex: none; display: flex; justify-content: space-around;
  background: var(--panel); backdrop-filter: blur(12px);
  padding: 8px 8px calc(env(safe-area-inset-bottom, 0px) + 10px);
  border-radius: 26px 26px 0 0; box-shadow: 0 -6px 24px rgba(150,120,200,0.18);
}
.tab {
  background: none; border: none; color: var(--muted); cursor: pointer;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  font-size: 11px; font-weight: 700; font-family: inherit;
  padding: 6px 16px; border-radius: 16px; transition: all 0.18s;
}
.tab-icon { font-size: 22px; }
.tab.active { color: var(--accent); background: rgba(255,111,165,0.12); transform: translateY(-3px); }

/* ----- play tab ----- */
.play-wrap { position: relative; flex: 1; min-height: 0; }
.play-canvas { position: absolute; inset: 0; touch-action: none; cursor: grab; }
.play-hud-top {
  position: absolute; top: 10px; left: 0; right: 0;
  display: flex; justify-content: center; gap: 10px; pointer-events: none;
  opacity: 0.85;
}
.xp-bar {
  width: 52px; height: 6px; border-radius: 3px; background: rgba(150,130,200,0.25);
  overflow: hidden; display: inline-block;
}
.xp-bar > span { display: block; height: 100%; background: linear-gradient(90deg, #ffd75c, #ff6fa5); border-radius: 3px; transition: width 0.3s; }
.reset-physics {
  position: absolute; bottom: 12px; right: 12px;
  background: var(--panel); color: var(--muted); border: none; border-radius: 999px;
  padding: 8px 14px; font-size: 12px; font-weight: 700; font-family: inherit;
  box-shadow: var(--shadow); cursor: pointer;
}

/* ----- shared ----- */
.scroll-view { flex: 1; overflow-y: auto; padding: 4px 14px 14px; -webkit-overflow-scrolling: touch; }
.section {
  background: var(--panel); border-radius: 22px; padding: 14px;
  margin-bottom: 12px; box-shadow: var(--shadow);
}
.section h3 { margin: 0 0 10px; font-size: 15px; }
.muted { color: var(--muted); font-size: 12px; }
.center { text-align: center; display: block; }
.btn {
  background: var(--panel-solid); color: var(--text);
  border: 2px solid rgba(150,130,200,0.25); border-radius: 16px;
  padding: 10px 16px; font-weight: 800; font-size: 14px; font-family: inherit;
  cursor: pointer; transition: transform 0.12s; box-shadow: var(--shadow);
}
.btn:active { transform: scale(0.94); }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn-fun {
  background: linear-gradient(135deg, #ff6fa5, #ff9d6f); color: #fff; border: none;
}
.btn-danger { background: #ff5d6c; color: #fff; border: none; }
.btn.big { font-size: 17px; padding: 14px 28px; border-radius: 20px; }
.input {
  flex: 1; min-width: 0; background: var(--panel-solid); color: var(--text);
  border: 2px solid rgba(150,130,200,0.25); border-radius: 14px;
  padding: 10px 12px; font-size: 14px; font-family: inherit; outline: none;
}

/* ----- customize ----- */
.preview-sticky {
  position: sticky; top: 0; z-index: 5;
  background: var(--panel); backdrop-filter: blur(10px);
  border-radius: 22px; padding: 8px; margin-bottom: 12px; box-shadow: var(--shadow);
  display: flex; flex-direction: column; gap: 8px; align-items: stretch;
}
.mini-preview { position: relative; border-radius: 16px; overflow: hidden; }
.mini-preview canvas { position: absolute; inset: 0; }
.chip-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.chip {
  background: var(--panel-solid); color: var(--text);
  border: 2px solid rgba(150,130,200,0.2); border-radius: 999px;
  padding: 7px 13px; font-size: 13px; font-weight: 700; font-family: inherit;
  cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
  transition: all 0.15s;
}
.chip.active { border-color: var(--accent); background: rgba(255,111,165,0.14); transform: scale(1.05); }
.chip.locked { opacity: 0.55; }
.chip-icon { font-size: 15px; }
.swatch-row { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 8px; }
.swatch {
  width: 30px; height: 30px; border-radius: 50%; border: 3px solid transparent;
  cursor: pointer; transition: transform 0.12s;
}
.swatch.sel { border-color: var(--text); transform: scale(1.15); }
.slider-row { display: flex; align-items: center; gap: 10px; font-size: 12px; font-weight: 700; margin: 10px 0; }
.slider-row input { flex: 1; accent-color: var(--accent); height: 26px; }
.dna-row { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
.dna-code {
  flex: 1; background: rgba(150,130,200,0.12); border-radius: 12px; padding: 10px;
  font-size: 12px; word-break: break-all; user-select: all; -webkit-user-select: all;
}

/* ----- binder ----- */
.binder-head { display: flex; align-items: baseline; justify-content: space-between; padding: 4px 4px 10px; }
.binder-head h2 { margin: 0; }
.set-tracker {
  background: var(--panel); border-radius: 16px; padding: 10px 14px; margin-bottom: 10px;
  display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 700;
  box-shadow: var(--shadow);
}
.set-bar { flex: 1; height: 8px; border-radius: 4px; background: rgba(150,130,200,0.2); overflow: hidden; }
.set-bar > span { display: block; height: 100%; background: linear-gradient(90deg, #4cc56f, #7ec8ff); transition: width 0.4s; }
.set-done { color: #4cc56f; }
.binder-page { perspective: 1000px; }
.binder-page.flip-l .binder-grid { animation: flipL 0.32s ease; }
.binder-page.flip-r .binder-grid { animation: flipR 0.32s ease; }
@keyframes flipL { 50% { transform: rotateY(-14deg) scale(0.96); opacity: 0.5; } }
@keyframes flipR { 50% { transform: rotateY(14deg) scale(0.96); opacity: 0.5; } }
.binder-grid {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;
  background: var(--panel); border-radius: 22px; padding: 12px; box-shadow: var(--shadow);
}
.card {
  --rar: #9aa3ad;
  position: relative; overflow: hidden;
  background: var(--panel-solid); border: 3px solid var(--rar); border-radius: 16px;
  aspect-ratio: 3/4; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 4px; padding: 6px; cursor: pointer; font-family: inherit; color: var(--text);
  transition: transform 0.15s;
}
.card:active { transform: scale(0.94); }
.card-locked { filter: grayscale(1); opacity: 0.55; }
.card-empty { border-color: rgba(150,130,200,0.15); background: transparent; box-shadow: none; }
.card-icon { font-size: 30px; }
.card-name { font-size: 11px; font-weight: 800; text-align: center; line-height: 1.15; }
.card-rar { font-size: 9.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; }
.card-set { position: absolute; top: 4px; right: 6px; font-size: 11px; }
.holo-layer {
  position: absolute; inset: 0; pointer-events: none; opacity: 0.5; mix-blend-mode: overlay;
  background: radial-gradient(circle at calc(var(--mx, 0.5) * 100%) calc(var(--my, 0.5) * 100%),
    rgba(255,255,255,0.95), rgba(255,160,220,0.35) 30%, rgba(120,200,255,0.3) 55%, transparent 75%);
}
.card-secret { animation: rainbowBorder 2.2s linear infinite; }
@keyframes rainbowBorder {
  0% { border-color: #ff5d5d; box-shadow: 0 0 14px #ff5d5d66; }
  25% { border-color: #ffd25d; box-shadow: 0 0 14px #ffd25d66; }
  50% { border-color: #5dff8a; box-shadow: 0 0 14px #5dff8a66; }
  75% { border-color: #5dd2ff; box-shadow: 0 0 14px #5dd2ff66; }
  100% { border-color: #ff5dd2; box-shadow: 0 0 14px #ff5dd266; }
}
.binder-nav { display: flex; align-items: center; justify-content: space-between; padding: 12px 4px; }

/* ----- packs ----- */
.pack-row { display: flex; flex-wrap: wrap; gap: 12px; }
.pack-tile {
  --pc: #7ec8ff;
  flex: 1 1 150px; min-width: 150px;
  background: var(--panel-solid); border-radius: 20px; padding: 14px;
  display: flex; flex-direction: column; gap: 7px; align-items: center; text-align: center;
  border: 3px solid var(--pc); box-shadow: 0 6px 18px color-mix(in srgb, var(--pc) 35%, transparent);
}
.pack-art { font-size: 42px; filter: drop-shadow(0 4px 8px rgba(0,0,0,0.15)); }
.pack-holo .pack-art { animation: hueSpin 4s linear infinite; }
@keyframes hueSpin { to { filter: hue-rotate(360deg); } }
.odds { display: flex; flex-wrap: wrap; gap: 4px 10px; justify-content: center; font-size: 10px; font-weight: 800; }
.streak-cal { display: flex; gap: 6px; }
.streak-day {
  flex: 1; background: var(--panel-solid); border-radius: 12px; padding: 8px 2px;
  display: flex; flex-direction: column; align-items: center; gap: 3px;
  border: 2px solid rgba(150,130,200,0.2); font-weight: 800;
}
.streak-day.done { border-color: #ffb14e; background: rgba(255,177,78,0.15); }
.streak-day.today { box-shadow: 0 0 12px rgba(255,177,78,0.6); }
.sd-num { font-size: 9px; color: var(--muted); }
.sd-reward { font-size: 12px; }
.challenge {
  display: flex; align-items: center; gap: 10px; padding: 9px 0;
  border-bottom: 1px solid rgba(150,130,200,0.15);
}
.challenge:last-of-type { border-bottom: none; }
.ch-info { flex: 1; display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 700; }
.ch-bar { height: 7px; border-radius: 4px; background: rgba(150,130,200,0.2); overflow: hidden; }
.ch-bar > span { display: block; height: 100%; background: linear-gradient(90deg, #7ec8ff, #4cc56f); transition: width 0.3s; }

/* ----- overlays ----- */
.overlay {
  position: fixed; inset: 0; z-index: 50;
  background: rgba(30,20,55,0.72); backdrop-filter: blur(8px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.screen-shake { animation: shake 0.45s; }
@keyframes shake {
  0%, 100% { transform: translate(0,0); }
  20% { transform: translate(-10px, 6px); } 40% { transform: translate(9px, -7px); }
  60% { transform: translate(-7px, -5px); } 80% { transform: translate(6px, 5px); }
}
.modal {
  background: var(--bg-flat); border-radius: 26px; padding: 22px;
  width: min(360px, 92vw); display: flex; flex-direction: column; gap: 10px;
  color: var(--text); box-shadow: 0 20px 60px rgba(0,0,0,0.35);
}
.modal h2 { margin: 0 0 4px; }
.toggle {
  display: flex; align-items: center; justify-content: space-between;
  background: var(--panel-solid); border: 2px solid rgba(150,130,200,0.2);
  border-radius: 16px; padding: 12px 14px; font-size: 14px; font-weight: 800;
  font-family: inherit; color: var(--text); cursor: pointer;
}
.toggle .knob {
  width: 44px; height: 24px; border-radius: 12px; background: rgba(150,130,200,0.3);
  position: relative; transition: background 0.2s;
}
.toggle .knob::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 20px; height: 20px;
  border-radius: 50%; background: #fff; transition: left 0.2s;
}
.toggle.on .knob { background: #4cc56f; }
.toggle.on .knob::after { left: 22px; }

/* ----- intro ----- */
.intro-card {
  background: var(--bg-flat); border-radius: 28px; padding: 30px 24px;
  width: min(360px, 92vw); text-align: center; color: var(--text);
  display: flex; flex-direction: column; gap: 12px; align-items: center;
}
.intro-icon { font-size: 64px; animation: bob 2s ease-in-out infinite; }
@keyframes bob { 50% { transform: translateY(-8px) rotate(4deg); } }
.intro-card h2 { margin: 0; }
.intro-card p { margin: 0; color: var(--muted); line-height: 1.5; }
.intro-dots { display: flex; gap: 7px; }
.intro-dots span { width: 8px; height: 8px; border-radius: 50%; background: rgba(150,130,200,0.3); }
.intro-dots span.on { background: var(--accent); }

/* ----- pack opening ----- */
.pack-overlay { flex-direction: column; }
.tease, .reveal, .summary { display: flex; flex-direction: column; align-items: center; gap: 18px; }
.god-banner {
  font-size: 24px; font-weight: 900; color: #ffd75c;
  text-shadow: 0 0 20px #ffb14e; animation: pulse 0.7s ease-in-out infinite;
}
.pack-3d {
  --pc: #7ec8ff;
  width: min(240px, 64vw); aspect-ratio: 3/4.2;
  background: linear-gradient(150deg, var(--pc), color-mix(in srgb, var(--pc) 50%, #5a3f8a));
  border-radius: 18px; position: relative; cursor: grab; touch-action: none;
  display: flex; align-items: center; justify-content: center;
  transition: transform 0.1s;
}
.pack-face { display: flex; flex-direction: column; align-items: center; gap: 8px; color: #fff; }
.pack-emoji { font-size: 64px; filter: drop-shadow(0 6px 10px rgba(0,0,0,0.3)); }
.pack-face strong { font-size: 18px; text-shadow: 0 2px 6px rgba(0,0,0,0.3); }
.pack-brand { font-size: 10px; letter-spacing: 3px; opacity: 0.8; }
.tear-strip {
  position: absolute; top: 16px; left: 0; right: 0; height: 26px;
  background: rgba(255,255,255,0.25); color: rgba(255,255,255,0.9);
  display: flex; align-items: center; padding: 0 10px; font-size: 12px; overflow: hidden;
  clip-path: inset(0 calc(var(--tear, 0) * 100%) 0 0);
}
.squeeze-meter {
  position: absolute; bottom: 14px; left: 14px; right: 14px; height: 10px;
  background: rgba(0,0,0,0.25); border-radius: 5px; overflow: hidden;
}
.squeeze-meter > span { display: block; height: 100%; background: linear-gradient(90deg, #ffd75c, #ff6fa5); }
.tease-hint { color: #fff; font-weight: 700; opacity: 0.85; animation: pulse 1.6s ease-in-out infinite; margin: 0; }
.reveal-count { color: #fff; font-weight: 800; opacity: 0.7; }
.big-card {
  --rar: #9aa3ad;
  width: min(250px, 66vw); aspect-ratio: 3/4.2; perspective: 900px; cursor: pointer;
  border-radius: 20px;
}
.big-card-inner {
  position: relative; width: 100%; height: 100%;
  transform-style: preserve-3d; transition: transform 0.5s cubic-bezier(0.4, 1.6, 0.6, 1);
}
.big-card.flipped .big-card-inner { transform: rotateY(180deg); }
.big-card-back, .big-card-front {
  position: absolute; inset: 0; backface-visibility: hidden; -webkit-backface-visibility: hidden;
  border-radius: 20px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 8px;
}
.big-card-back {
  background: repeating-linear-gradient(45deg, #5a4f8a, #5a4f8a 14px, #4d4378 14px, #4d4378 28px);
  color: #fff; border: 4px solid #7a6fb5;
}
.big-card-back span { font-size: 52px; }
.big-card-front {
  transform: rotateY(180deg);
  background: var(--panel-solid, #fff); border: 5px solid var(--rar); color: #4a4063;
  box-shadow: 0 0 30px color-mix(in srgb, var(--rar) 60%, transparent);
}
.app.dark .big-card-front { color: #e8e2ff; }
.bc-icon { font-size: 66px; }
.bc-name { font-size: 20px; }
.bc-cat { font-size: 11px; color: #9a90b8; }
.bc-rar { font-size: 12px; font-weight: 900; text-transform: uppercase; letter-spacing: 1px; }
.bc-new {
  background: #4cc56f; color: #fff; font-size: 12px; font-weight: 900;
  padding: 3px 12px; border-radius: 999px; animation: pulse 1s ease-in-out infinite;
}
.bc-dupe { background: rgba(150,130,200,0.2); font-size: 12px; font-weight: 800; padding: 3px 12px; border-radius: 999px; }
.summary { background: var(--bg-flat); border-radius: 26px; padding: 22px; width: min(400px, 94vw); color: var(--text); }
.summary h2 { margin: 0; }
.summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; width: 100%; }
.card.mini { cursor: default; }

/* ----- confetti ----- */
.confetti-wrap { position: fixed; inset: 0; pointer-events: none; z-index: 60; }
.confetti-wrap span {
  position: absolute; left: 50%; top: 55%;
  border-radius: 2px; animation: confettiFly 1.3s ease-out forwards;
}
@keyframes confettiFly {
  0% { transform: translate(0, 0) rotate(0); opacity: 1; }
  45% { transform: translate(calc(var(--dx) * 0.7), var(--dy)) rotate(calc(var(--rot) * 0.5)); opacity: 1; }
  100% { transform: translate(var(--dx), 320px) rotate(var(--rot)); opacity: 0; }
}

/* ----- toasts ----- */
.toasts {
  position: fixed; top: calc(env(safe-area-inset-top, 0px) + 60px); left: 0; right: 0;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  pointer-events: none; z-index: 80;
}
.toast {
  background: rgba(40,32,70,0.92); color: #fff; font-size: 13px; font-weight: 700;
  padding: 10px 18px; border-radius: 999px; box-shadow: 0 8px 24px rgba(0,0,0,0.3);
  animation: toastIn 0.3s cubic-bezier(0.3, 1.6, 0.6, 1);
  max-width: 88vw; text-align: center;
}
@keyframes toastIn { from { transform: translateY(-16px) scale(0.8); opacity: 0; } }
`;
