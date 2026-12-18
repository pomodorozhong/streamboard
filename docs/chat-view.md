# Recent chat view: design spike

Status: spike for [#5](https://github.com/pomodorozhong/streamboard/issues/5), December 2026. The prototype in this branch works end to end with a fake chat source and with Twitch chat read anonymously. The main open question is which platform to build for first.

![The OBS page with fake chat over a dark and a bright background](images/chat-view-fake.jpg)

The OBS page (380 × 1080) with `CHAT=fake`, drawn over a dark and a bright stand-in for the stream.

## Goal

Show the last few viewer chat messages on the OBS page (`/?mirror`), on the same transparent page as the board, so OBS needs one Browser Source. If this view can replace the Twitch chat popout dock in OBS (probably the 146 MB browser page), it saves more memory than the Rust server did.

## Which server

The Rust server (`server-rs/`) is the one that runs for OBS: it uses 1 to 2 MB, against 46 to 80 MB for Node plus 25 MB for the `npm start` wrapper. The Node server (`src/server/`) is still the development server behind `npm run dev`, and the repo keeps the two in step by hand. So chat is built in both, with the same JSON on the wire, and the page cannot tell them apart. If a platform needs a lot of code (EventSub with login), it can be built in Rust only and the Node server can keep the fake source for development.

## Recommendation

Build Twitch first, in two steps.

1. **Now (this branch): anonymous Twitch IRC.** No account, app registration, or token. It is a live push connection, so there is no quota and no polling delay. It gives name colours, emote positions, badge names, bits, `/me`, and moderator deletes and timeouts. The catch: anonymous `justinfan` login is described only on Twitch's developer forum, not in the official docs, so Twitch could turn it off.
2. **Later, if anonymous IRC stops working or the view needs more:** EventSub `channel.chat.message` over WebSocket, with a user token from the Device Code flow. This is Twitch's recommended way, and the official docs say IRC has limitations compared with it.

YouTube is possible but costs more to run: chat must be fetched through an API with a daily quota, which on the default quota covers only a few stream hours a day (see the numbers below), and its messages carry no structured emoji. Choose it only if streaming moves to YouTube.

The README's notes say the OBS setup has a Twitch chat popout dock, so Twitch is likely the platform in use, but that is for the user to confirm.

## Twitch

### Two ways to read chat

| | IRC over WebSocket or TCP | EventSub `channel.chat.message` |
|---|---|---|
| Endpoint | `wss://irc-ws.chat.twitch.tv:443`, or `irc.chat.twitch.tv:6697` (TLS) and `:6667` (plain) | `wss://eventsub.wss.twitch.tv/ws`, plus `POST /helix/eventsub/subscriptions` |
| Login | `PASS oauth:<token>` and `NICK <login>` with scope `chat:read`; or anonymous `NICK justinfanNNNNN` (forum only) | User access token with `user:read:chat`; its user must match the `user_id` in the condition |
| Official status | "Legacy"; "it is recommended that you use EventSub subscriptions and API calls instead" | Preferred |
| Keepalive | Server sends `PING :tmi.twitch.tv`; answer `PONG` with the same text or it disconnects | Keepalive messages within `keepalive_timeout_seconds` (10 to 600); WebSocket Ping frames need Pong |
| Planned restart | `RECONNECT` command: reconnect and rejoin | `session_reconnect` with a `reconnect_url`, about 30 s before close; subscriptions carry over |
| Startup rule | None | Must subscribe within 10 s of the welcome message, or the server closes with code 4003 |
| Gaps | Messages during a drop are lost | Same: a dropped (not reconnected) session loses events and must resubscribe |
| Limits | 20 joins per 10 s, 20 auth attempts per 10 s, 100 joined channels | 3 WebSocket connections per user token, 300 subscriptions each, `max_total_cost` 10 |

Sending messages (not needed here) is limited to 20 per 30 seconds for a normal account, 100 as broadcaster or moderator.

### Data in a message

- **Name colour:** IRC tag `color`, or EventSub `color`, as `#RRGGBB`. Both "may be empty" when the user never set one. The view then picks a colour from the name, so the same person keeps the same colour, and lifts dark colours toward white so a navy name still shows over the stream (`nameColor` in `src/shared/chat.ts`).
- **Emotes:** IRC tag `emotes`, such as `25:0-4,12-16/1902:6-10`: emote ID and positions. Positions count Unicode code points, which the prototype tests with Chinese text and emoji before an emote. EventSub instead sends ordered `fragments` of type `text`, `emote`, `cheermote`, `mention` or `gif`, each emote with `id`, `emote_set_id`, `owner_id` and `format` (`static`, `animated`). Either way the image comes from the CDN template that Get Global Emotes returns, `https://static-cdn.jtvnw.net/emoticons/v2/{{id}}/{{format}}/{{theme_mode}}/{{scale}}`; the prototype uses `default/dark/2.0`. Third-party emotes (7TV, BetterTTV, FrankerFaceZ) are not in either feed and are out of scope.
- **Badges:** IRC tag `badges` (`moderator/1,subscriber/6`) or EventSub `badges` (`set_id`, `id`, `info`). Both give only names; the images come from Get Global Chat Badges and Get Channel Chat Badges (`image_url_1x` at 18 px, `2x`, `4x`), which need a user or app token. Without a token the view draws known badges as small labels (HOST, MOD, VIP, SUB).
- **Other:** `/me` (wrapped in `\x01ACTION … \x01`), `bits`, reply parents, and for EventSub `message_type` (channel point highlights, Power-ups) and shared-chat `source_*` fields. Moderator actions arrive as `CLEARMSG` (one message, `target-msg-id`) and `CLEARCHAT` (one user with `target-user-id`, or the whole chat) on IRC with the `twitch.tv/commands` capability; EventSub has separate `channel.chat.message_delete` and `channel.chat.clear_user_messages` subscriptions.

### Login and tokens, for the EventSub step

- Register an app in the Twitch developer console to get a client ID. Use the **Device Code** grant flow with a **public** client, so no client secret sits on the Mac: the server prints a code and a URL, and the user approves on any device.
- Access tokens expire (`expires_in`); refresh with `POST https://id.twitch.tv/oauth2/token`, `grant_type=refresh_token`. Store the new refresh token each time, since it may change. Refresh tokens of a public client expire 30 days after they were issued, so a login lasts about a month and then the user approves again.
- Validate the token with `GET https://id.twitch.tv/oauth2/validate` at startup and every hour; Twitch requires this and audits for it. On a 401, stop the session and ask for a new login.
- In Rust this step adds a TLS library, a WebSocket client, and an HTTP client (for example `rustls`, `tokio-tungstenite`, and `hyper` with TLS). That is likely an extra megabyte or two of binary and memory; it has not been measured.

## YouTube

- **Finding the chat:** each broadcast has its own `liveChatId`, from `videos.list` (`liveStreamingDetails.activeLiveChatId`, filled only while the video is live with chat on; 1 unit) or `liveBroadcasts.list` for your own broadcasts (needs OAuth; 1 unit). So the server must look it up again for every stream.
- **Reading:** `liveChatMessages.list` returns messages, a `nextPageToken`, and `pollingIntervalMillis`, how long to wait before the next call. `liveChatMessages.streamList` (`GET https://youtube.googleapis.com/youtube/v3/liveChat/messages/stream`) is a server-streaming form of the same call, which the docs recommend "to reduce polling and avoid exceeding your quota". Each stream is short: the server closes it after about 10 seconds, so the client calls it again in a loop with the latest `nextPageToken`. A first call without a page token returns up to 75 recent messages, not older history.
- **Login:** public chats can be read with an **API key** or OAuth; members-only and other private chats need OAuth (`youtube.readonly` or wider). An API key never expires and needs no consent screen, so it is the simple choice for reading. If OAuth is used, a Google Cloud app left in "Testing" status gets refresh tokens that expire after 7 days.
- **Quota:** the default is 10,000 units a day. `liveChatMessages.list` and `streamList` cost 5 units per call. If `list` is called every 5 seconds, that is 720 calls and 3,600 units an hour, so the quota lasts about 2.8 stream hours a day. With `streamList`, about one call per 10 seconds is 360 calls and 1,800 units an hour, about 5.5 hours a day. (These assume a call every 5 and 10 seconds; the docs give no typical `pollingIntervalMillis`. A quota increase can be requested from Google with an audit.)
- **Data:** `snippet.type` (`textMessageEvent`, `superChatEvent`, `superStickerEvent`, `newSponsorEvent`, `memberMilestoneChatEvent`, gifts, `tombstone` for deleted messages, `userBannedEvent`), `snippet.displayMessage`, `textMessageDetails.messageText`, `superChatDetails` (`amountMicros`, `currency`, `amountDisplayString`, `userComment`, `tier`), and `authorDetails` (`displayName`, `channelId`, `profileImageUrl`, `isChatOwner`, `isChatModerator`, `isChatSponsor`, `isVerified`). There is no name colour, so the view would pick one per name. The resource docs describe no emoji or custom emoji structure; text is a plain string, so custom emoji would show as their text form. Super Sticker images are "not available through the API", only `altText`.

## Design

### ChatMessage shape

Defined in `src/shared/chat.ts` and mirrored in `server-rs/src/chat/mod.rs`:

```ts
type ChatPart = { type: 'text'; text: string } | { type: 'emote'; text: string; url: string }
type ChatBadge = { id: string; title: string; url?: string }
type ChatMessage = {
  id: string                       // platform's message ID, used for deletes
  platform: 'twitch' | 'youtube' | 'fake'
  at: number                       // ms since 1970, from the platform
  author: { id: string; name: string; color?: string; badges: ChatBadge[] }
  parts: ChatPart[]                // text and emotes in order
  action?: boolean                 // Twitch /me
  paid?: { label: string; tier?: number } // "100 bits", "$5.00" Super Chat
}
```

Emotes are resolved to URLs on the server, so the page never needs to know a platform. Badges carry a `url` when a platform gives one (YouTube never; Twitch only with a token) and fall back to a label by `id`.

### Adapter interface

`src/server/chat/adapter.ts`:

```ts
interface ChatAdapter {
  readonly platform: ChatPlatform
  readonly label: string            // for the startup log
  start(emit: (event: LiveChatEvent) => void): void
  stop(): void
}
type LiveChatEvent =
  | { type: 'message'; message: ChatMessage }
  | { type: 'delete'; id: string }
  | { type: 'clear'; authorId?: string }
```

An adapter logs in, reconnects by itself with a growing delay (1 s doubling to 60 s, reset after a successful join), treats six silent minutes as a dead connection, and never throws out of `start`. In Rust an adapter is an `async fn run(hub, …)` task. The `CHAT` setting picks one: unset for none, `fake`, or `twitch:<channel>`. A YouTube adapter would be `youtube:<video id>` and loop on `streamList`.

### Hub and SSE endpoint

The hub (`src/server/chat/hub.ts`, `server-rs/src/chat/hub.rs`) keeps the last 50 messages in memory, applies deletes and clears to them, and passes each event to every listener. A delete or clear that matched nothing is not sent on.

`GET /api/chat/events` is its own Server-Sent Events stream: first `{"type":"snapshot","messages":[…]}`, then one `message`, `delete` or `clear` event per change, and a comment ping every 20 seconds. In Rust the events go through a `broadcast` channel as ready-made JSON; a listener more than 64 events behind gets a fresh snapshot instead of missing messages. Chat never enters `State` or `data/state.json`, which are sent and saved whole on every board change.

### The page

`src/client/use-chat.ts` follows the stream, and `src/client/chat-view.tsx` draws it at the bottom of `/?mirror`, below the widgets: newest at the bottom, older lines fading out at the top, as many as fit in 38% of the height. Each new line slides in (off when the system asks for reduced motion). Long names are cut with an ellipsis; long messages wrap. `/?mirror&chat=off` hides chat, for a scene that shows only the board. The control page does not show chat.

### Token storage (for a logged-in adapter)

- Settings that are not secret (`CHAT`, a Twitch client ID) go in environment variables, like `PORT`.
- Tokens (access and refresh, or a YouTube API key) go in `data/chat-auth.json`, which is already untracked because `data/` is in `.gitignore`. Write it with mode `0600`, replace it atomically as `state.json` is, and never log it. An environment variable (`TWITCH_TOKEN`, `YOUTUBE_API_KEY`) can override it.
- Tokens never go in `State`, `state.json`, the SSE streams, or the page.

### Memory budget

- **Server:** 50 messages at Twitch's 500-character maximum, with parts and names, are well under 100 KB. Measured on 2026-12-18 with `vmmap --summary` (physical footprint) on the Rust release build: 1.1 MB with chat off, 2.7 MB after hours of fake chat, and 3.0 MB while reading a very busy Twitch channel anonymously with two pages listening. The Node server read the same channel at about 49 MB resident, about what it uses without chat.
- **OBS page:** at most 50 list items, plus emote images that the browser caches by URL. This should add little to the about 75 MB the Browser Source already costs, but it has not been measured in OBS yet.
- **The win:** deleting the Twitch chat popout dock (Docks → Custom Browser Docks, not just closing it) would free its page, probably the 146 MB one.

## Not done in the spike

- A YouTube adapter, and EventSub login for Twitch.
- Badge images and third-party emotes.
- Checking the look in OBS itself, and measuring the Browser Source's memory with chat on.
- Showing chat on the control page, or settings for how many lines to show.

## Sources

Twitch, read December 2026:

- IRC concepts (endpoints, login, PING, RECONNECT, recommendation to use EventSub): https://dev.twitch.tv/docs/chat/irc/
- Chat overview and rate limits: https://dev.twitch.tv/docs/chat/
- IRC tags (`color`, `emotes`, `badges`, `bits`, CLEARMSG, CLEARCHAT): https://dev.twitch.tv/docs/irc/tags/
- EventSub `channel.chat.message`: https://dev.twitch.tv/docs/eventsub/reference/chat
- EventSub WebSockets (welcome, keepalive, reconnect, limits): https://dev.twitch.tv/docs/eventsub/handling-websocket-events/
- Refreshing tokens: https://dev.twitch.tv/docs/authentication/refresh-tokens/
- Validating tokens: https://dev.twitch.tv/docs/authentication/validate-tokens/
- Emotes and badges API (CDN template, badge images): https://dev.twitch.tv/docs/api/reference/chat
- Anonymous `justinfan` login (developer forum, not official docs): https://discuss.dev.twitch.com/t/anonymous-connection-using-justinfan/2046

YouTube, read December 2026:

- `liveChatMessages.list`: https://developers.google.com/youtube/v3/live/docs/liveChatMessages/list
- `liveChatMessages.streamList`: https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList
- LiveChatMessage resource: https://developers.google.com/youtube/v3/live/docs/liveChatMessages
- Quota costs: https://developers.google.com/youtube/v3/determine_quota_cost
- `videos` resource (`activeLiveChatId`): https://developers.google.com/youtube/v3/docs/videos
- Google OAuth refresh token expiry: https://developers.google.com/identity/protocols/oauth2#expiration
