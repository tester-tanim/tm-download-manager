//! Server and network faults: the finished file matches the source, or the download fails
//! with a clear error and leaves no file that only looks complete.

mod common;

use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use common::*;
use tm_engine::{DownloadEvent, Engine, EngineConfig, EngineError};
use tm_testserver::{LimitMode, ServerConfig, expected_sha256};

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn http_429_lowers_the_connection_count_and_still_completes() {
    let srv = server(ServerConfig {
        max_connections: Some(3),
        limit_mode: LimitMode::Status429,
        ..Default::default()
    })
    .await;
    let dir = tempfile::tempdir().unwrap();
    let size = 16 * MIB;
    let url = srv.url(&format!("/file/l.bin?size={size}&seed=3&throttle=4M"));
    let h = engine().start(request(&url, dir.path(), 12), None, vec![]);
    let events = collect_events(&h);
    let done = wait(&h, 120).await.unwrap();
    assert_eq!(sha256_file(&done.path), expected_sha256(3, size));
    assert!(
        events
            .lock()
            .unwrap()
            .iter()
            .any(|e| matches!(e, DownloadEvent::ServerLimitDetected { .. }))
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn silent_connections_are_dropped_after_the_read_timeout() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let size = 12 * MIB;
    let url = srv.url(&format!("/file/s.bin?size={size}&seed=4&stall_after=2M"));
    let eng = Engine::new(EngineConfig {
        connect_timeout: Duration::from_secs(5),
        read_timeout: Duration::from_secs(1),
        ..EngineConfig::default()
    });
    let h = eng.start(request(&url, dir.path(), 4), None, vec![]);
    let done = wait(&h, 120).await.unwrap();
    assert_eq!(sha256_file(&done.path), expected_sha256(4, size));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_changes_during_the_download_is_not_assembled() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let size = 24 * MIB;
    let url = srv.url(&format!("/file/m.bin?size={size}&seed=5&throttle=1M"));
    let h = engine().start(request(&url, dir.path(), 4), None, vec![]);
    wait_for_progress(&h, 2 * MIB).await;
    srv.set_version("m.bin", 1);
    let err = wait(&h, 120)
        .await
        .expect_err("mixed two versions of a file");
    assert!(!matches!(err, EngineError::Paused), "{err:?}");
    assert!(!dir.path().join("m.bin").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn resuming_a_file_that_became_shorter_fails() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let url = srv.url("/blob/t.bin");
    srv.put_blob(
        "t.bin",
        vec![1u8; 8 * MIB as usize],
        "application/octet-stream",
    );
    let mut req = request(&url, dir.path(), 4);
    req.speed_limit = MIB;
    let h = engine().start(req, None, vec![]);
    wait_for_progress(&h, MIB).await;
    h.pause().await;
    let paused = wait(&h, 30).await;
    assert!(matches!(paused, Err(EngineError::Paused)), "{paused:?}");
    let state = h.checkpoint().await.or_else(|| h.resume_state()).unwrap();
    // The server now answers the old ranges with 416.
    srv.put_blob("t.bin", vec![2u8; 1024], "application/octet-stream");
    let h = engine().start(request(&url, dir.path(), 4), Some(state), vec![]);
    wait(&h, 60).await.expect_err("resumed a different file");
    assert!(!dir.path().join("t.bin").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_larger_than_the_free_space_is_refused_with_a_clear_message() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let url = srv.url("/file/huge.bin?size=1048576G&seed=6");
    let h = engine().start(request(&url, dir.path(), 4), None, vec![]);
    let err = wait(&h, 60).await.unwrap_err();
    assert!(matches!(err, EngineError::NoSpace { .. }), "{err:?}");
    assert!(err.user_message().contains("disk space"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn downloads_go_out_through_the_chosen_address_only() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let size = 4 * MIB;
    let bound = |ip: IpAddr| {
        Engine::new(EngineConfig {
            connect_timeout: Duration::from_secs(5),
            local_address: Some(ip),
            max_retries: 1,
            ..EngineConfig::default()
        })
    };
    let url = srv.url(&format!("/file/i.bin?size={size}&seed=7"));
    let eng = bound(IpAddr::V4(Ipv4Addr::LOCALHOST));
    let h = eng.start(request(&url, dir.path(), 4), None, vec![]);
    assert_eq!(
        sha256_file(&wait(&h, 60).await.unwrap().path),
        expected_sha256(7, size)
    );
    // An address no interface of this computer has: nothing can be sent from it.
    let eng = bound(IpAddr::V4(Ipv4Addr::new(203, 0, 113, 7)));
    let h = eng.start(request(&url, dir.path(), 4), None, vec![]);
    wait(&h, 60).await.expect_err("used another interface");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_name_with_an_unreachable_ipv6_address_falls_back_to_ipv4() {
    // The server listens on 127.0.0.1 only, while "localhost" also resolves to ::1.
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let size = 4 * MIB;
    let url = srv
        .url(&format!("/file/f.bin?size={size}&seed=8"))
        .replace("127.0.0.1", "localhost");
    let h = engine().start(request(&url, dir.path(), 4), None, vec![]);
    let done = wait(&h, 60).await.unwrap();
    assert_eq!(sha256_file(&done.path), expected_sha256(8, size));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn several_downloads_from_one_host_with_different_connection_counts() {
    let srv = default_server().await;
    let dir = tempfile::tempdir().unwrap();
    let eng = engine();
    let size = 8 * MIB;
    let handles: Vec<_> = [1u8, 3, 8, 16, 32]
        .into_iter()
        .map(|n| {
            let url = srv.url(&format!("/file/n{n}.bin?size={size}&seed={n}&throttle=4M"));
            (n, eng.start(request(&url, dir.path(), n), None, vec![]))
        })
        .collect();
    for (n, h) in handles {
        let done = wait(&h, 120).await.unwrap();
        assert_eq!(sha256_file(&done.path), expected_sha256(u64::from(n), size));
    }
}
