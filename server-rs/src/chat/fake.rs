//! Made-up chat that needs no account or network, a port of `src/server/chat/fake.ts`. Start with `CHAT=fake`.

use std::sync::Arc;
use std::time::Duration;

use super::hub::Hub;
use super::{Author, ChatBadge, ChatMessage, ChatPart, LiveEvent, Paid};

/// Percent-encodes like JavaScript's `encodeURIComponent`, for the inline SVG emotes.
fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A small round face as an inline SVG, the same one the Node server draws.
pub fn fake_emote_url(fill: &str, mouth: &str) -> String {
    let m = match mouth {
        "smile" => r##"<path d="M9 17q5 5 10 0" stroke="#222" stroke-width="2" fill="none" stroke-linecap="round"/>"##,
        "open" => r##"<ellipse cx="14" cy="18.5" rx="3.5" ry="3" fill="#222"/>"##,
        _ => r##"<path d="M9.5 18h9" stroke="#222" stroke-width="2" stroke-linecap="round"/>"##,
    };
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="{fill}"/><circle cx="10" cy="11" r="2" fill="#222"/><circle cx="18" cy="11" r="2" fill="#222"/>{m}</svg>"##
    );
    format!("data:image/svg+xml,{}", encode_uri_component(&svg))
}

fn emote(word: &str) -> Option<String> {
    match word {
        "PogFace" => Some(fake_emote_url("#ffcc33", "open")),
        "HappyBlob" => Some(fake_emote_url("#7ee081", "smile")),
        "Meh" => Some(fake_emote_url("#9ab0ff", "flat")),
        _ => None,
    }
}

/// Name, colour, badges, text, `/me`, paid label.
type Sample = (&'static str, Option<&'static str>, &'static [&'static str], &'static str, bool, Option<&'static str>);

const SAMPLES: &[Sample] = &[
    ("pomodoro_fan", Some("#ff7f50"), &["subscriber"], "hello chat HappyBlob", false, None),
    ("小番茄", Some("#1e90ff"), &[], "今天要打到第幾關？加油！", false, None),
    ("NightOwlNavy", Some("#000080"), &[], "my name colour is navy, can you still read it?", false, None),
    ("ModeratorMika", Some("#00ff7f"), &["moderator"], "reminder: be nice in chat Meh", false, None),
    (
        "ThisIsAVeryLongDisplayNameThatGoesOnAndOn_2026",
        None,
        &["subscriber", "vip"],
        "long names should wrap or cut off without breaking the layout",
        false,
        None,
    ),
    ("ゆきうさぎ", Some("#ff69b4"), &[], "こんばんは！ PogFace PogFace", false, None),
    ("lurker42", None, &[], "PogFace", false, None),
    ("pomodorozhong", Some("#9146ff"), &["broadcaster"], "thanks for watching everyone", false, None),
    ("cheer_bot_fan", Some("#ffd700"), &[], "take my bits HappyBlob", false, Some("100 bits")),
    ("dancer", Some("#c71585"), &[], "does a little dance", true, None),
    (
        "Wall_of_Text",
        Some("#228b22"),
        &[],
        "this is a deliberately long message to see how the view wraps several lines of text when someone types a whole paragraph into chat in one go, which happens more than you would think HappyBlob",
        false,
        None,
    ),
    ("路人甲", Some("#daa520"), &[], "這個計時器好可愛 Meh 哈哈哈", false, None),
];

fn badge_title(id: &str) -> &'static str {
    match id {
        "moderator" => "Moderator",
        "subscriber" => "Subscriber",
        "vip" => "VIP",
        _ => "Broadcaster",
    }
}

/// Turns whole words that name a fake emote into emote parts.
pub fn split_emotes(text: &str) -> Vec<ChatPart> {
    let mut parts = Vec::new();
    let mut buf = String::new();
    for (i, word) in text.split(' ').enumerate() {
        if i > 0 {
            buf.push(' ');
        }
        match emote(word) {
            Some(url) => {
                if !buf.is_empty() {
                    parts.push(ChatPart::Text { text: std::mem::take(&mut buf) });
                }
                parts.push(ChatPart::Emote { text: word.into(), url });
            }
            None => buf.push_str(word),
        }
    }
    if !buf.is_empty() {
        parts.push(ChatPart::Text { text: buf });
    }
    parts
}

pub fn sample_message(n: usize, now: i64) -> ChatMessage {
    let (name, color, badges, text, action, paid) = SAMPLES[n % SAMPLES.len()];
    ChatMessage {
        id: format!("fake-{n}"),
        platform: "fake",
        at: now,
        author: Author {
            id: format!("fake-user-{name}"),
            name: name.into(),
            color: color.map(Into::into),
            badges: badges.iter().map(|&id| ChatBadge { id: id.into(), title: badge_title(id).into(), url: None }).collect(),
        },
        parts: split_emotes(text),
        action,
        paid: paid.map(|label| Paid { label: label.into(), tier: None }),
    }
}

/// Fills the view at once, then sends one message per `every`, and every 15th tick deletes the one before.
pub async fn run(hub: Arc<Hub>, every: Duration) {
    let mut n = 0;
    for _ in 0..6 {
        hub.push(LiveEvent::Message { message: sample_message(n, crate::now_ms()) });
        n += 1;
    }
    let mut tick = tokio::time::interval(every);
    tick.tick().await;
    loop {
        tick.tick().await;
        if n % 15 == 14 {
            hub.push(LiveEvent::Delete { id: format!("fake-{}", n - 1) });
        } else {
            hub.push(LiveEvent::Message { message: sample_message(n, crate::now_ms()) });
        }
        n += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_emote_words_out_of_the_text() {
        let kinds: Vec<&str> = split_emotes("hi PogFace there")
            .iter()
            .map(|p| match p {
                ChatPart::Text { .. } => "text",
                ChatPart::Emote { .. } => "emote",
            })
            .collect();
        assert_eq!(kinds, ["text", "emote", "text"]);
        assert_eq!(split_emotes("a  b"), [ChatPart::Text { text: "a  b".into() }]);
    }

    #[test]
    fn emote_urls_match_the_node_server() {
        // encodeURIComponent('<svg a="#">') in JavaScript.
        assert_eq!(encode_uri_component(r##"<svg a="#">"##), "%3Csvg%20a%3D%22%23%22%3E");
        assert!(fake_emote_url("#fff", "smile").starts_with("data:image/svg+xml,%3Csvg"));
    }

    #[test]
    fn samples_cover_cjk_long_names_and_missing_colours() {
        let all: Vec<ChatMessage> = (0..SAMPLES.len()).map(|i| sample_message(i, 0)).collect();
        assert!(all.iter().any(|m| m.author.name.chars().count() > 40));
        assert!(all.iter().any(|m| m.author.color.is_none()));
        assert!(all.iter().any(|m| m.action));
        assert!(all.iter().any(|m| m.author.name.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))));
    }
}
