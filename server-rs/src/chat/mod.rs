//! Recent chat: the Rust version of `src/server/chat/` and `src/shared/chat.ts`.
//!
//! An adapter reads one platform's chat and sends `LiveEvent`s to the `Hub`, which keeps the last 50 messages in
//! memory (never on disk, never in the board `State`) and passes each event on to every `/api/chat/events` stream.
//! The JSON shapes match `src/shared/chat.ts` field for field.

pub mod fake;
pub mod hub;
pub mod twitch;

use serde::Serialize;

pub const CHAT_HISTORY: usize = 50;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ChatPart {
    Text { text: String },
    Emote { text: String, url: String },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChatBadge {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Author {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub badges: Vec<ChatBadge>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Paid {
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tier: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChatMessage {
    pub id: String,
    pub platform: &'static str,
    pub at: i64,
    pub author: Author,
    pub parts: Vec<ChatPart>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub action: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paid: Option<Paid>,
}

/// Every event an adapter can send; the hub makes the snapshot itself.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum LiveEvent {
    Message { message: ChatMessage },
    /// A moderator deleted one message.
    Delete { id: String },
    /// A moderator cleared the chat (no author) or timed out or banned one user.
    Clear {
        #[serde(rename = "authorId", skip_serializing_if = "Option::is_none")]
        author_id: Option<String>,
    },
}

/// 1 s, 2 s, 4 s, … up to 60 s: how long to wait before reconnect attempt `n` (0-based).
pub fn backoff(attempt: u32) -> std::time::Duration {
    std::time::Duration::from_millis((1000u64 << attempt.min(6)).min(60_000))
}

/// Which chat source the `CHAT` setting picks: unset for none, `fake`, or `twitch:<channel>`.
pub enum Source {
    Fake,
    Twitch(String),
}

pub fn source_from(setting: Option<&str>) -> Result<Option<Source>, String> {
    let Some(value) = setting.map(str::trim).filter(|v| !v.is_empty()) else { return Ok(None) };
    if value == "fake" {
        return Ok(Some(Source::Fake));
    }
    if let Some(channel) = value.strip_prefix("twitch:") {
        let channel = channel.trim_start_matches('#').to_ascii_lowercase();
        let valid = (1..=25).contains(&channel.len()) && channel.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
        return if valid { Ok(Some(Source::Twitch(channel))) } else { Err(format!("Not a Twitch channel name: {channel}")) };
    }
    Err(format!("Unknown CHAT setting \"{value}\": use fake or twitch:<channel>"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn events_serialize_like_the_typescript_types() {
        let e = LiveEvent::Clear { author_id: Some("42".into()) };
        assert_eq!(serde_json::to_value(&e).unwrap(), json!({ "type": "clear", "authorId": "42" }));
        let e = LiveEvent::Clear { author_id: None };
        assert_eq!(serde_json::to_value(&e).unwrap(), json!({ "type": "clear" }));
        let m = ChatMessage {
            id: "m1".into(),
            platform: "twitch",
            at: 1,
            author: Author { id: "u".into(), name: "Ann".into(), color: None, badges: vec![] },
            parts: vec![ChatPart::Emote { text: "Kappa".into(), url: "u".into() }],
            action: false,
            paid: None,
        };
        assert_eq!(
            serde_json::to_value(LiveEvent::Message { message: m }).unwrap(),
            json!({
                "type": "message",
                "message": {
                    "id": "m1", "platform": "twitch", "at": 1,
                    "author": { "id": "u", "name": "Ann", "badges": [] },
                    "parts": [{ "type": "emote", "text": "Kappa", "url": "u" }]
                }
            })
        );
    }

    #[test]
    fn backoff_doubles_up_to_a_minute() {
        let ms: Vec<u128> = [0, 1, 2, 5, 6, 20].iter().map(|&n| backoff(n).as_millis()).collect();
        assert_eq!(ms, [1000, 2000, 4000, 32000, 60000, 60000]);
    }

    #[test]
    fn reads_the_chat_setting() {
        assert!(source_from(None).unwrap().is_none());
        assert!(source_from(Some(" ")).unwrap().is_none());
        assert!(matches!(source_from(Some("fake")), Ok(Some(Source::Fake))));
        assert!(matches!(source_from(Some("twitch:#SomeChannel")), Ok(Some(Source::Twitch(c))) if c == "somechannel"));
        assert!(source_from(Some("twitch:bad name!")).is_err());
        assert!(source_from(Some("youtube:abc")).is_err());
    }
}
