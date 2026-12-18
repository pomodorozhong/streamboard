//! Reads one Twitch channel's chat over IRC, logged in anonymously as `justinfanNNNNN`, a port of
//! `src/server/chat/twitch.ts` and `twitch-irc.ts`. Start with `CHAT=twitch:<channel>`.
//!
//! It uses plain IRC on port 6667 so the server needs no TLS library; the anonymous login sends no secret, and chat
//! in a public channel is public. Anonymous login is described on Twitch's developer forum, not in the official docs,
//! so it can stop working; `docs/chat-view.md` has the logged-in EventSub route that replaces it.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

use super::hub::Hub;
use super::{backoff, Author, ChatBadge, ChatMessage, ChatPart, LiveEvent, Paid};

const HOST: (&str, u16) = ("irc.chat.twitch.tv", 6667);
/// Twitch sends PING about every 5 minutes; with nothing at all for this long, treat the connection as dead.
const SILENCE: Duration = Duration::from_secs(6 * 60);

#[derive(Debug, PartialEq)]
pub struct IrcLine {
    pub tags: HashMap<String, String>,
    pub prefix: String,
    pub command: String,
    pub params: Vec<String>,
}

/// IRCv3 tag values escape `;`, space, `\`, CR and LF.
pub fn unescape_tag(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut chars = v.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some(':') => out.push(';'),
            Some('s') => out.push(' '),
            Some('r') => out.push('\r'),
            Some('n') => out.push('\n'),
            Some(other) => out.push(other),
            None => {}
        }
    }
    out
}

pub fn parse_irc_line(line: &str) -> Option<IrcLine> {
    let mut rest = line.trim_end_matches(['\r', '\n']);
    let mut tags = HashMap::new();
    if let Some(r) = rest.strip_prefix('@') {
        let (raw, after) = r.split_once(' ')?;
        for pair in raw.split(';') {
            match pair.split_once('=') {
                Some((k, v)) => tags.insert(k.to_string(), unescape_tag(v)),
                None => tags.insert(pair.to_string(), String::new()),
            };
        }
        rest = after;
    }
    let mut prefix = String::new();
    if let Some(r) = rest.strip_prefix(':') {
        let (p, after) = r.split_once(' ')?;
        prefix = p.to_string();
        rest = after;
    }
    let mut params = Vec::new();
    while !rest.is_empty() {
        if let Some(trailing) = rest.strip_prefix(':') {
            params.push(trailing.to_string());
            break;
        }
        match rest.split_once(' ') {
            Some((p, after)) => {
                params.push(p.to_string());
                rest = after;
            }
            None => {
                params.push(rest.to_string());
                break;
            }
        }
    }
    if params.is_empty() {
        return None;
    }
    let command = params.remove(0);
    Some(IrcLine { tags, prefix, command, params })
}

pub fn emote_url(id: &str) -> String {
    format!("https://static-cdn.jtvnw.net/emoticons/v2/{id}/default/dark/2.0")
}

/// Splits a message using the `emotes` tag (`25:0-4,12-16/1902:6-10`); positions count Unicode code points.
pub fn split_emotes(text: &str, tag: Option<&str>) -> Vec<ChatPart> {
    let chars: Vec<char> = text.chars().collect();
    let mut ranges: Vec<(usize, usize, &str)> = Vec::new();
    for group in tag.unwrap_or("").split('/') {
        let Some((id, spans)) = group.split_once(':') else { continue };
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            continue;
        }
        for span in spans.split(',') {
            let Some((s, e)) = span.split_once('-') else { continue };
            if let (Ok(s), Ok(e)) = (s.parse::<usize>(), e.parse::<usize>())
                && s <= e
                && e < chars.len()
            {
                ranges.push((s, e, id));
            }
        }
    }
    ranges.sort_by_key(|r| r.0);
    let mut parts = Vec::new();
    let mut pos = 0;
    for (s, e, id) in ranges {
        if s < pos {
            continue;
        }
        if s > pos {
            parts.push(ChatPart::Text { text: chars[pos..s].iter().collect() });
        }
        parts.push(ChatPart::Emote { text: chars[s..=e].iter().collect(), url: emote_url(id) });
        pos = e + 1;
    }
    if pos < chars.len() {
        parts.push(ChatPart::Text { text: chars[pos..].iter().collect() });
    }
    parts
}

fn badge_title(set: &str) -> Option<&'static str> {
    Some(match set {
        "broadcaster" => "Broadcaster",
        "moderator" => "Moderator",
        "vip" => "VIP",
        "subscriber" => "Subscriber",
        "founder" => "Founder",
        "partner" => "Verified",
        "staff" => "Twitch staff",
        _ => return None,
    })
}

pub fn parse_badges(tag: Option<&str>) -> Vec<ChatBadge> {
    tag.unwrap_or("")
        .split(',')
        .filter_map(|pair| {
            let set = pair.split('/').next()?;
            Some(ChatBadge { id: set.into(), title: badge_title(set)?.into(), url: None })
        })
        .collect()
}

/// One IRC line → a chat event, or None for lines the view does not need.
pub fn to_event(line: &IrcLine, now: i64, fallback_id: u64) -> Option<LiveEvent> {
    let tag = |k: &str| line.tags.get(k).map(String::as_str).filter(|v| !v.is_empty());
    match line.command.as_str() {
        "PRIVMSG" => {
            let mut text = line.params.get(1).map_or("", String::as_str);
            let action = text.starts_with("\u{1}ACTION ") && text.ends_with('\u{1}') && text.len() >= 9;
            if action {
                text = &text[8..text.len() - 1];
            }
            let login = line.prefix.split('!').next().unwrap_or("");
            let bits: u64 = tag("bits").and_then(|b| b.parse().ok()).unwrap_or(0);
            Some(LiveEvent::Message {
                message: ChatMessage {
                    id: tag("id").map_or_else(|| format!("twitch-{now}-{fallback_id}"), Into::into),
                    platform: "twitch",
                    at: tag("tmi-sent-ts").and_then(|t| t.parse().ok()).filter(|&t: &i64| t > 0).unwrap_or(now),
                    author: Author {
                        id: tag("user-id").unwrap_or(login).into(),
                        name: tag("display-name").unwrap_or(login).into(),
                        color: tag("color").map(Into::into),
                        badges: parse_badges(tag("badges")),
                    },
                    parts: split_emotes(text, tag("emotes")),
                    action,
                    paid: (bits > 0).then(|| Paid { label: format!("{bits} bits"), tier: None }),
                },
            })
        }
        "CLEARMSG" => tag("target-msg-id").map(|id| LiveEvent::Delete { id: id.into() }),
        "CLEARCHAT" => Some(LiveEvent::Clear { author_id: tag("target-user-id").map(Into::into) }),
        _ => None,
    }
}

/// Connects, reads until the connection drops or Twitch asks for a reconnect, then waits and tries again, forever.
pub async fn run(hub: Arc<Hub>, channel: String) {
    let mut attempt = 0u32;
    let mut counter = 0u64;
    loop {
        match session(&hub, &channel, &mut attempt, &mut counter).await {
            Ok(()) => eprintln!("[chat] Twitch asked to reconnect"),
            Err(err) => eprintln!("[chat] connection to #{channel} closed: {err}"),
        }
        let wait = backoff(attempt);
        attempt += 1;
        eprintln!("[chat] retrying in {} s", wait.as_secs());
        tokio::time::sleep(wait).await;
    }
}

async fn session(hub: &Hub, channel: &str, attempt: &mut u32, counter: &mut u64) -> std::io::Result<()> {
    let stream = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(HOST)).await??;
    let (read, mut write) = stream.into_split();
    let nick = 10000 + (crate::now_ms() % 89999);
    let login = format!("CAP REQ :twitch.tv/tags twitch.tv/commands\r\nPASS SCHMOOPIIE\r\nNICK justinfan{nick}\r\nJOIN #{channel}\r\n");
    write.write_all(login.as_bytes()).await?;
    let mut lines = BufReader::new(read).lines();
    loop {
        let Some(raw) = tokio::time::timeout(SILENCE, lines.next_line()).await?? else {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "server closed the connection"));
        };
        let Some(line) = parse_irc_line(&raw) else { continue };
        match line.command.as_str() {
            "PING" => {
                let pong = format!("PONG :{}\r\n", line.params.first().map_or("tmi.twitch.tv", String::as_str));
                write.write_all(pong.as_bytes()).await?;
            }
            "RECONNECT" => return Ok(()),
            "JOIN" | "ROOMSTATE" => {
                if *attempt > 0 {
                    eprintln!("[chat] reconnected to #{channel}");
                }
                *attempt = 0;
            }
            _ => {
                *counter += 1;
                if let Some(event) = to_event(&line, crate::now_ms(), *counter) {
                    hub.push(event);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIVMSG: &str = "@badge-info=subscriber/8;badges=moderator/1,subscriber/6;color=#0D4200;display-name=Ronni;emotes=25:0-4,12-16/1902:6-10;id=b34ccfc7-4977-403a-8a94-33c6bac34fb8;mod=1;tmi-sent-ts=1507246572675;user-id=1337 :ronni!ronni@ronni.tmi.twitch.tv PRIVMSG #ronni :Kappa Keepo Kappa";

    #[test]
    fn parses_tags_prefix_command_and_params() {
        let line = parse_irc_line(PRIVMSG).unwrap();
        assert_eq!(line.command, "PRIVMSG");
        assert_eq!(line.prefix, "ronni!ronni@ronni.tmi.twitch.tv");
        assert_eq!(line.params, ["#ronni", "Kappa Keepo Kappa"]);
        assert_eq!(line.tags["display-name"], "Ronni");
        let ping = parse_irc_line("PING :tmi.twitch.tv").unwrap();
        assert_eq!((ping.command.as_str(), ping.params[0].as_str()), ("PING", "tmi.twitch.tv"));
        assert_eq!(unescape_tag(r"a\sb\:c\\d"), r"a b;c\d");
        assert!(parse_irc_line("").is_none());
    }

    #[test]
    fn splits_emotes_by_code_point() {
        let parts = split_emotes("加油😀 Kappa", Some("25:4-8"));
        assert_eq!(
            parts,
            [ChatPart::Text { text: "加油😀 ".into() }, ChatPart::Emote { text: "Kappa".into(), url: emote_url("25") }]
        );
        assert_eq!(split_emotes("Kappa Keepo Kappa", Some("25:0-4,12-16/1902:6-10")).len(), 5);
        assert_eq!(split_emotes("hi", Some("25:0-9")), [ChatPart::Text { text: "hi".into() }]);
    }

    #[test]
    fn turns_privmsg_into_a_message() {
        let Some(LiveEvent::Message { message: m }) = to_event(&parse_irc_line(PRIVMSG).unwrap(), 0, 0) else {
            panic!("expected a message")
        };
        assert_eq!(m.id, "b34ccfc7-4977-403a-8a94-33c6bac34fb8");
        assert_eq!(m.at, 1507246572675);
        assert_eq!((m.author.id.as_str(), m.author.name.as_str()), ("1337", "Ronni"));
        assert_eq!(m.author.color.as_deref(), Some("#0D4200"));
        let badges: Vec<&str> = m.author.badges.iter().map(|b| b.id.as_str()).collect();
        assert_eq!(badges, ["moderator", "subscriber"]);
    }

    #[test]
    fn marks_me_lines_and_bits() {
        let line = parse_irc_line("@bits=100;color=;display-name= :fan!fan@fan.tmi.twitch.tv PRIVMSG #x :\u{1}ACTION cheers\u{1}").unwrap();
        let Some(LiveEvent::Message { message: m }) = to_event(&line, 5, 1) else { panic!("expected a message") };
        assert!(m.action);
        assert_eq!(m.parts, [ChatPart::Text { text: "cheers".into() }]);
        assert_eq!(m.paid.unwrap().label, "100 bits");
        assert_eq!(m.author.name, "fan");
        assert_eq!(m.author.color, None);
        assert_eq!(m.id, "twitch-5-1");
    }

    #[test]
    fn turns_clearmsg_and_clearchat_into_deletes_and_clears() {
        let del = parse_irc_line("@login=x;target-msg-id=abc :tmi.twitch.tv CLEARMSG #x :bad").unwrap();
        assert_eq!(to_event(&del, 0, 0), Some(LiveEvent::Delete { id: "abc".into() }));
        let ban = parse_irc_line("@ban-duration=60;target-user-id=42 :tmi.twitch.tv CLEARCHAT #x :someone").unwrap();
        assert_eq!(to_event(&ban, 0, 0), Some(LiveEvent::Clear { author_id: Some("42".into()) }));
        let all = parse_irc_line("@room-id=1 :tmi.twitch.tv CLEARCHAT #x").unwrap();
        assert_eq!(to_event(&all, 0, 0), Some(LiveEvent::Clear { author_id: None }));
        let welcome = parse_irc_line(":tmi.twitch.tv 001 justinfan123 :Welcome, GLHF!").unwrap();
        assert_eq!(to_event(&welcome, 0, 0), None);
    }
}
