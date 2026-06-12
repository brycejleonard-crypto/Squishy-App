# 🧪 Squish Lab

A touch-first squishy fidget collector game — soft-body canvas physics, a layered
material system, pack opening with fake currency, and a card binder. Built as a
single-file React prototype (`src/App.jsx`).

## Run it

```bash
npm install
npm run dev
```

Open the printed URL on desktop (mouse works) or your phone on the same network
(`npm run dev` binds to all interfaces) for the full multi-touch experience.

## What's inside

- **Play** — squish, stretch, pinch, poke and fling a soft-body squishy with
  squash-and-stretch wall bounces, reactive faces, particles, synthesized Web
  Audio sounds and haptics. Squishing earns Goo Points (GP).
- **Customize** — layered builder: Core × Body material × Skin finish, plus
  shapes, color modes (heat map / mood / chameleon…), face builder with a
  personality slider, accessories, sliders, "Surprise Me", and shareable
  **DNA codes**.
- **Packs** — Standard / Holo / Mystery Box with transparent pull odds, swipe-to-tear
  and squeeze-to-burst opening rituals, rarity fanfare (screen shake, confetti,
  rainbow Secret Rare bursts), God Pack events, and duplicate→GP conversion.
- **Binder** — 3×3 card pages with flip animation, tilt/pointer holo shimmer,
  set completion rewards, and "???" silhouettes for undiscovered items.
- **Retention** — daily login streaks with calendar, daily free pack, 3 daily
  challenges, squishy XP levels with visual flair, and a gentle care mechanic.
- **7 hidden easter eggs.** No spoilers here — experiment!

Progress persists via the `window.storage` API when available (artifact host),
falling back to `localStorage` for standalone builds.

`// DEPLOY:` comments mark where the production version would add real payments
(Stripe), server-side saves/accounts, leaderboards/DNA sharing backend, and paid-pack
odds disclosure. All currency in this prototype is fake — no real payments.
