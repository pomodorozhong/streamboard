//! The board state and the reducer that applies actions to it.
//!
//! This is a port of `src/shared/state.ts`; the page still uses that file for
//! its types and for showing timers, so a change to the state or an action must
//! be made in both. The JSON shapes match field for field.

use serde::{Deserialize, Deserializer, Serialize};

pub const MAX_TALLY: i64 = 999_999;
pub const MAX_DURATION_MS: i64 = 100 * 60 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TimerMode {
    Countdown,
    Stopwatch,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextSize {
    Sm,
    Md,
    Lg,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WidgetKind {
    Timer,
    Text,
    Tally,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timer {
    pub mode: TimerMode,
    pub duration_ms: i64,
    pub running: bool,
    pub started_at: Option<i64>,
    pub elapsed_ms: i64,
    /// Missing in boards saved before overtime existed.
    #[serde(default)]
    pub overtime: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Text {
    pub text: String,
    pub size: TextSize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tally {
    pub label: String,
    pub count: i64,
    pub goal: Option<i64>,
    pub step: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Body {
    Timer(Timer),
    Text(Text),
    Tally(Tally),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Widget {
    pub id: String,
    #[serde(flatten)]
    pub body: Body,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct State {
    pub widgets: Vec<Widget>,
}

/// An action as it arrives over the network. Numbers are `f64` because they
/// come from JavaScript; the reducer rounds and checks them.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type")]
pub enum Action {
    #[serde(rename = "timer.start")]
    TimerStart { id: String },
    #[serde(rename = "timer.pause")]
    TimerPause { id: String },
    #[serde(rename = "timer.reset")]
    TimerReset { id: String },
    #[serde(rename = "timer.setDuration", rename_all = "camelCase")]
    TimerSetDuration { id: String, duration_ms: f64 },
    #[serde(rename = "timer.setMode")]
    TimerSetMode { id: String, mode: TimerMode },
    #[serde(rename = "timer.setOvertime")]
    TimerSetOvertime { id: String, overtime: bool },
    #[serde(rename = "text.set")]
    TextSet { id: String, text: String },
    #[serde(rename = "text.setSize")]
    TextSetSize { id: String, size: TextSize },
    #[serde(rename = "tally.add")]
    TallyAdd { id: String, by: f64 },
    #[serde(rename = "tally.set")]
    TallySet { id: String, count: f64 },
    #[serde(rename = "tally.setLabel")]
    TallySetLabel { id: String, label: String },
    /// `goal` must be present: a number, or null to clear it.
    #[serde(rename = "tally.setGoal")]
    TallySetGoal {
        id: String,
        #[serde(deserialize_with = "required_nullable")]
        goal: Option<f64>,
    },
    #[serde(rename = "tally.setStep")]
    TallySetStep { id: String, step: f64 },
    #[serde(rename = "widget.add")]
    WidgetAdd { id: String, kind: WidgetKind },
    #[serde(rename = "widget.remove")]
    WidgetRemove { id: String },
    /// `by` is 1 or -1, checked in `parse_action`.
    #[serde(rename = "widget.move")]
    WidgetMove { id: String, by: f64 },
}

fn required_nullable<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Option::<f64>::deserialize(d)
}

/// Checks the shape of an action that came over the network.
pub fn parse_action(value: serde_json::Value) -> Option<Action> {
    let action: Action = serde_json::from_value(value).ok()?;
    match action {
        Action::WidgetMove { by, .. } if by != 1.0 && by != -1.0 => None,
        a => Some(a),
    }
}

pub fn new_widget(kind: WidgetKind, id: String) -> Widget {
    let body = match kind {
        WidgetKind::Timer => Body::Timer(Timer {
            mode: TimerMode::Countdown,
            duration_ms: 25 * 60 * 1000,
            running: false,
            started_at: None,
            elapsed_ms: 0,
            overtime: false,
        }),
        WidgetKind::Tally => Body::Tally(Tally { label: "Count".into(), count: 0, goal: None, step: 1 }),
        WidgetKind::Text => Body::Text(Text { text: "Goal: ".into(), size: TextSize::Md }),
    };
    Widget { id, body }
}

pub fn initial_state() -> State {
    State {
        widgets: vec![
            new_widget(WidgetKind::Timer, "timer-1".into()),
            new_widget(WidgetKind::Text, "goal-1".into()),
        ],
    }
}

/// JavaScript's `Math.round`: halves round up, toward positive infinity.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Keeps a tally a whole number from 0 to MAX_TALLY.
fn clamp_tally(n: f64) -> i64 {
    js_round(n).clamp(0.0, MAX_TALLY as f64) as i64
}

/// JavaScript's `s.slice(0, n)`: keeps the first `n` UTF-16 code units,
/// without splitting a character that needs two of them.
fn slice_utf16(s: &str, n: usize) -> String {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return s[..i].to_string();
        }
    }
    s.to_string()
}

/// Time passed on a timer at `now`, counting the running stretch.
pub fn elapsed_at(t: &Timer, now: i64) -> i64 {
    let running = match (t.running, t.started_at) {
        (true, Some(start)) => (now - start).max(0),
        _ => 0,
    };
    t.elapsed_ms + running
}

/// True once a countdown has reached 0, including while it counts overtime.
pub fn is_finished(t: &Timer, now: i64) -> bool {
    t.mode == TimerMode::Countdown && elapsed_at(t, now) >= t.duration_ms
}

/// Freezes a running timer's time into elapsed_ms.
fn settle(t: &mut Timer, now: i64) {
    t.elapsed_ms = elapsed_at(t, now);
    t.running = false;
    t.started_at = None;
}

impl State {
    fn timer(&mut self, id: &str) -> Option<&mut Timer> {
        self.widgets.iter_mut().find(|w| w.id == id).and_then(|w| match &mut w.body {
            Body::Timer(t) => Some(t),
            _ => None,
        })
    }

    fn text(&mut self, id: &str) -> Option<&mut Text> {
        self.widgets.iter_mut().find(|w| w.id == id).and_then(|w| match &mut w.body {
            Body::Text(t) => Some(t),
            _ => None,
        })
    }

    fn tally(&mut self, id: &str) -> Option<&mut Tally> {
        self.widgets.iter_mut().find(|w| w.id == id).and_then(|w| match &mut w.body {
            Body::Tally(t) => Some(t),
            _ => None,
        })
    }

    /// Applies one action in place. Returns false when nothing changed, so the
    /// caller can skip saving and broadcasting.
    pub fn apply(&mut self, action: Action, now: i64) -> bool {
        let before = self.clone();
        self.reduce(action, now);
        *self != before
    }

    fn reduce(&mut self, action: Action, now: i64) {
        match action {
            Action::TimerStart { id } => {
                if let Some(t) = self.timer(&id) {
                    if t.running {
                        return;
                    }
                    // Starting a finished countdown starts it over, unless it counts overtime: then it resumes.
                    if is_finished(t, now) && !t.overtime {
                        t.elapsed_ms = 0;
                    }
                    t.running = true;
                    t.started_at = Some(now);
                }
            }
            Action::TimerPause { id } => {
                if let Some(t) = self.timer(&id) {
                    if !t.running {
                        return;
                    }
                    settle(t, now);
                    // A countdown without overtime stopped at 0, so it never holds more than its length.
                    if t.mode == TimerMode::Countdown && !t.overtime {
                        t.elapsed_ms = t.elapsed_ms.min(t.duration_ms);
                    }
                }
            }
            Action::TimerReset { id } => {
                if let Some(t) = self.timer(&id) {
                    t.running = false;
                    t.started_at = None;
                    t.elapsed_ms = 0;
                }
            }
            Action::TimerSetDuration { id, duration_ms } => {
                let ms = js_round(duration_ms);
                if ms <= 0.0 || ms > MAX_DURATION_MS as f64 {
                    return;
                }
                if let Some(t) = self.timer(&id) {
                    t.duration_ms = ms as i64;
                }
            }
            Action::TimerSetOvertime { id, overtime } => {
                if let Some(t) = self.timer(&id) {
                    t.overtime = overtime;
                }
            }
            Action::TimerSetMode { id, mode } => {
                if let Some(t) = self.timer(&id)
                    && t.mode != mode {
                        t.mode = mode;
                        t.running = false;
                        t.started_at = None;
                        t.elapsed_ms = 0;
                    }
            }
            Action::TextSet { id, text } => {
                if let Some(w) = self.text(&id) {
                    w.text = slice_utf16(&text, 500);
                }
            }
            Action::TextSetSize { id, size } => {
                if let Some(w) = self.text(&id) {
                    w.size = size;
                }
            }
            Action::TallyAdd { id, by } => {
                if let Some(w) = self.tally(&id) {
                    w.count = clamp_tally(w.count as f64 + by);
                }
            }
            Action::TallySet { id, count } => {
                if let Some(w) = self.tally(&id) {
                    w.count = clamp_tally(count);
                }
            }
            Action::TallySetLabel { id, label } => {
                if let Some(w) = self.tally(&id) {
                    w.label = slice_utf16(&label, 100);
                }
            }
            Action::TallySetGoal { id, goal } => {
                let goal = goal.map(js_round);
                if let Some(g) = goal
                    && (g <= 0.0 || g > MAX_TALLY as f64) {
                        return;
                    }
                if let Some(w) = self.tally(&id) {
                    w.goal = goal.map(|g| g as i64);
                }
            }
            Action::TallySetStep { id, step } => {
                let step = js_round(step);
                if step <= 0.0 || step > MAX_TALLY as f64 {
                    return;
                }
                if let Some(w) = self.tally(&id) {
                    w.step = step as i64;
                }
            }
            Action::WidgetAdd { id, kind } => {
                if !self.widgets.iter().any(|w| w.id == id) {
                    self.widgets.push(new_widget(kind, id));
                }
            }
            Action::WidgetRemove { id } => self.widgets.retain(|w| w.id != id),
            Action::WidgetMove { id, by } => {
                let Some(i) = self.widgets.iter().position(|w| w.id == id) else { return };
                let j = i as i64 + by as i64;
                if j >= 0 && (j as usize) < self.widgets.len() {
                    self.widgets.swap(i, j as usize);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "timer-1";

    fn act(s: &mut State, v: serde_json::Value, now: i64) -> bool {
        s.apply(parse_action(v).expect("valid action"), now)
    }

    fn timer(s: &State) -> &Timer {
        s.widgets
            .iter()
            .find_map(|w| match &w.body {
                Body::Timer(t) => Some(t),
                _ => None,
            })
            .unwrap()
    }

    fn tally(s: &State) -> &Tally {
        s.widgets
            .iter()
            .find_map(|w| match &w.body {
                Body::Tally(t) if w.id == "t" => Some(t),
                _ => None,
            })
            .unwrap()
    }

    /// Mirrors `displayMs` in state.ts, which only the page needs.
    fn display_ms(t: &Timer, now: i64) -> i64 {
        let elapsed = elapsed_at(t, now);
        if t.mode == TimerMode::Stopwatch {
            return elapsed;
        }
        let left = t.duration_ms - elapsed;
        if t.overtime { left } else { left.max(0) }
    }

    #[test]
    fn counts_down_and_holds_across_pause_and_resume() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 60_000}), 0);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 1_000);
        assert_eq!(display_ms(timer(&s), 11_000), 50_000);
        act(&mut s, json!({"type": "timer.pause", "id": ID}), 11_000);
        assert_eq!(display_ms(timer(&s), 99_000), 50_000);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 100_000);
        assert_eq!(display_ms(timer(&s), 105_000), 45_000);
    }

    #[test]
    fn stops_a_countdown_at_zero_and_starts_it_over() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 10_000}), 0);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 0);
        assert_eq!(display_ms(timer(&s), 60_000), 0);
        act(&mut s, json!({"type": "timer.pause", "id": ID}), 60_000);
        assert_eq!(timer(&s).elapsed_ms, 10_000);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 70_000);
        assert_eq!(display_ms(timer(&s), 71_000), 9_000);
    }

    #[test]
    fn stopwatch_and_mode_switch_resets() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "timer.start", "id": ID}), 0);
        act(&mut s, json!({"type": "timer.setMode", "id": ID, "mode": "stopwatch"}), 5_000);
        assert!(!timer(&s).running);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 10_000);
        assert_eq!(display_ms(timer(&s), 15_000), 5_000);
    }

    #[test]
    fn rejects_bad_durations() {
        let mut s = initial_state();
        assert!(!act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 0}), 0));
        assert!(!act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 1e12}), 0));
    }

    #[test]
    fn overtime_runs_past_zero_and_resumes() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 10_000}), 0);
        act(&mut s, json!({"type": "timer.setOvertime", "id": ID, "overtime": true}), 0);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 0);
        assert_eq!(display_ms(timer(&s), 83_000), -73_000);
        assert!(is_finished(timer(&s), 83_000));
        act(&mut s, json!({"type": "timer.pause", "id": ID}), 15_000);
        assert_eq!(timer(&s).elapsed_ms, 15_000);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 20_000);
        assert_eq!(display_ms(timer(&s), 22_000), -7_000);
    }

    #[test]
    fn overtime_off_stops_at_zero_again() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "timer.setDuration", "id": ID, "durationMs": 10_000}), 0);
        act(&mut s, json!({"type": "timer.setOvertime", "id": ID, "overtime": true}), 0);
        act(&mut s, json!({"type": "timer.start", "id": ID}), 0);
        act(&mut s, json!({"type": "timer.setOvertime", "id": ID, "overtime": false}), 12_000);
        assert_eq!(display_ms(timer(&s), 15_000), 0);
        act(&mut s, json!({"type": "timer.pause", "id": ID}), 15_000);
        assert_eq!(timer(&s).elapsed_ms, 10_000);
    }

    #[test]
    fn reads_boards_saved_before_overtime() {
        let old = json!({"widgets": [{"id": "a", "kind": "timer", "mode": "countdown", "durationMs": 1, "running": false, "startedAt": null, "elapsedMs": 0}]});
        let s: State = serde_json::from_value(old).unwrap();
        assert!(!timer(&s).overtime);
    }

    #[test]
    fn widgets_add_move_remove() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "widget.add", "kind": "text", "id": "x"}), 0);
        let ids = |s: &State| s.widgets.iter().map(|w| w.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&s), ["timer-1", "goal-1", "x"]);
        act(&mut s, json!({"type": "widget.move", "id": "x", "by": -1}), 0);
        assert_eq!(ids(&s), ["timer-1", "x", "goal-1"]);
        assert!(!act(&mut s, json!({"type": "widget.move", "id": "timer-1", "by": -1}), 0));
        act(&mut s, json!({"type": "widget.remove", "id": "x"}), 0);
        assert_eq!(ids(&s), ["timer-1", "goal-1"]);
    }

    #[test]
    fn tally_counts_clamps_and_checks_goal_and_step() {
        let mut s = initial_state();
        act(&mut s, json!({"type": "widget.add", "kind": "tally", "id": "t"}), 0);
        act(&mut s, json!({"type": "tally.add", "id": "t", "by": 1}), 0);
        act(&mut s, json!({"type": "tally.add", "id": "t", "by": 1}), 0);
        assert_eq!(tally(&s).count, 2);
        act(&mut s, json!({"type": "tally.add", "id": "t", "by": -5}), 0);
        assert_eq!(tally(&s).count, 0);
        act(&mut s, json!({"type": "tally.set", "id": "t", "count": 2e9}), 0);
        assert_eq!(tally(&s).count, MAX_TALLY);
        act(&mut s, json!({"type": "tally.setGoal", "id": "t", "goal": 10}), 0);
        assert_eq!(tally(&s).goal, Some(10));
        assert!(!act(&mut s, json!({"type": "tally.setGoal", "id": "t", "goal": -1}), 0));
        act(&mut s, json!({"type": "tally.setGoal", "id": "t", "goal": null}), 0);
        assert_eq!(tally(&s).goal, None);
        act(&mut s, json!({"type": "tally.setStep", "id": "t", "step": 5}), 0);
        assert_eq!(tally(&s).step, 5);
        assert!(!act(&mut s, json!({"type": "tally.setStep", "id": "t", "step": 0}), 0));
    }

    #[test]
    fn rounds_like_javascript() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(clamp_tally(-0.4), 0);
    }

    #[test]
    fn truncates_text_by_utf16_units() {
        assert_eq!(slice_utf16("目標abc", 3), "目標a");
        // An emoji is two units; it is dropped whole rather than split.
        assert_eq!(slice_utf16("a😀", 2), "a");
    }

    #[test]
    fn parses_good_actions_and_rejects_bad_ones() {
        assert!(parse_action(json!({"type": "timer.start", "id": "a"})).is_some());
        assert!(parse_action(json!({"type": "timer.setMode", "id": "a", "mode": "up"})).is_none());
        assert!(parse_action(json!({"type": "timer.setOvertime", "id": "a", "overtime": "yes"})).is_none());
        assert!(parse_action(json!({"type": "nope", "id": "a"})).is_none());
        assert!(parse_action(json!({"type": "timer.start"})).is_none());
        assert!(parse_action(json!(null)).is_none());
        assert!(parse_action(json!({"type": "tally.add", "id": "a", "by": "1"})).is_none());
        assert!(parse_action(json!({"type": "tally.setGoal", "id": "a", "goal": null})).is_some());
        assert!(parse_action(json!({"type": "tally.setGoal", "id": "a"})).is_none());
        assert!(parse_action(json!({"type": "widget.move", "id": "a", "by": 2})).is_none());
    }
}
