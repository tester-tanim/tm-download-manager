//! Queues, categories, schedule evaluation and post-queue actions.

use super::Core;
use crate::events::CoreEvent;
use crate::model::*;
use crate::platform::{self, PowerAction};
use crate::scheduler;
use anyhow::{Result, anyhow};
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// The one-time action after every download is done (#467).
#[derive(Debug, Default)]
pub(crate) struct WhenDone {
    pub action: PostAction,
    /// The last download that ended finished or failed (it wasn't paused or deleted).
    pub finished: bool,
}

/// Seconds the user gets to cancel a finish action (shut down, sleep, exit, a command, …).
const POST_ACTION_GRACE_SECS: u32 = 30;

/// Wake this long before a scheduled start, so the computer is up when it comes.
const WAKE_EARLY_SECS: i64 = 30;

/// A finish action waiting for its countdown.
pub(crate) struct Countdown {
    token: CancellationToken,
    action: PostAction,
    ends: Instant,
}

/// The wake-up set for the earliest scheduled start that asks for one.
#[derive(Default)]
pub(crate) struct Wake {
    /// Unix seconds.
    pub at: Option<i64>,
    #[cfg(not(test))]
    timer: platform::WakeTimer,
}

impl Core {
    // ----- categories ---------------------------------------------------------------------------

    pub fn upsert_category(&self, mut c: Category) -> Result<Vec<Category>> {
        if c.id.is_empty() {
            c.id = uuid::Uuid::new_v4().simple().to_string();
            c.position = 100 + self.0.state.lock().categories.len() as i64;
            if c.icon.is_empty() {
                c.icon = "cat-custom".into();
            }
        }
        if let Some(dir) = &c.save_dir {
            super::require_full_path(dir)?;
        }
        c.extensions = c
            .extensions
            .iter()
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| !e.is_empty())
            .collect();
        self.0.db.upsert_category(&c)?;
        let cats = {
            let mut st = self.0.state.lock();
            match st.categories.iter_mut().find(|x| x.id == c.id) {
                Some(existing) => *existing = c,
                None => st.categories.push(c),
            }
            st.categories.sort_by_key(|c| c.position);
            st.categories.clone()
        };
        self.emit(CoreEvent::CategoriesChanged(cats.clone()));
        Ok(cats)
    }

    pub fn delete_category(&self, id: &str) -> Result<Vec<Category>> {
        let builtin = self
            .0
            .state
            .lock()
            .categories
            .iter()
            .any(|c| c.id == id && c.builtin);
        if builtin {
            return Err(anyhow!("Built-in categories cannot be deleted"));
        }
        self.0.db.delete_category(id)?;
        let cats = {
            let mut st = self.0.state.lock();
            st.categories.retain(|c| c.id != id);
            for item in st.items.values_mut().filter(|i| i.category == id) {
                item.category = crate::categories::OTHER.into();
            }
            st.categories.clone()
        };
        self.emit(CoreEvent::CategoriesChanged(cats.clone()));
        Ok(cats)
    }

    // ----- queues -------------------------------------------------------------------------------

    pub fn queues(&self) -> Vec<Queue> {
        self.0.state.lock().queues.clone()
    }

    pub(crate) fn queue_running(&self, id: &str) -> bool {
        self.0
            .state
            .lock()
            .queues
            .iter()
            .any(|q| q.id == id && q.running)
    }

    fn save_queues(&self) {
        let queues = self.queues();
        for q in &queues {
            if let Err(e) = self.0.db.upsert_queue(q) {
                tracing::error!("save queue {}: {e}", q.id);
            }
        }
        self.emit(CoreEvent::QueuesChanged(queues));
    }

    pub fn upsert_queue(&self, mut q: Queue) -> Result<Vec<Queue>> {
        {
            let mut st = self.0.state.lock();
            if q.id.is_empty() {
                q.id = uuid::Uuid::new_v4().simple().to_string();
                q.position = st.queues.len() as i64;
            }
            q.max_concurrent = q.max_concurrent.clamp(1, 32);
            match st.queues.iter_mut().find(|x| x.id == q.id) {
                Some(existing) => {
                    q.builtin = existing.builtin;
                    q.running = existing.running;
                    *existing = q.clone();
                }
                None => st.queues.push(q.clone()),
            }
        }
        if let Some(l) = self.0.queue_limiters.lock().get(&q.id) {
            l.set_rate(q.speed_limit);
        }
        self.save_queues();
        Ok(self.queues())
    }

    pub fn delete_queue(&self, id: &str) -> Result<Vec<Queue>> {
        if self
            .0
            .state
            .lock()
            .queues
            .iter()
            .any(|q| q.id == id && q.builtin)
        {
            return Err(anyhow!("The main queue cannot be deleted"));
        }
        self.stop_queue(id);
        self.0.db.delete_queue(id)?;
        let ids: Vec<String> = {
            let mut st = self.0.state.lock();
            st.queues.retain(|q| q.id != id);
            st.items
                .values()
                .filter(|i| i.queue_id.as_deref() == Some(id))
                .map(|i| i.id.clone())
                .collect()
        };
        for item in ids {
            self.with_item(&item, |i| i.queue_id = None);
        }
        self.0.queue_limiters.lock().remove(id);
        self.save_queues();
        Ok(self.queues())
    }

    /// Limiter shared by all downloads of a queue.
    pub(crate) fn queue_limiter(&self, queue_id: &str) -> Arc<tm_engine::RateLimiter> {
        let rate = self
            .0
            .state
            .lock()
            .queues
            .iter()
            .find(|q| q.id == queue_id)
            .map(|q| q.speed_limit)
            .unwrap_or(0);
        self.0
            .queue_limiters
            .lock()
            .entry(queue_id.to_string())
            .or_insert_with(|| Arc::new(tm_engine::RateLimiter::new(rate)))
            .clone()
    }

    /// Put items into a queue (appended in the given order).
    pub fn assign_to_queue(&self, ids: &[String], queue_id: Option<String>) {
        let first = self.next_position(queue_id.as_deref());
        let running = queue_id.as_deref().is_some_and(|q| self.queue_running(q));
        for (pos, id) in (first..).zip(ids) {
            let busy = self.0.state.lock().jobs.contains_key(id);
            self.with_item(id, |i| {
                let moved = i.queue_id != queue_id;
                i.queue_id = queue_id.clone();
                i.position = pos;
                if running && matches!(i.status, Status::Idle | Status::Paused) {
                    i.status = Status::Queued;
                } else if moved && !running && !busy && i.status == Status::Queued {
                    // It waited for its old queue; in this one it waits for this queue to start.
                    i.status = Status::Idle;
                }
            });
        }
    }

    /// Move items up/down inside their queue (`delta` = -1 up, +1 down, large values = to edge).
    pub fn move_in_queue(&self, ids: &[String], delta: i64) {
        let Some(first) = ids.first().and_then(|id| self.item(id)) else {
            return;
        };
        let queue = first.queue_id.clone();
        let mut order: Vec<(String, i64)> = {
            let st = self.0.state.lock();
            st.items
                .values()
                .filter(|i| i.queue_id == queue && !i.trashed)
                .map(|i| (i.id.clone(), i.position))
                .collect()
        };
        order.sort_by_key(|(_, p)| *p);
        let mut list: Vec<String> = order.into_iter().map(|(id, _)| id).collect();
        let moving: Vec<String> = list.iter().filter(|id| ids.contains(id)).cloned().collect();
        if moving.is_empty() {
            return;
        }
        let first_idx = list.iter().position(|id| *id == moving[0]).unwrap_or(0) as i64;
        list.retain(|id| !moving.contains(id));
        let insert_at = (first_idx + delta).clamp(0, list.len() as i64) as usize;
        for (k, id) in moving.into_iter().enumerate() {
            list.insert(insert_at + k, id);
        }
        for (pos, id) in list.iter().enumerate() {
            let pos = pos as i64 + 1;
            if self.item(id).is_some_and(|i| i.position != pos) {
                self.with_item(id, |i| i.position = pos);
            }
        }
    }

    pub fn start_queue(&self, id: &str) {
        let _rt = crate::rt::enter();
        let retry_failed = {
            let mut st = self.0.state.lock();
            let Some(q) = st.queues.iter_mut().find(|q| q.id == id) else {
                return;
            };
            q.running = true;
            st.queues
                .iter()
                .find(|q| q.id == id)
                .map(|q| q.schedule.retry_failed)
                .unwrap_or(false)
        };
        let ids: Vec<String> = {
            let st = self.0.state.lock();
            st.items
                .values()
                .filter(|i| i.queue_id.as_deref() == Some(id) && !i.trashed)
                .filter(|i| {
                    matches!(i.status, Status::Idle | Status::Paused)
                        || (retry_failed && i.status == Status::Failed)
                })
                .map(|i| i.id.clone())
                .collect()
        };
        for item in ids {
            self.with_item(&item, |i| i.status = Status::Queued);
        }
        // Only now does the queue count as busy: the scheduler's tick could otherwise see it
        // busy with nothing queued yet, report it finished at once and leave its downloads
        // queued in a stopped queue.
        let has_work = {
            let mut st = self.0.state.lock();
            let has_work = st.items.values().any(|i| {
                i.queue_id.as_deref() == Some(id)
                    && !i.trashed
                    && (i.status == Status::Queued
                        || i.status.is_active()
                        || st.jobs.contains_key(&i.id))
            });
            if has_work {
                st.queue_was_busy.insert(id.to_string());
            } else if let Some(q) = st.queues.iter_mut().find(|q| q.id == id) {
                q.running = false;
            }
            has_work
        };
        self.save_queues();
        if has_work {
            self.admit();
        } else {
            self.nothing_to_run(id);
        }
    }

    /// A queue started with nothing to download (#41): it says so and stops, without its "when
    /// finished" action — "Run now" on an empty queue put the computer to sleep at once.
    fn nothing_to_run(&self, id: &str) {
        let Some(q) = self.queues().into_iter().find(|q| q.id == id) else {
            return;
        };
        tracing::info!(queue = %q.id, "queue has nothing to download");
        self.emit(CoreEvent::QueueFinished {
            queue_id: q.id,
            name: q.name,
        });
    }

    pub fn stop_queue(&self, id: &str) {
        {
            let mut st = self.0.state.lock();
            if let Some(q) = st.queues.iter_mut().find(|q| q.id == id) {
                q.running = false;
            }
            st.queue_was_busy.remove(id);
        }
        let (active, waiting): (Vec<String>, Vec<String>) = {
            let st = self.0.state.lock();
            let in_queue = st
                .items
                .values()
                .filter(|i| i.queue_id.as_deref() == Some(id));
            let (a, w): (Vec<&DownloadItem>, Vec<&DownloadItem>) = in_queue
                .filter(|i| i.status.is_active() || i.status == Status::Queued)
                .partition(|i| i.status.is_active());
            (
                a.iter().map(|i| i.id.clone()).collect(),
                w.iter().map(|i| i.id.clone()).collect(),
            )
        };
        self.pause_items(&active);
        for item in waiting {
            self.with_item(&item, |i| i.status = Status::Idle);
        }
        self.save_queues();
    }

    /// Start queued items while their queue has free slots.
    fn admit(&self) {
        // Counting free slots and starting the items is one step: `start_queue` and the 1 s
        // tick can admit at the same moment and would otherwise both fill the same slots.
        let _admission = self.0.admission.lock();
        let to_start: Vec<String> = {
            let st = self.0.state.lock();
            let mut out = Vec::new();
            for q in st.queues.iter().filter(|q| q.running) {
                let active = st
                    .items
                    .values()
                    .filter(|i| {
                        i.queue_id.as_deref() == Some(&q.id)
                            && (i.status.is_active() || st.jobs.contains_key(&i.id))
                    })
                    .count();
                let free = (q.max_concurrent as usize).saturating_sub(active);
                if free == 0 {
                    continue;
                }
                let mut waiting: Vec<&DownloadItem> = st
                    .items
                    .values()
                    .filter(|i| {
                        i.queue_id.as_deref() == Some(&q.id)
                            && i.status == Status::Queued
                            && !i.trashed
                    })
                    .collect();
                waiting.sort_by_key(|i| (std::cmp::Reverse(i.priority), i.position));
                out.extend(waiting.into_iter().take(free).map(|i| i.id.clone()));
            }
            // Downloads waiting for the limit of downloads at once (outside a running queue):
            // oldest first, as slots free up. `start_items` keeps the limit for both kinds.
            let mut held: Vec<&DownloadItem> = st
                .items
                .values()
                .filter(|i| {
                    i.status == Status::Queued
                        && !i.trashed
                        && !st.jobs.contains_key(&i.id)
                        && !i
                            .queue_id
                            .as_deref()
                            .is_some_and(|q| st.queues.iter().any(|x| x.id == q && x.running))
                })
                .collect();
            held.sort_by_key(|i| (std::cmp::Reverse(i.priority), i.added_at));
            out.extend(held.into_iter().map(|i| i.id.clone()));
            out
        };
        if !to_start.is_empty() {
            self.start_items(&to_start);
        }
    }

    /// Called every second: schedules, admission, queue completion.
    pub(crate) fn queue_tick(&self) {
        let now = chrono::Local::now().naive_local();
        let (starts, stops) = {
            let mut st = self.0.state.lock();
            let prev = st.last_schedule_tick;
            st.last_schedule_tick = now;
            let mut starts = Vec::new();
            let mut stops = Vec::new();
            for q in &st.queues {
                let due = scheduler::due(&q.schedule, prev, now);
                if due.stop && q.running {
                    stops.push((q.id.clone(), q.schedule.on_complete.clone()));
                }
                // Also when this tick stops it: one window ends as the next begins.
                if due.start && (!q.running || due.stop) {
                    starts.push(q.id.clone());
                }
            }
            (starts, stops)
        };
        for (id, on_complete) in stops {
            tracing::info!(queue = %id, "schedule: stopping queue");
            self.stop_queue(&id);
            // #119: the stop time ends the queue's run as finishing does, so its finish action
            // (shut down, sleep, …) runs too. Stopping it by hand doesn't run it.
            if on_complete != PostAction::None {
                tracing::info!(queue = %id, "schedule: finish action after the stop time");
                self.run_post_action(on_complete);
            }
            self.retire_once(&id);
        }
        for id in starts {
            tracing::info!(queue = %id, "schedule: starting queue");
            self.start_queue(&id);
        }
        self.admit();
        self.detect_finished_queues();
        self.check_all_done();
        self.update_wake_timer();
    }

    /// Switches off a one-time schedule whose start has passed, once its run is over.
    fn retire_once(&self, id: &str) {
        let Some(mut q) = self.queues().into_iter().find(|q| q.id == id) else {
            return;
        };
        let now = chrono::Local::now().naive_local();
        if q.schedule.enabled
            && q.schedule.once_date.is_some()
            && scheduler::next_start(&q.schedule, now).is_none()
        {
            q.schedule.enabled = false;
            if let Err(e) = self.upsert_queue(q) {
                tracing::warn!("switch off a one-time schedule: {e}");
            }
        }
    }

    fn detect_finished_queues(&self) {
        let finished: Vec<Queue> = {
            let mut st = self.0.state.lock();
            let mut done = Vec::new();
            let busy_ids: Vec<String> = st.queue_was_busy.iter().cloned().collect();
            for qid in busy_ids {
                let pending = st.items.values().any(|i| {
                    i.queue_id.as_deref() == Some(qid.as_str())
                        && !i.trashed
                        && (i.status == Status::Queued
                            || i.status.is_active()
                            || st.jobs.contains_key(&i.id))
                });
                if !pending {
                    st.queue_was_busy.remove(&qid);
                    if let Some(q) = st.queues.iter_mut().find(|q| q.id == qid) {
                        q.running = false;
                        done.push(q.clone());
                    }
                }
            }
            done
        };
        for q in finished {
            self.save_queues();
            tracing::info!(queue = %q.id, "queue finished");
            self.emit(CoreEvent::QueueFinished {
                queue_id: q.id.clone(),
                name: q.name.clone(),
            });
            let s = self.settings();
            // Once is enough when "play a sound" is the finish action too.
            if s.sounds.enabled
                && s.sounds.on_queue_done
                && q.schedule.on_complete != PostAction::Sound
            {
                self.emit(CoreEvent::PlaySound {
                    kind: "queue".into(),
                });
            }
            self.run_post_action(q.schedule.on_complete.clone());
            self.retire_once(&q.id);
        }
    }

    /// "When everything is done" (#467): sleep, hibernate, shut down or exit once, after the
    /// downloads that are running and waiting now. `None` turns it off. Never stored: TM Download Manager
    /// starts without it.
    pub fn set_when_done(&self, action: PostAction) {
        let action = match action {
            PostAction::Exit | PostAction::Sleep | PostAction::Hibernate | PostAction::Shutdown => {
                action
            }
            _ => PostAction::None,
        };
        *self.0.when_done.lock() = WhenDone {
            action: action.clone(),
            finished: false,
        };
        self.emit(CoreEvent::WhenDoneChanged(action));
    }

    pub fn when_done(&self) -> PostAction {
        self.0.when_done.lock().action.clone()
    }

    /// A download ended while "When everything is done" waits. Only finishing (or failing) counts:
    /// pausing the last one by hand must not shut the computer down.
    pub(crate) fn note_ended(&self, finished: bool) {
        let mut w = self.0.when_done.lock();
        if w.action != PostAction::None {
            w.finished = finished;
        }
    }

    fn check_all_done(&self) {
        {
            let w = self.0.when_done.lock();
            if w.action == PostAction::None || !w.finished {
                return;
            }
        }
        let busy = {
            let st = self.0.state.lock();
            !st.jobs.is_empty()
                || !st.starting.is_empty()
                || st.items.values().any(|i| {
                    !i.trashed
                        && (i.status.is_active()
                            || i.status == Status::Queued
                            || super::extract::is_extracting(i))
                })
        };
        if busy || self.0.media.is_running() {
            return;
        }
        let action = std::mem::take(&mut *self.0.when_done.lock()).action;
        tracing::info!(
            ?action,
            "everything is done: running the action that was asked for"
        );
        self.emit(CoreEvent::WhenDoneChanged(PostAction::None));
        // One countdown at a time: a queue's own action may have just started one.
        self.cancel_post_action();
        self.run_post_action(action);
    }

    /// Runs a finish action. All but the sound wait for a countdown the user can cancel.
    pub fn run_post_action(&self, action: PostAction) {
        let _rt = crate::rt::enter();
        match action {
            PostAction::None => {}
            PostAction::Sound => self.emit(CoreEvent::PlaySound {
                kind: "queue".into(),
            }),
            action => self.count_down(action),
        }
    }

    fn count_down(&self, action: PostAction) {
        let token = CancellationToken::new();
        let grace = Duration::from_secs(u64::from(POST_ACTION_GRACE_SECS));
        {
            // One countdown at a time: publish the new one with its timer, so Cancel always
            // means the one on screen.
            let mut pending = self.0.countdown.lock();
            let new = Countdown {
                token: token.clone(),
                action: action.clone(),
                ends: Instant::now() + grace,
            };
            if let Some(previous) = pending.replace(new) {
                previous.token.cancel();
            }
            self.emit(CoreEvent::PostActionPending {
                action: action.clone(),
                seconds: POST_ACTION_GRACE_SECS,
            });
        }
        let core = self.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = token.cancelled() => tracing::info!("finish action cancelled"),
                _ = tokio::time::sleep(grace) => {
                    core.checkpoint().await;
                    {
                        // Cancel or another countdown may have arrived during the checkpoint.
                        let mut pending = core.0.countdown.lock();
                        if token.is_cancelled() {
                            return;
                        }
                        pending.take();
                        core.emit(CoreEvent::PostActionCleared);
                    }
                    core.perform(action);
                }
            }
        });
    }

    fn perform(&self, action: PostAction) {
        let power = match action {
            PostAction::Command(command) => {
                if let Err(e) = platform::run_shell(&command) {
                    tracing::warn!("finish command failed: {e}");
                }
                return;
            }
            PostAction::Exit => return self.emit(CoreEvent::ExitRequested),
            PostAction::Sleep => PowerAction::Sleep,
            PostAction::Hibernate => PowerAction::Hibernate,
            PostAction::Shutdown => PowerAction::Shutdown,
            PostAction::Lock => PowerAction::Lock,
            PostAction::None | PostAction::Sound => return,
        };
        #[cfg(test)]
        self.0.power_requests.lock().push(power);
        #[cfg(not(test))]
        if let Err(e) = platform::power(power) {
            tracing::error!("power action failed: {e}");
        }
    }

    pub fn cancel_post_action(&self) {
        let mut pending = self.0.countdown.lock();
        if let Some(countdown) = pending.take() {
            countdown.token.cancel();
            self.emit(CoreEvent::PostActionCleared);
        }
    }

    /// The finish action counting down now, for the countdown window.
    pub fn pending_post_action(&self) -> Option<PendingAction> {
        self.0.countdown.lock().as_ref().map(|c| PendingAction {
            action: c.action.clone(),
            seconds: c
                .ends
                .saturating_duration_since(Instant::now())
                .as_secs_f64()
                .ceil() as u32,
        })
    }

    /// Next scheduled start of each queue (for the scheduler UI) and OS wake timers.
    pub fn next_schedule_runs(&self) -> Vec<(String, Option<String>)> {
        let now = chrono::Local::now().naive_local();
        self.queues()
            .iter()
            .map(|q| {
                (
                    q.id.clone(),
                    scheduler::next_start(&q.schedule, now)
                        .map(|t| t.format("%Y-%m-%d %H:%M").to_string()),
                )
            })
            .collect()
    }

    /// Keeps the wake-up set for the earliest scheduled start that asks for one.
    pub(crate) fn update_wake_timer(&self) {
        let now = chrono::Local::now().naive_local();
        let next = self
            .queues()
            .iter()
            .filter(|q| q.schedule.wake)
            .filter_map(|q| scheduler::next_start(&q.schedule, now))
            .filter_map(|t| t.and_local_timezone(chrono::Local).earliest())
            .map(|t| t.timestamp() - WAKE_EARLY_SECS)
            .min();
        let mut wake = self.0.wake.lock();
        if wake.at == next {
            return;
        }
        wake.at = next;
        #[cfg(not(test))]
        if let Err(e) = wake.timer.set(next) {
            tracing::warn!("wake the computer for the schedule: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manager::CoreOptions;
    use std::path::Path;
    use tokio::sync::broadcast;

    async fn core_in(dir: &Path) -> Core {
        Core::start(CoreOptions {
            data_dir: dir.join("data"),
            ipc: false,
            clipboard: false,
        })
        .await
        .unwrap()
    }

    // Two queues finish ten seconds apart. Run past both deadlines on Tokio's virtual clock.
    async fn overlapping_countdowns(cancel: bool) -> Vec<PowerAction> {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        core.run_post_action(PostAction::Shutdown);
        tokio::time::sleep(Duration::from_secs(10)).await;
        core.run_post_action(PostAction::Sleep);
        tokio::time::sleep(Duration::from_secs(5)).await;
        if cancel {
            core.cancel_post_action();
        }
        tokio::time::sleep(Duration::from_secs(u64::from(POST_ACTION_GRACE_SECS) + 1)).await;
        core.0.power_requests.lock().clone()
    }

    #[tokio::test(start_paused = true)]
    async fn overlapping_countdowns_cancel_prevents_both_power_requests() {
        assert_eq!(
            overlapping_countdowns(true).await,
            Vec::<PowerAction>::new()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn overlapping_countdowns_only_run_the_visible_action() {
        assert_eq!(overlapping_countdowns(false).await, [PowerAction::Sleep]);
    }

    /// The "main" queue running, with a schedule whose stop time passed 10 s ago and whose
    /// finish action is the queue sound (so a failure only plays a sound).
    fn running_past_its_stop_time(core: &Core) {
        let now = chrono::Local::now().naive_local();
        let mut st = core.0.state.lock();
        st.last_schedule_tick = now - chrono::Duration::seconds(30);
        let q = st.queues.iter_mut().find(|q| q.id == "main").unwrap();
        q.running = true;
        q.schedule.enabled = true;
        q.schedule.stop_time = Some(
            (now - chrono::Duration::seconds(10))
                .format("%H:%M:%S")
                .to_string(),
        );
        q.schedule.on_complete = PostAction::Sound;
    }

    async fn finish_action_ran(rx: &mut broadcast::Receiver<CoreEvent>) -> bool {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                match rx.recv().await {
                    Ok(CoreEvent::PlaySound { kind }) if kind == "queue" => return true,
                    Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(_) => return false,
                }
            }
        })
        .await
        .unwrap_or(false)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_stop_time_runs_the_finish_action() {
        // #119: a queue stopped by its stop time never shut the computer down.
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let mut rx = core.subscribe();
        running_past_its_stop_time(&core);
        core.queue_tick();
        assert!(finish_action_ran(&mut rx).await, "the finish action ran");
        let main = core.queues().into_iter().find(|q| q.id == "main").unwrap();
        assert!(!main.running, "the stop time stopped the queue");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stopping_a_queue_by_hand_runs_no_finish_action() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        {
            let mut st = core.0.state.lock();
            let q = st.queues.iter_mut().find(|q| q.id == "main").unwrap();
            q.running = true;
            q.schedule.enabled = true;
            q.schedule.on_complete = PostAction::Sound;
        }
        let mut rx = core.subscribe();
        core.stop_queue("main");
        core.queue_tick();
        assert!(!finish_action_ran(&mut rx).await, "no finish action");
    }

    /// Waits, in real time, for a command started by the countdown to write `marker`.
    fn appears(marker: &Path) -> bool {
        for _ in 0..50 {
            if marker.exists() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        false
    }

    #[tokio::test(start_paused = true)]
    async fn a_finish_command_waits_for_the_countdown_and_can_be_cancelled() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let marker = tmp.path().join("ran.txt");
        let command = PostAction::Command(format!("echo ran> \"{}\"", marker.display()));
        core.run_post_action(command.clone());
        let pending = core.pending_post_action().expect("counting down");
        assert_eq!(pending.action, command);
        assert_eq!(pending.seconds, POST_ACTION_GRACE_SECS);
        core.cancel_post_action();
        assert_eq!(core.pending_post_action(), None);
        tokio::time::sleep(Duration::from_secs(60)).await;
        std::thread::sleep(Duration::from_millis(500));
        assert!(!marker.exists(), "a cancelled command ran");

        core.run_post_action(command);
        tokio::time::sleep(Duration::from_secs(u64::from(POST_ACTION_GRACE_SECS) - 1)).await;
        assert!(!marker.exists(), "it ran before the countdown ended");
        tokio::time::sleep(Duration::from_secs(2)).await;
        assert!(appears(&marker));
        assert_eq!(core.pending_post_action(), None);
    }

    #[tokio::test(start_paused = true)]
    async fn exit_waits_for_the_countdown_too() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let mut rx = core.subscribe();
        core.run_post_action(PostAction::Exit);
        tokio::time::sleep(Duration::from_secs(u64::from(POST_ACTION_GRACE_SECS) + 1)).await;
        let mut seen = Vec::new();
        while let Ok(event) = rx.try_recv() {
            match event {
                CoreEvent::PostActionPending { .. } => seen.push("pending"),
                CoreEvent::PostActionCleared => seen.push("cleared"),
                CoreEvent::ExitRequested => seen.push("exit"),
                _ => {}
            }
        }
        assert_eq!(seen, ["pending", "cleared", "exit"]);
    }

    #[tokio::test]
    async fn moving_a_waiting_download_stops_it_waiting() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let entry = crate::manager::NewItem {
            url: "http://127.0.0.1:9/a.bin".into(),
            ..Default::default()
        };
        let id = core
            .add_items(vec![entry], crate::manager::StartMode::Later)
            .unwrap()[0]
            .id
            .clone();
        let ids = std::slice::from_ref(&id);
        core.with_item(&id, |i| {
            i.queue_id = Some("main".into());
            i.status = Status::Queued;
        });
        core.assign_to_queue(ids, None);
        assert_eq!(core.item(&id).unwrap().status, Status::Idle);
    }

    #[tokio::test]
    async fn a_one_time_schedule_switches_off_once_its_start_has_passed() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let now = chrono::Local::now().naive_local();
        let schedule = |date: chrono::NaiveDateTime| Schedule {
            enabled: true,
            start_time: Some("10:00".into()),
            once_date: Some(date.format("%Y-%m-%d").to_string()),
            ..Default::default()
        };
        let mut main = core.queues().into_iter().find(|q| q.id == "main").unwrap();
        main.schedule = schedule(now + chrono::Duration::days(2));
        core.upsert_queue(main.clone()).unwrap();
        core.retire_once("main");
        assert!(core.queues()[0].schedule.enabled, "not started yet");
        main.schedule = schedule(now - chrono::Duration::days(2));
        core.upsert_queue(main).unwrap();
        core.retire_once("main");
        assert!(!core.queues()[0].schedule.enabled);
    }

    #[tokio::test]
    async fn the_wake_up_is_set_for_the_next_start_that_asks_for_it() {
        let tmp = tempfile::tempdir().unwrap();
        let core = core_in(tmp.path()).await;
        let at = chrono::Local::now() + chrono::Duration::hours(2);
        let mut main = core.queues().into_iter().find(|q| q.id == "main").unwrap();
        main.schedule = Schedule {
            enabled: true,
            start_time: Some(at.format("%H:%M").to_string()),
            wake: true,
            ..Default::default()
        };
        core.upsert_queue(main.clone()).unwrap();
        core.update_wake_timer();
        let set = core.0.wake.lock().at.expect("a wake-up");
        // The start's minute, less the margin.
        let start = at.timestamp() - at.timestamp() % 60;
        assert_eq!(set, start - WAKE_EARLY_SECS);
        main.schedule.wake = false;
        core.upsert_queue(main).unwrap();
        core.update_wake_timer();
        assert_eq!(core.0.wake.lock().at, None);
    }
}
