//! The Rust version of `src/server/index.ts`: serves the built page and the same tiny API.
//!   GET  /api/state   current state as JSON
//!   GET  /api/events  Server-Sent Events, one `data:` line with the full state on every change
//!   POST /api/action  apply one action (JSON body), answers with the new state
//!   GET  /api/chat/events  Server-Sent Events for recent chat: a snapshot of the last 50 messages, then one
//!                          event per new, deleted or cleared message. Separate from the board (see `chat/`).
//!
//! It runs on one thread. The state sits behind a `watch` channel: every SSE
//! stream and the saver wait on it, and a burst of changes is sent and saved
//! once as the latest state.

mod chat;
mod state;

use std::convert::Infallible;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, State as AppState};
use axum::http::{header, HeaderValue, Method, StatusCode, Uri};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::json;
use tokio::sync::watch;

use crate::chat::hub::Hub;
use crate::state::{initial_state, parse_action, State};

#[derive(Clone)]
struct App {
    tx: Arc<watch::Sender<State>>,
    dist: Arc<PathBuf>,
    chat: Arc<Hub>,
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn payload(state: &State) -> serde_json::Value {
    json!({ "state": state, "serverNow": now_ms() })
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, no_store(), Json(json!({ "error": message }))).into_response()
}

fn no_store() -> [(header::HeaderName, &'static str); 1] {
    [(header::CACHE_CONTROL, "no-store")]
}

async fn get_state(AppState(app): AppState<App>) -> Response {
    (no_store(), Json(payload(&app.tx.borrow()))).into_response()
}

async fn post_action(AppState(app): AppState<App>, body: Bytes) -> Response {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&body) else {
        return error(StatusCode::BAD_REQUEST, "invalid JSON");
    };
    let Some(action) = parse_action(value) else {
        return error(StatusCode::BAD_REQUEST, "unknown action");
    };
    let now = now_ms();
    app.tx.send_if_modified(|s| s.apply(action, now));
    (no_store(), Json(payload(&app.tx.borrow()))).into_response()
}

async fn events(AppState(app): AppState<App>) -> impl IntoResponse {
    let rx = app.tx.subscribe();
    // The first item is the current state; after that, one item per change.
    let stream = futures_util::stream::unfold((rx, true), |(mut rx, first)| async move {
        if !first && rx.changed().await.is_err() {
            return None;
        }
        let data = payload(&rx.borrow_and_update()).to_string();
        Some((Ok::<_, Infallible>(Event::default().data(data)), (rx, false)))
    });
    // A comment line every 20s keeps proxies and OBS from dropping an idle stream.
    let sse = Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)).text("ping"));
    (no_store(), sse)
}

async fn chat_events(AppState(app): AppState<App>) -> impl IntoResponse {
    use tokio::sync::broadcast::error::RecvError;
    let (snapshot, rx) = app.chat.subscribe();
    // The first item is the snapshot; after that, one item per event. A listener that falls too far behind
    // starts again from a fresh snapshot rather than missing messages.
    let stream = futures_util::stream::unfold((app.chat, rx, Some(snapshot)), |(hub, mut rx, pending)| async move {
        if let Some(data) = pending {
            return Some((Ok::<_, Infallible>(Event::default().data(data)), (hub, rx, None)));
        }
        match rx.recv().await {
            Ok(data) => Some((Ok(Event::default().data(&*data)), (hub, rx, None))),
            Err(RecvError::Lagged(_)) => {
                let (snapshot, fresh) = hub.subscribe();
                Some((Ok(Event::default().data(snapshot)), (hub, fresh, None)))
            }
            Err(RecvError::Closed) => None,
        }
    });
    let sse = Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)).text("ping"));
    (no_store(), sse)
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript",
        "css" => "text/css",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "json" => "application/json",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// Serves a file from dist/, falling back to index.html for unknown paths, as the Node server does.
async fn static_file(AppState(app): AppState<App>, method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    if uri.path().starts_with("/api/") {
        return error(StatusCode::NOT_FOUND, "not found");
    }
    let rel = Path::new(uri.path().trim_start_matches('/'));
    if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return error(StatusCode::NOT_FOUND, "not found");
    }
    let mut file = app.dist.join(rel);
    if tokio::fs::metadata(&file).await.map_or(true, |m| m.is_dir()) {
        file = app.dist.join("index.html");
    }
    let Ok(bytes) = tokio::fs::read(&file).await else {
        return (StatusCode::NOT_FOUND, "Not built yet: run `npm run build`.").into_response();
    };
    let is_html = file.extension().is_some_and(|e| e == "html");
    let cache = if is_html { "no-store" } else { "public, max-age=31536000, immutable" };
    let mut res = Response::new(if method == Method::HEAD { Body::empty() } else { Body::from(bytes) });
    let headers = res.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(&file)));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    res
}

fn load(file: &Path) -> State {
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|err| {
            eprintln!("Ignoring {}: unexpected shape ({err})", file.display());
            initial_state()
        }),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => initial_state(),
        Err(err) => {
            eprintln!("Could not read {}: {err}", file.display());
            initial_state()
        }
    }
}

/// Saves after every change, each time to a temp file then renamed, so the file is never half written.
async fn saver(mut rx: watch::Receiver<State>, file: PathBuf) {
    while rx.changed().await.is_ok() {
        let snapshot = serde_json::to_string_pretty(&*rx.borrow_and_update()).expect("state serializes");
        let tmp = file.with_extension("json.tmp");
        let result = async {
            if let Some(dir) = file.parent() {
                tokio::fs::create_dir_all(dir).await?;
            }
            tokio::fs::write(&tmp, snapshot).await?;
            tokio::fs::rename(&tmp, &file).await
        }
        .await;
        if let Err(err) = result {
            eprintln!("Could not save state: {err}");
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("repo root").to_path_buf();
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4321);
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".into());
    let file = std::env::var_os("STATE_FILE").map_or_else(|| root.join("data/state.json"), PathBuf::from);

    let (tx, rx) = watch::channel(load(&file));
    tokio::spawn(saver(rx, file));
    let chat = Arc::new(Hub::default());
    match chat::source_from(std::env::var("CHAT").ok().as_deref()) {
        Ok(None) => {}
        Ok(Some(chat::Source::Fake)) => {
            println!("chat: fake chat, one message every 2500 ms");
            tokio::spawn(chat::fake::run(chat.clone(), Duration::from_millis(2500)));
        }
        Ok(Some(chat::Source::Twitch(channel))) => {
            println!("chat: twitch #{channel} (anonymous, read-only)");
            tokio::spawn(chat::twitch::run(chat.clone(), channel));
        }
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(2);
        }
    }
    let app = App { tx: Arc::new(tx), dist: Arc::new(root.join("dist")), chat };

    let router = Router::new()
        .route("/api/state", get(get_state))
        .route("/api/events", get(events))
        .route("/api/action", post(post_action))
        .route("/api/chat/events", get(chat_events))
        .fallback(static_file)
        .layer(DefaultBodyLimit::max(64 * 1024))
        .with_state(app);

    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await.expect("bind");
    println!("streamboard (rust) on http://localhost:{port}  (mirror: http://localhost:{port}/?mirror)");
    axum::serve(listener, router)
        .with_graceful_shutdown(async { tokio::signal::ctrl_c().await.ok(); })
        .await
        .expect("serve");
}
