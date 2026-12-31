//! A minimal FTP server for the engine tests: any login, binary type, `SIZE`, `MDTM`, `REST`,
//! passive `RETR` (`PASV` / `EPSV`) of generated files, optionally encrypted and with the
//! shortcomings of real servers ([`FtpOptions`]).
//!
//! Every `PASV` / `EPSV` binds its own listener on an OS-assigned port, so concurrent sessions
//! never share a data port. (libunftp draws passive ports from a range and binds them with
//! `SO_REUSEADDR`; on Windows that lets a second session bind a port another session is still
//! listening on, the data connections reach the wrong sessions, and a multi-connection
//! download silently receives other segments' bytes.)

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use percent_encoding::{AsciiSet, CONTROLS, utf8_percent_encode};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::{JoinHandle, JoinSet};
use tokio_rustls::TlsAcceptor;

use crate::content::fill;

/// How long `RETR` waits for the client's data connection.
const DATA_ACCEPT_TIMEOUT: Duration = Duration::from_secs(10);
/// Bytes per data-connection write.
const CHUNK: usize = 64 * 1024;
/// Characters escaped in file names of [`FtpServer::url`].
const NAME: &AsciiSet = &CONTROLS.add(b' ').add(b'#').add(b'?').add(b'%');

#[derive(Debug, Clone, Copy)]
struct Generated {
    seed: u64,
    size: u64,
}

type Files = Arc<HashMap<String, Generated>>;

/// How the server behaves.
#[derive(Clone, Default)]
pub struct FtpOptions {
    /// Encryption: `AUTH TLS` is required before the login.
    pub tls: Option<TlsAcceptor>,
    /// With `tls`: encrypted from the first byte (port 990 style) instead of `AUTH TLS`.
    pub implicit: bool,
    /// `REST` isn't supported.
    pub no_rest: bool,
    /// `SIZE` isn't supported.
    pub no_size: bool,
    /// `PASV` names an address nobody can reach, as behind NAT.
    pub wrong_address: bool,
    /// Transfers stop after this many bytes and are answered with an error, this many times.
    pub cut: Option<(u64, u32)>,
    /// Connections are accepted, but nothing is ever said.
    pub silent: bool,
}

trait Io: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Io for T {}

/// A running FTP server on 127.0.0.1. Dropping it closes the listener and all sessions.
pub struct FtpServer {
    addr: SocketAddr,
    task: JoinHandle<()>,
    seen: Arc<Mutex<Vec<String>>>,
}

impl FtpServer {
    /// Serves `files` as `(name, seed, size)`; the content is [`crate::expected_bytes`]`(seed, ..)`.
    pub async fn start(files: &[(&str, u64, u64)]) -> io::Result<FtpServer> {
        FtpServer::start_with(files, FtpOptions::default()).await
    }

    /// [`FtpServer::start`] with a chosen behaviour.
    pub async fn start_with(
        files: &[(&str, u64, u64)],
        options: FtpOptions,
    ) -> io::Result<FtpServer> {
        let files: Files = Arc::new(
            files
                .iter()
                .map(|&(name, seed, size)| (name.to_string(), Generated { seed, size }))
                .collect(),
        );
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let seen = Arc::new(Mutex::new(Vec::new()));
        let shared = Shared {
            files,
            cuts: Arc::new(Mutex::new(options.cut.map_or(0, |c| c.1))),
            options,
            seen: seen.clone(),
        };
        let task = tokio::spawn(async move {
            // Owned by this task: aborting it aborts every session.
            let mut sessions = JoinSet::new();
            while let Ok((sock, _)) = listener.accept().await {
                sessions.spawn(session(sock, shared.clone()));
                while sessions.try_join_next().is_some() {}
            }
        });
        Ok(FtpServer { addr, task, seen })
    }

    /// Every command received so far, passwords included.
    pub fn commands(&self) -> Vec<String> {
        self.seen.lock().unwrap().clone()
    }

    /// Control connection address.
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// `ftp://ip:port/<name>` with the name percent-encoded.
    pub fn url(&self, name: &str) -> String {
        format!("ftp://{}/{}", self.addr, utf8_percent_encode(name, NAME))
    }
}

impl Drop for FtpServer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[derive(Clone)]
struct Shared {
    files: Files,
    options: FtpOptions,
    /// Transfers still to be cut short.
    cuts: Arc<Mutex<u32>>,
    seen: Arc<Mutex<Vec<String>>>,
}

async fn session(sock: TcpStream, shared: Shared) -> io::Result<()> {
    let local_ip = sock.local_addr()?.ip();
    let options = &shared.options;
    if options.silent {
        std::future::pending::<()>().await;
    }
    let mut secure = false;
    let mut control: Box<dyn Io> = Box::new(sock);
    if let (Some(tls), true) = (&options.tls, options.implicit) {
        control = Box::new(tls.accept(control).await?);
        secure = true;
    }
    let mut control = BufReader::new(control);
    control.write_all(b"220 tm-testserver FTP\r\n").await?;
    let lookup = |path: &str| shared.files.get(path.trim_start_matches('/')).copied();
    let mut rest = 0u64;
    let mut private_data = false;
    let mut passive: Option<TcpListener> = None;
    loop {
        let mut line = String::new();
        if control.read_line(&mut line).await? == 0 {
            return Ok(());
        }
        let line = line.trim_end();
        shared.seen.lock().unwrap().push(line.to_string());
        let (cmd, arg) = line.split_once(' ').unwrap_or((line, ""));
        let cmd = cmd.trim().to_ascii_uppercase();
        let reply = match cmd.as_str() {
            "AUTH" if options.tls.is_some() && !secure => {
                control.write_all(b"234 Go ahead\r\n").await?;
                control.flush().await?;
                let tls = options.tls.as_ref().expect("checked above");
                let encrypted: Box<dyn Io> = Box::new(tls.accept(control.into_inner()).await?);
                control = BufReader::new(encrypted);
                secure = true;
                continue;
            }
            "USER" if options.tls.is_some() && !secure => "530 Use encryption".to_string(),
            "USER" => "331 Any password will do".to_string(),
            "PASS" => "230 Logged in".to_string(),
            "PBSZ" if secure => "200 OK".to_string(),
            "PROT" if secure => {
                private_data = arg == "P";
                "200 OK".to_string()
            }
            "TYPE" | "NOOP" => "200 OK".to_string(),
            "SIZE" if !options.no_size => {
                lookup(arg).map_or_else(not_found, |f| format!("213 {}", f.size))
            }
            "MDTM" => lookup(arg).map_or_else(not_found, |_| "213 20240101000000".to_string()),
            "REST" if !options.no_rest => match arg.trim().parse() {
                Ok(n) => {
                    rest = n;
                    format!("350 Restarting at {n}")
                }
                Err(_) => "501 Bad offset".to_string(),
            },
            "PASV" | "EPSV" => {
                let l = TcpListener::bind((local_ip, 0)).await?;
                let port = l.local_addr()?.port();
                passive = Some(l);
                match local_ip {
                    IpAddr::V4(ip) if cmd == "PASV" => {
                        let [a, b, c, d] = if options.wrong_address {
                            [192, 0, 2, 1]
                        } else {
                            ip.octets()
                        };
                        let (p1, p2) = (port >> 8, port & 0xff);
                        format!("227 Entering Passive Mode ({a},{b},{c},{d},{p1},{p2})")
                    }
                    _ if cmd == "PASV" => "425 Use EPSV".to_string(),
                    _ => format!("229 Entering Extended Passive Mode (|||{port}|)"),
                }
            }
            "RETR" if options.tls.is_some() && !private_data => {
                "522 Encrypt the data connection".to_string()
            }
            "RETR" => {
                let offset = std::mem::take(&mut rest);
                match (lookup(arg), passive.take()) {
                    (None, _) => not_found(),
                    (Some(_), None) => "425 Use PASV first".to_string(),
                    (Some(f), Some(l)) => {
                        control
                            .write_all(b"150 Opening BINARY data connection\r\n")
                            .await?;
                        control.flush().await?;
                        let cut = options.cut.map(|c| c.0).filter(|_| {
                            let mut left = shared.cuts.lock().unwrap();
                            let cut = *left > 0;
                            *left = left.saturating_sub(1);
                            cut
                        });
                        let end = cut.map_or(f.size, |n| f.size.min(offset + n));
                        let sent = match tokio::time::timeout(DATA_ACCEPT_TIMEOUT, l.accept()).await
                        {
                            Ok(Ok((data, _))) => match &options.tls {
                                Some(tls) => match tls.accept(data).await {
                                    Ok(data) => send(data, f, offset, end).await.is_ok(),
                                    Err(_) => false,
                                },
                                None => send(data, f, offset, end).await.is_ok(),
                            },
                            _ => false,
                        };
                        if sent && cut.is_none() {
                            "226 Transfer complete".to_string()
                        } else {
                            "426 Transfer aborted".to_string()
                        }
                    }
                }
            }
            "QUIT" => {
                control.write_all(b"221 Bye\r\n").await?;
                return control.flush().await;
            }
            _ => "502 Command not implemented".to_string(),
        };
        control.write_all(format!("{reply}\r\n").as_bytes()).await?;
        control.flush().await?;
    }
}

fn not_found() -> String {
    "550 No such file".to_string()
}

async fn send(mut data: impl Io, f: Generated, mut off: u64, end: u64) -> io::Result<()> {
    let mut buf = vec![0u8; CHUNK];
    while off < end {
        let n = ((end - off) as usize).min(CHUNK);
        fill(f.seed, off, &mut buf[..n]);
        data.write_all(&buf[..n]).await?;
        off += n as u64;
    }
    data.shutdown().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;

    /// Minimal client: reads one reply line.
    async fn reply(r: &mut tokio::io::Lines<BufReader<tokio::net::tcp::OwnedReadHalf>>) -> String {
        r.next_line().await.unwrap().unwrap()
    }

    /// Opens a session and puts it into passive mode for `RETR f.bin` from `offset`;
    /// returns the control halves and the (not yet connected) data port.
    async fn passive_session(
        server: &FtpServer,
        offset: u64,
    ) -> (
        tokio::io::Lines<BufReader<tokio::net::tcp::OwnedReadHalf>>,
        tokio::net::tcp::OwnedWriteHalf,
        u16,
    ) {
        let (rd, mut wr) = TcpStream::connect(server.addr())
            .await
            .unwrap()
            .into_split();
        let mut rd = BufReader::new(rd).lines();
        assert!(reply(&mut rd).await.starts_with("220"));
        for (cmd, code) in [("USER a", "331"), ("PASS b", "230"), ("TYPE I", "200")] {
            wr.write_all(format!("{cmd}\r\n").as_bytes()).await.unwrap();
            assert!(reply(&mut rd).await.starts_with(code));
        }
        wr.write_all(format!("REST {offset}\r\n").as_bytes())
            .await
            .unwrap();
        assert!(reply(&mut rd).await.starts_with("350"));
        wr.write_all(b"EPSV\r\n").await.unwrap();
        let r = reply(&mut rd).await;
        let port = r
            .rsplit("|||")
            .next()
            .and_then(|p| p.trim_end_matches(")").trim_end_matches('|').parse().ok())
            .unwrap_or_else(|| panic!("bad EPSV reply {r}"));
        (rd, wr, port)
    }

    /// Many sessions in passive mode at the same time each get their own data port, and each
    /// data connection carries that session's offset (the libunftp-on-Windows failure mode).
    #[tokio::test]
    async fn concurrent_passive_sessions_get_their_own_data() {
        let size = 1 << 20;
        let server = FtpServer::start(&[("f.bin", 7, size)]).await.unwrap();
        let mut sessions = Vec::new();
        for i in 0..16u64 {
            sessions.push((i * 4096 + i, passive_session(&server, i * 4096 + i).await));
        }
        let mut ports: Vec<u16> = sessions.iter().map(|(_, (_, _, p))| *p).collect();
        ports.sort_unstable();
        ports.dedup();
        assert_eq!(ports.len(), sessions.len(), "data ports are unique");
        for (offset, (mut rd, mut wr, port)) in sessions {
            let mut data = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            wr.write_all(b"RETR /f.bin\r\n").await.unwrap();
            assert!(reply(&mut rd).await.starts_with("150"));
            let mut got = Vec::new();
            data.read_to_end(&mut got).await.unwrap();
            assert_eq!(got, crate::expected_bytes(7, offset..size));
            assert!(reply(&mut rd).await.starts_with("226"));
        }
    }

    #[tokio::test]
    async fn missing_file_and_url_encoding() {
        let server = FtpServer::start(&[("a b#.bin", 1, 10)]).await.unwrap();
        assert!(server.url("a b#.bin").ends_with("/a%20b%23.bin"));
        let (rd, mut wr) = TcpStream::connect(server.addr())
            .await
            .unwrap()
            .into_split();
        let mut rd = BufReader::new(rd).lines();
        reply(&mut rd).await;
        wr.write_all(b"SIZE /a b#.bin\r\nSIZE /nope\r\n")
            .await
            .unwrap();
        assert_eq!(reply(&mut rd).await, "213 10");
        assert!(reply(&mut rd).await.starts_with("550"));
    }
}
