//! FTP integration tests: multi-connection downloads against tm-testserver's minimal FTP
//! server, plus interoperability checks against an embedded libunftp server (anonymous login,
//! passive mode).
//!
//! libunftp binds passive data ports from a range with `SO_REUSEADDR`. On Windows that lets two
//! sessions listen on the same port at once, so concurrent data connections can reach the wrong
//! session and a multi-connection download receives another segment's bytes. Multi-connection
//! tests therefore use libunftp only where that cannot happen.

mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::*;
use tm_engine::{EngineConfig, EngineError, ProxyConfig, ResumeKind};
use tm_testserver::{FtpOptions, FtpServer, expected_sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional};
use tokio::net::{TcpListener, TcpStream};

const SEED: u64 = 31;
const SIZE: u64 = 24 * MIB + 3;
const NAME: &str = "big file.bin";

/// Starts a libunftp server serving `root`; returns its port.
async fn libunftp_server(root: std::path::PathBuf) -> u16 {
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let base = 40_000 + fastrand::u16(0..200) * 100;
    let server = libunftp::ServerBuilder::new(Box::new(move || {
        unftp_sbe_fs::Filesystem::new(root.clone()).unwrap()
    }))
    .passive_ports(base..=base + 99)
    .build()
    .unwrap();
    tokio::spawn(server.listen(format!("127.0.0.1:{port}")));
    // Wait until it accepts connections.
    for _ in 0..100 {
        if tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_ok()
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    port
}

/// Probe, full multi-connection download, then pause (speed limited so it is still running)
/// and resume in a new engine; both results must be byte-exact.
async fn multi_connection_download_and_resume(url: &str) {
    // Probe.
    let dir = tempfile::tempdir().unwrap();
    let info = engine().probe(&request(url, dir.path(), 4)).await.unwrap();
    assert_eq!(info.size, Some(SIZE));
    assert!(info.resumable);
    assert_eq!(info.file_name, NAME);

    // Full multi-connection download.
    let h = engine().start(request(url, dir.path(), 4), None, vec![]);
    let events = collect_events(&h);
    let done = wait(&h, 120).await.unwrap();
    assert_eq!(done.path, dir.path().join(NAME));
    let splits = events
        .lock()
        .unwrap()
        .iter()
        .filter(|e| matches!(e, tm_engine::DownloadEvent::SegmentSplit { .. }))
        .count();
    assert!(
        splits >= 3,
        "expected several REST+RETR connections, got {splits} splits"
    );
    assert_eq!(sha256_file(&done.path), expected_sha256(SEED, SIZE));

    // Pause and resume in a new engine.
    let dir = tempfile::tempdir().unwrap();
    let mut req = request(url, dir.path(), 4);
    req.speed_limit = 8 * MIB;
    let h = engine().start(req, None, vec![]);
    wait_for_progress(&h, 4 * MIB).await;
    let state = h.pause().await.expect("state");
    assert_eq!(state.kind, ResumeKind::Ftp);
    assert!(state.downloaded() >= 4 * MIB && state.downloaded() < SIZE);
    let done = wait(
        &engine().start(request(url, dir.path(), 4), Some(state), vec![]),
        120,
    )
    .await
    .unwrap();
    assert_eq!(sha256_file(&done.path), expected_sha256(SEED, SIZE));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_multi_connection_download_and_resume() {
    let server = FtpServer::start(&[(NAME, SEED, SIZE)]).await.unwrap();
    multi_connection_download_and_resume(&server.url(NAME)).await;
}

/// The same against libunftp, where its passive ports cannot be shared (see the module docs).
#[cfg(not(windows))]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_multi_connection_download_and_resume_libunftp() {
    let root = tempfile::tempdir().unwrap();
    let content = tm_testserver::expected_bytes(SEED, 0..SIZE);
    std::fs::write(root.path().join(NAME), content).unwrap();
    let port = libunftp_server(root.path().to_path_buf()).await;
    multi_connection_download_and_resume(&format!("ftp://127.0.0.1:{port}/big%20file.bin")).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_missing_file_is_fatal() {
    let root = tempfile::tempdir().unwrap();
    let port = libunftp_server(root.path().to_path_buf()).await;
    let dir = tempfile::tempdir().unwrap();
    let h = engine().start(
        request(&format!("ftp://127.0.0.1:{port}/nope.bin"), dir.path(), 4),
        None,
        vec![],
    );
    assert!(matches!(
        wait(&h, 30).await.unwrap_err(),
        EngineError::Ftp { .. }
    ));
}

/// Downloads the file from a server with these shortcomings, on up to 8 connections.
async fn from_server_with(options: FtpOptions) -> (FtpServer, bool) {
    let server = FtpServer::start_with(&[(NAME, SEED, SIZE)], options)
        .await
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let req = request(&server.url(NAME), dir.path(), 8);
    let resumable = engine().probe(&req).await.unwrap().resumable;
    let done = wait(&engine().start(req, None, vec![]), 120).await.unwrap();
    assert_eq!(sha256_file(&done.path), expected_sha256(SEED, SIZE));
    (server, resumable)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_server_that_cannot_resume_uses_one_connection() {
    let (server, resumable) = from_server_with(FtpOptions {
        no_rest: true,
        ..Default::default()
    })
    .await;
    assert!(!resumable);
    let transfers = server.commands();
    let transfers = transfers.iter().filter(|c| c.starts_with("RETR"));
    assert_eq!(transfers.count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_server_naming_a_wrong_address() {
    let (_, resumable) = from_server_with(FtpOptions {
        wrong_address: true,
        ..Default::default()
    })
    .await;
    assert!(resumable);
}

/// Without a size only the server's answer tells a whole file from one that was cut short.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_unknown_size_cut_short_is_fetched_again() {
    let (server, _) = from_server_with(FtpOptions {
        no_size: true,
        cut: Some((3 * MIB, 1)),
        ..Default::default()
    })
    .await;
    let transfers = server.commands();
    let transfers = transfers.iter().filter(|c| c.starts_with("RETR"));
    assert_eq!(transfers.count(), 2);
}

#[tokio::test]
async fn ftp_silent_server_times_out() {
    let options = FtpOptions {
        silent: true,
        ..Default::default()
    };
    let server = FtpServer::start_with(&[(NAME, SEED, SIZE)], options)
        .await
        .unwrap();
    let engine = tm_engine::Engine::new(EngineConfig {
        read_timeout: Duration::from_millis(300),
        ..EngineConfig::default()
    });
    let dir = tempfile::tempdir().unwrap();
    let mut req = request(&server.url(NAME), dir.path(), 4);
    req.max_retries = Some(1);
    let e = wait(&engine.start(req, None, vec![]), 20).await;
    assert!(matches!(e.unwrap_err(), EngineError::Timeout));
}

/// What a proxy was asked to connect to, with the login it was given.
type Asked = Arc<Mutex<Vec<(String, String)>>>;

/// An HTTP (`CONNECT`) or SOCKS5 proxy that wants the login `me` / `pa ss`. Every name leads
/// to this computer, so a server reached by a made-up name was reached through the proxy.
async fn proxy(socks: bool) -> (String, Asked) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let asked = Asked::default();
    let seen = asked.clone();
    tokio::spawn(async move {
        while let Ok((mut c, _)) = listener.accept().await {
            let seen = seen.clone();
            tokio::spawn(async move {
                let (host, port, login) = if socks {
                    let n = usize::from(c.read_u16().await? & 0xff);
                    c.read_exact(&mut vec![0; n]).await?;
                    c.write_all(&[5, 2]).await?;
                    c.read_u8().await?;
                    let mut login = Vec::new();
                    for end in *b": " {
                        let mut part = vec![0; usize::from(c.read_u8().await?)];
                        c.read_exact(&mut part).await?;
                        login.extend(part);
                        login.push(end);
                    }
                    c.write_all(&[1, 0]).await?;
                    c.read_exact(&mut [0; 3]).await?;
                    assert_eq!(c.read_u8().await?, 3, "the proxy resolves the name");
                    let mut host = vec![0; usize::from(c.read_u8().await?)];
                    c.read_exact(&mut host).await?;
                    let port = c.read_u16().await?;
                    c.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
                    (host, port, login)
                } else {
                    let mut head = Vec::new();
                    while !head.ends_with(b"\r\n\r\n") {
                        head.push(c.read_u8().await?);
                    }
                    let head = String::from_utf8(head).unwrap();
                    let target = head.split(' ').nth(1).unwrap();
                    let (host, port) = target.rsplit_once(':').unwrap();
                    let login = head.split("Basic ").nth(1).unwrap_or_default();
                    c.write_all(b"HTTP/1.1 200 Connected\r\n\r\n").await?;
                    (host.into(), port.parse().unwrap(), login.trim().into())
                };
                let text = |b: Vec<u8>| String::from_utf8(b).unwrap().trim().to_string();
                seen.lock().unwrap().push((text(host), text(login)));
                let mut server = TcpStream::connect(("127.0.0.1", port)).await?;
                copy_bidirectional(&mut c, &mut server).await
            });
        }
    });
    (addr, asked)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ftp_goes_through_the_proxy() {
    let server = FtpServer::start(&[(NAME, SEED, SIZE)]).await.unwrap();
    let url = server.url(NAME).replace("127.0.0.1", "files.invalid");
    for socks in [true, false] {
        let (url_of_proxy, asked) = proxy(socks).await;
        let (username, password) = (Some("me".to_string()), Some("pa ss".to_string()));
        let dir = tempfile::tempdir().unwrap();
        let mut req = request(&url, dir.path(), 4);
        req.proxy = Some(if socks {
            ProxyConfig::Socks5 {
                url: url_of_proxy,
                username,
                password,
            }
        } else {
            ProxyConfig::Http {
                url: url_of_proxy,
                username,
                password,
            }
        });
        let done = wait(&engine().start(req, None, vec![]), 120).await.unwrap();
        assert_eq!(sha256_file(&done.path), expected_sha256(SEED, SIZE));
        let asked = asked.lock().unwrap();
        let login = if socks { "me:pa ss" } else { "bWU6cGEgc3M=" };
        assert!(asked.len() >= 4, "control and data connections: {asked:?}");
        assert!(
            asked.iter().all(|a| a.0 == "files.invalid" && a.1 == login),
            "{asked:?}"
        );
    }
}
