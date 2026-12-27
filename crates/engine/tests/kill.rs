//! A real process is killed in the middle of a download, and a new one resumes it from the
//! checkpoint the first one left on disk. The finished file must match the source.

mod common;

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use common::*;
use tm_engine::ResumeState;
use tm_testserver::expected_sha256;

const URL: &str = "TMDM_KILL_URL";
const DIR: &str = "TMDM_KILL_DIR";
const CHECKPOINT: &str = "checkpoint.json";

/// The process that gets killed: this test binary run again with `URL` set. A normal test run
/// does nothing here.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn child_downloader() {
    let (Ok(url), Ok(dir)) = (std::env::var(URL), std::env::var(DIR)) else {
        return;
    };
    let dir = Path::new(&dir);
    let h = engine().start(request(&url, dir, 6), None, vec![]);
    let tmp = dir.join("checkpoint.tmp");
    loop {
        tokio::time::sleep(Duration::from_millis(100)).await;
        // `checkpoint` flushes the file data first, so what it claims survives the kill.
        if let Some(state) = h.checkpoint().await {
            std::fs::write(&tmp, state.to_json()).unwrap();
            std::fs::rename(&tmp, dir.join(CHECKPOINT)).unwrap();
        }
        assert!(!h.is_finished(), "finished before it was killed");
    }
}

/// Runs the child until its checkpoint claims at least `bytes`, then kills it.
fn download_until_killed(url: &str, dir: &Path, bytes: u64) -> ResumeState {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "child_downloader", "--nocapture"])
        .env(URL, url)
        .env(DIR, dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let started = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(50));
        let state = std::fs::read_to_string(dir.join(CHECKPOINT))
            .ok()
            .and_then(|json| ResumeState::from_json(&json).ok());
        if state.is_some_and(|s| s.downloaded() >= bytes) {
            break;
        }
        assert!(child.try_wait().unwrap().is_none(), "the child stopped");
        assert!(started.elapsed() < Duration::from_secs(60), "no checkpoint");
    }
    child.kill().unwrap();
    child.wait().unwrap();
    let json = std::fs::read_to_string(dir.join(CHECKPOINT)).unwrap();
    ResumeState::from_json(&json).unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_killed_download_resumes_to_the_same_bytes() {
    let srv = default_server().await;
    let size = 32 * MIB;
    let url = srv.url(&format!("/file/k.bin?size={size}&seed=23&throttle=1M"));
    let dir = tempfile::tempdir().unwrap();

    let (u, d) = (url.clone(), dir.path().to_path_buf());
    let state = tokio::task::spawn_blocking(move || download_until_killed(&u, &d, 4 * MIB))
        .await
        .unwrap();
    assert!(state.downloaded() < size);

    let h = engine().start(request(&url, dir.path(), 6), Some(state), vec![]);
    let done = wait(&h, 120).await.unwrap();
    assert_eq!(done.size, size);
    assert_eq!(sha256_file(&done.path), expected_sha256(23, size));
    // It continued: only the missing part travelled again.
    assert!(done.transferred < size, "downloaded {}", done.transferred);
}
