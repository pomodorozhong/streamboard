use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use serde_json::json;
use tokio::sync::broadcast;

use super::{ChatMessage, LiveEvent, CHAT_HISTORY};

/// Keeps the last few messages and hands each event, already turned into JSON, to every listener.
pub struct Hub {
    messages: Mutex<VecDeque<ChatMessage>>,
    tx: broadcast::Sender<Arc<str>>,
    limit: usize,
}

impl Default for Hub {
    fn default() -> Self {
        Self::new(CHAT_HISTORY)
    }
}

impl Hub {
    pub fn new(limit: usize) -> Self {
        // A listener more than 64 events behind gets a fresh snapshot instead (see `main.rs`).
        let (tx, _) = broadcast::channel(64);
        Hub { messages: Mutex::new(VecDeque::with_capacity(limit)), tx, limit }
    }

    pub fn push(&self, event: LiveEvent) {
        let mut list = self.messages.lock().expect("chat lock");
        let before = list.len();
        match &event {
            LiveEvent::Message { message } => {
                while list.len() >= self.limit {
                    list.pop_front();
                }
                list.push_back(message.clone());
            }
            LiveEvent::Delete { id } => list.retain(|m| &m.id != id),
            LiveEvent::Clear { author_id: None } => list.clear(),
            LiveEvent::Clear { author_id: Some(a) } => list.retain(|m| &m.author.id != a),
        }
        // A delete or clear that matched nothing changes nothing, so it is not sent on.
        if !matches!(event, LiveEvent::Message { .. }) && list.len() == before {
            return;
        }
        let data: Arc<str> = serde_json::to_string(&event).expect("event serializes").into();
        // Sent while still holding the lock, so a new listener sees each message in its snapshot or as an event, never both.
        let _ = self.tx.send(data);
    }

    /// The snapshot as JSON plus a receiver for every event after it.
    pub fn subscribe(&self) -> (String, broadcast::Receiver<Arc<str>>) {
        let list = self.messages.lock().expect("chat lock");
        let snapshot = json!({ "type": "snapshot", "messages": &*list }).to_string();
        (snapshot, self.tx.subscribe())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::Author;

    fn msg(id: &str, author: &str) -> LiveEvent {
        LiveEvent::Message {
            message: ChatMessage {
                id: id.into(),
                platform: "fake",
                at: 0,
                author: Author { id: author.into(), name: author.into(), color: None, badges: vec![] },
                parts: vec![],
                action: false,
                paid: None,
            },
        }
    }

    fn ids(hub: &Hub) -> Vec<String> {
        let (snap, _) = hub.subscribe();
        let v: serde_json::Value = serde_json::from_str(&snap).unwrap();
        v["messages"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn keeps_the_newest_limit_messages() {
        let hub = Hub::new(2);
        for id in ["a", "b", "c"] {
            hub.push(msg(id, "u"));
        }
        assert_eq!(ids(&hub), ["b", "c"]);
    }

    #[test]
    fn deletes_and_clears() {
        let hub = Hub::new(10);
        hub.push(msg("a", "u1"));
        hub.push(msg("b", "u2"));
        hub.push(msg("c", "u1"));
        hub.push(LiveEvent::Delete { id: "b".into() });
        assert_eq!(ids(&hub), ["a", "c"]);
        hub.push(LiveEvent::Clear { author_id: Some("u1".into()) });
        assert!(ids(&hub).is_empty());
    }

    #[test]
    fn passes_events_on_but_not_a_delete_that_matched_nothing() {
        let hub = Hub::new(10);
        let (_, mut rx) = hub.subscribe();
        hub.push(LiveEvent::Delete { id: "missing".into() });
        hub.push(msg("a", "u"));
        let first = rx.try_recv().unwrap();
        assert!(first.contains("\"type\":\"message\""));
        assert!(rx.try_recv().is_err());
    }
}
