# streamboard

A small web board for streaming. You run it from your phone or browser, and OBS shows the same board through a Browser Source. The board is a list of widgets you can add, remove, and reorder; today there are three kinds:

- **Timer**: a big countdown or stopwatch with Start/Pause, Reset, and a length field (type `25`, `25:00`, or `1:30:00`). A countdown stops at 0:00, or with "Keep counting past 0" on, keeps running and shows how far over it is, such as `-1:23`.
- **Text line**: one line of text, such as your goal, in three sizes.
- **Tally**: a labeled counter (deaths, wins, pages) with + and − buttons that move by a step you choose (1 by default), and an optional "out of" number, shown as `3 / 10` and turning green once reached.

The state lives in a small Node server, not in the page, so every open copy (your phone, your browser, OBS) shows the same thing and it survives restarts.

## Run it

Needs Node 23.6 or later (the server runs TypeScript directly).

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Then open:

- `http://localhost:4321/` to control the board. From a phone on the same Wi-Fi, use your Mac's local address instead of `localhost`, like `http://192.168.1.20:4321/`.
- `http://localhost:4321/?mirror` for display only.

Set `PORT`, `HOST`, or `STATE_FILE` to change the port, the address it listens on (default `0.0.0.0`, so other devices on your network can reach it), or where state is saved (default `data/state.json`).

### Rust server (uses less memory)

`server-rs/` has the same server written in Rust. It serves the same page and API and reads and writes the same `data/state.json`, so you can switch between the two at any time. It uses about 2 MB of memory, against about 46–80 MB for Node. Build it once with [Rust](https://rustup.rs) installed, after `npm run build`:

```bash
cargo build --release --manifest-path server-rs/Cargo.toml
```

Then start the binary directly (not through `npm`, which keeps an extra process of about 25 MB running):

```bash
server-rs/target/release/streamboard
```

The same `PORT`, `HOST`, and `STATE_FILE` settings apply. The binary finds `dist/` and `data/` from where it was built, so build it inside this checkout.

## Recent chat (spike)

The mirror page can show the last few chat messages under the board. Pick a chat source with the `CHAT` setting when you start either server:

- `CHAT=fake` sends made-up messages (emotes, name colours, long names, Chinese and Japanese text), so you can try the view with no account or network.
- `CHAT=twitch:<channel>` reads that Twitch channel's chat, logged in anonymously and read-only. It needs no token, but Twitch does not document anonymous login, so it may stop working.

Without `CHAT` there is no chat. Add `&chat=off` to the mirror URL (`/?mirror&chat=off`) to leave chat off one page. Chat is kept in memory only, never in `data/state.json`. The design, and how Twitch and YouTube compare, is in [docs/chat-view.md](docs/chat-view.md).

## OBS

Add a **Browser** source with URL `http://localhost:4321/?mirror` and the width and height you want (for example 1080 × 1920 for portrait). The mirror page has a transparent background and draws only the widgets, scaled to the source size. It reconnects on its own if the server restarts.

## Develop

```bash
npm run dev
```

This runs the server with `--watch` and the Vite dev server on port 5173, which forwards `/api` to the server. `npm run check` runs the type check, lint, and tests.

## How it works

- `src/shared/state.ts` has the state, the actions, and the reducer that applies them. Both the server and the page use it.
- `src/server/index.ts` serves the built page plus `GET /api/state`, `GET /api/events` (Server-Sent Events with the full state on every change), `POST /api/action`, and `GET /api/chat/events` (Server-Sent Events for recent chat, separate from the board).
- `src/shared/chat.ts` has the chat message shape. A chat source is an adapter in `src/server/chat/` (and `server-rs/src/chat/`); the hub there keeps the last 50 messages.
- A timer is stored as when it started and how much time had already passed, not as a ticking number, so each screen works out the time from its own clock (corrected by the server's clock) and nothing is sent every second.
- To add a new widget kind, add it to `Widget` and `newWidget` in `src/shared/state.ts`, its actions to the reducer, and a component in `src/client/widgets/`. Make the same change in `server-rs/src/state.rs`, which is a port of that file for the Rust server, and run `cargo test --manifest-path server-rs/Cargo.toml`.
