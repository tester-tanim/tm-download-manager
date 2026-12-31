//! FTP / FTPS downloads with `suppaftp`: `SIZE` probe, multiple connections via `REST` +
//! `RETR` per segment, passive mode, resume with size/`MDTM` checks, HTTP and SOCKS5 proxies.
//!
//! `ftps://` starts plain and switches with `AUTH TLS` (explicit); port 990 is encrypted from
//! the first byte (implicit). Without a port, 21 is tried first and then 990.

use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bytes::{Bytes, BytesMut};
use percent_encoding::percent_decode_str;
use suppaftp::tokio::{
    AsyncRustlsConnector, AsyncRustlsFtpStream, AsyncRustlsStream, TransferStream,
};
use suppaftp::types::FileType;
use suppaftp::{FtpError, Mode, Status};
use tokio::io::AsyncReadExt;
use tokio::net::{TcpListener, TcpSocket, TcpStream};
use tokio::sync::mpsc::UnboundedReceiver;
use url::Url;

use crate::backoff::Backoff;
use crate::engine::EngineInner;
use crate::error::EngineError;
use crate::filename;
use crate::job::{Command, JobShared, ProgressSource, StopReason};
use crate::limiter::RateLimiter;
use crate::progress::{Completed, DownloadEvent, DownloadState, ProbeInfo};
use crate::request::{Credentials, DownloadRequest};
use crate::resume::{ResumeKind, ResumeState};
use crate::segmented::supervisor::{self, Params};
use crate::segmented::table::{SegmentTable, WorkerId};
use crate::segmented::writer::Writer;
use crate::segmented::{ChunkStream, FailKind, FetchError, FetcherFactory, RangeFetcher, SegCtx};
use crate::storage;
use crate::transfer::{self, Paths, end_job};
use crate::tunnel::Tunnel;

type Ftp = AsyncRustlsFtpStream;

/// Read buffer per data-connection read.
const READ_CHUNK: usize = 64 * 1024;
/// The port of implicit FTPS.
const IMPLICIT_PORT: u16 = 990;

/// Where and how to connect.
#[derive(Debug, Clone)]
pub(crate) struct FtpTarget {
    pub host: String,
    pub port: u16,
    pub path: String,
    pub user: String,
    pub pass: String,
    pub secure: bool,
    /// `ftps://` without a port: 990 is tried when nothing answers on 21.
    pub any_port: bool,
}

impl FtpTarget {
    /// Parses an `ftp://` / `ftps://` URL; credentials come from the URL, then `creds`, then
    /// anonymous.
    pub(crate) fn parse(url: &Url, creds: Option<&Credentials>) -> Result<FtpTarget, EngineError> {
        let secure = match url.scheme() {
            "ftp" => false,
            "ftps" => true,
            s => {
                return Err(EngineError::InvalidUrl {
                    message: format!("unsupported scheme {s}"),
                });
            }
        };
        let host = url.host_str().ok_or_else(|| EngineError::InvalidUrl {
            message: "missing host".into(),
        })?;
        let decode = |s: &str| percent_decode_str(s).decode_utf8_lossy().into_owned();
        let path = decode(url.path());
        if path.is_empty() || path.ends_with('/') {
            return Err(EngineError::InvalidUrl {
                message: "the FTP URL does not name a file".into(),
            });
        }
        let (user, pass) = if !url.username().is_empty() {
            (
                decode(url.username()),
                url.password().map(decode).unwrap_or_default(),
            )
        } else if let Some(c) = creds {
            (c.username.clone(), c.password.clone())
        } else {
            ("anonymous".to_string(), "anonymous@".to_string())
        };
        if [&path, &user, &pass]
            .iter()
            .any(|s| s.bytes().any(|b| matches!(b, b'\r' | b'\n' | b'\0')))
        {
            return Err(EngineError::InvalidUrl {
                message: "control characters are not allowed in FTP URLs or credentials".into(),
            });
        }
        Ok(FtpTarget {
            host: host
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_string(),
            port: url.port().unwrap_or(21),
            path,
            user,
            pass,
            secure,
            any_port: secure && url.port().is_none(),
        })
    }
}

struct FtpCtx {
    target: FtpTarget,
    tls: Option<tokio_rustls::TlsConnector>,
    connect_timeout: Duration,
    /// How long the server may take to answer a command.
    reply_timeout: Duration,
    local_address: Option<IpAddr>,
    proxy: Option<Tunnel>,
    /// [`IMPLICIT_PORT`], except in tests.
    implicit_port: u16,
    /// The server was found on `implicit_port` ([`FtpTarget::any_port`]).
    on_implicit_port: AtomicBool,
}

/// `work`, or a timeout to be retried: a server that stops answering must not hold a download.
async fn within<T>(
    limit: Duration,
    work: impl Future<Output = Result<T, FetchError>>,
) -> Result<T, FetchError> {
    tokio::time::timeout(limit, work)
        .await
        .unwrap_or_else(|_| Err(FetchError::transient(EngineError::Timeout)))
}

fn map_ftp(e: FtpError) -> FetchError {
    match e {
        FtpError::ConnectionError(io) => FetchError::maybe_refused(EngineError::Network {
            message: format!("FTP connection: {io}"),
        }),
        FtpError::UnexpectedResponse(r) => {
            let code = r.status.code();
            let text = format!("{code} {}", String::from_utf8_lossy(&r.body).trim());
            let lower = text.to_ascii_lowercase();
            let too_many =
                lower.contains("too many") || lower.contains("maximum") || lower.contains("limit");
            match code {
                421 => FetchError::refused(
                    EngineError::Network {
                        message: format!("FTP: {text}"),
                    },
                    None,
                ),
                530 if too_many => FetchError::refused(
                    EngineError::Network {
                        message: format!("FTP: {text}"),
                    },
                    None,
                ),
                530 | 331 | 332 => FetchError::fatal(EngineError::AuthRequired),
                400..=499 => FetchError::transient(EngineError::Network {
                    message: format!("FTP: {text}"),
                }),
                _ => FetchError::fatal(EngineError::Ftp { message: text }),
            }
        }
        FtpError::SecureError(s) => FetchError::fatal(EngineError::Ftp {
            message: format!("TLS: {s}"),
        }),
        other => FetchError::transient(EngineError::Network {
            message: format!("FTP: {other}"),
        }),
    }
}

/// The first address that answers: IPv4 and IPv6 fall back to each other. With a chosen source
/// address only addresses of its family are tried.
pub(crate) async fn connect_any(
    addrs: impl Iterator<Item = SocketAddr>,
    local: Option<IpAddr>,
    timeout: Duration,
) -> std::io::Result<TcpStream> {
    let mut last = std::io::Error::new(std::io::ErrorKind::NotFound, "no usable address");
    for addr in addrs.filter(|a| local.is_none_or(|l| l.is_ipv4() == a.is_ipv4())) {
        let socket = if addr.is_ipv4() {
            TcpSocket::new_v4()?
        } else {
            TcpSocket::new_v6()?
        };
        if let Some(ip) = local {
            socket.bind(SocketAddr::new(ip, 0))?;
        }
        match tokio::time::timeout(timeout, socket.connect(addr)).await {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(e)) => last = e,
            Err(_) => last = std::io::ErrorKind::TimedOut.into(),
        }
    }
    Err(last)
}

/// A TCP connection to `port` of `host`, through the proxy if there is one.
async fn dial(ctx: &FtpCtx, host: &str, port: u16) -> std::io::Result<TcpStream> {
    if let Some(proxy) = &ctx.proxy {
        return proxy
            .connect(host, port, ctx.local_address, ctx.connect_timeout)
            .await;
    }
    let addrs = tokio::time::timeout(ctx.connect_timeout, tokio::net::lookup_host((host, port)))
        .await
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))??;
    connect_any(addrs, ctx.local_address, ctx.connect_timeout).await
}

/// An implicit FTPS session over `stream`. `suppaftp` only opens those itself, directly, so it
/// is handed a loopback port joined to `stream`; what passes there is already encrypted.
async fn connect_implicit(
    mut stream: TcpStream,
    tls: &tokio_rustls::TlsConnector,
    host: &str,
) -> Result<Ftp, FtpError> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(FtpError::ConnectionError)?;
    let addr = listener.local_addr().map_err(FtpError::ConnectionError)?;
    tokio::spawn(async move {
        if let Ok(Ok((mut inner, _))) =
            tokio::time::timeout(Duration::from_secs(10), listener.accept()).await
        {
            let _ = tokio::io::copy_bidirectional(&mut inner, &mut stream).await;
        }
    });
    let mut ftp =
        Ftp::connect_secure_implicit(addr, AsyncRustlsConnector::from(tls.clone()), host).await?;
    // The data connections are to be encrypted too.
    ftp.custom_command("PBSZ 0", &[Status::CommandOk]).await?;
    ftp.custom_command("PROT P", &[Status::CommandOk]).await?;
    Ok(ftp)
}

async fn connect(ctx: &Arc<FtpCtx>) -> Result<Ftp, FetchError> {
    let t = &ctx.target;
    let mut port = t.port;
    if t.any_port && ctx.on_implicit_port.load(Ordering::Acquire) {
        port = ctx.implicit_port;
    }
    let mut dialled = dial(ctx, &t.host, port).await;
    if dialled.is_err()
        && t.any_port
        && port != ctx.implicit_port
        && let Ok(stream) = dial(ctx, &t.host, ctx.implicit_port).await
    {
        ctx.on_implicit_port.store(true, Ordering::Release);
        port = ctx.implicit_port;
        dialled = Ok(stream);
    }
    let stream = dialled.map_err(|e| {
        let refused_by_proxy = e.kind() == std::io::ErrorKind::PermissionDenied;
        let error = EngineError::network(format!("cannot connect to {}: {e}", t.host));
        if refused_by_proxy {
            FetchError::fatal(error)
        } else {
            FetchError::transient(error)
        }
    })?;
    // Data connections go to the same server as this one. The address in the server's PASV
    // reply is ignored: behind NAT it is often a private one, and it could name any machine.
    let (data_host, ipv6) = if ctx.proxy.is_some() {
        (t.host.clone(), t.host.contains(':'))
    } else {
        let peer = stream
            .peer_addr()
            .map_err(|e| FetchError::transient(EngineError::network(e.to_string())))?;
        (peer.ip().to_string(), peer.is_ipv6())
    };
    within(ctx.reply_timeout, async {
        let mut ftp = match &ctx.tls {
            Some(tls) if port == ctx.implicit_port => connect_implicit(stream, tls, &t.host).await,
            Some(tls) => {
                Ftp::connect_with_stream(stream)
                    .await
                    .map_err(map_ftp)?
                    .into_secure(AsyncRustlsConnector::from(tls.clone()), &t.host)
                    .await
            }
            None => Ftp::connect_with_stream(stream).await,
        }
        .map_err(map_ftp)?;
        let data = ctx.clone();
        ftp = ftp.passive_stream_builder(move |addr| {
            let (ctx, host) = (data.clone(), data_host.clone());
            Box::pin(async move {
                tokio::spawn(async move { dial(&ctx, &host, addr.port()).await })
                    .await
                    .map_err(std::io::Error::other)
                    .flatten()
                    .map_err(FtpError::ConnectionError)
            })
        });
        // PASV can only name an IPv4 address.
        ftp.set_mode(if ipv6 {
            Mode::ExtendedPassive
        } else {
            Mode::Passive
        });
        ftp.login(t.user.as_str(), t.pass.as_str())
            .await
            .map_err(map_ftp)?;
        ftp.transfer_type(FileType::Binary).await.map_err(map_ftp)?;
        Ok(ftp)
    })
    .await
}

/// An FTP data connection (`RETR` from an offset).
pub(crate) struct FtpStream {
    inner: Option<TransferStream<AsyncRustlsStream>>,
    clean: Arc<AtomicBool>,
}

impl ChunkStream for FtpStream {
    async fn next_chunk(&mut self) -> Result<Option<Bytes>, FetchError> {
        let Some(s) = self.inner.as_mut() else {
            return Ok(None);
        };
        let mut buf = BytesMut::with_capacity(READ_CHUNK);
        let n = match s.read_buf(&mut buf).await {
            Ok(n) => n,
            // Many servers close an encrypted connection without saying so. Whether the file
            // was complete is what the transfer reply below tells.
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => 0,
            Err(e) => {
                return Err(FetchError::transient(EngineError::Network {
                    message: format!("FTP data: {e}"),
                }));
            }
        };
        if n == 0 {
            // The server says whether it sent everything (without a known size nothing else
            // does), and reading that keeps the control connection usable.
            let s = self.inner.take().expect("checked above");
            s.finish().await.map_err(map_ftp)?;
            self.clean.store(true, Ordering::Release);
            return Ok(None);
        }
        Ok(Some(buf.freeze()))
    }
}

/// One worker's FTP control connection.
pub(crate) struct FtpFetcher {
    ctx: Arc<FtpCtx>,
    conn: Option<Ftp>,
    /// Whether the previous transfer on `conn` was completed cleanly (otherwise reconnect).
    last_clean: Arc<AtomicBool>,
}

impl RangeFetcher for FtpFetcher {
    type Stream = FtpStream;

    async fn open(&mut self, from: u64, _to: Option<u64>) -> Result<FtpStream, FetchError> {
        if !self.last_clean.load(Ordering::Acquire) {
            // An aborted transfer leaves the control connection in an uncertain state.
            self.conn = None;
        }
        if self.conn.is_none() {
            self.conn = Some(connect(&self.ctx).await?);
        }
        let ftp = self.conn.as_mut().expect("connected above");
        let path = self.ctx.target.path.clone();
        let result = within(self.ctx.reply_timeout, async {
            if from > 0 {
                ftp.resume_transfer(from as usize).await.map_err(map_ftp)?;
            }
            ftp.retr_as_stream(path).await.map_err(map_ftp)
        })
        .await;
        match result {
            Ok(ts) => {
                let clean = Arc::new(AtomicBool::new(false));
                self.last_clean = clean.clone();
                Ok(FtpStream {
                    inner: Some(ts),
                    clean,
                })
            }
            Err(e) => {
                self.conn = None;
                Err(e)
            }
        }
    }

    fn bounded(&self) -> bool {
        false
    }
}

struct FtpFactory {
    ctx: Arc<FtpCtx>,
    /// The probe's control connection, handed to the first worker.
    first: Mutex<Option<Ftp>>,
}

impl FetcherFactory for FtpFactory {
    type Fetcher = FtpFetcher;
    fn create(&self, _worker: WorkerId) -> FtpFetcher {
        FtpFetcher {
            ctx: self.ctx.clone(),
            conn: self.first.lock().expect("ftp first lock").take(),
            last_clean: Arc::new(AtomicBool::new(true)),
        }
    }
}

/// Result of the FTP probe.
struct FtpProbe {
    info: ProbeInfo,
    size: Option<u64>,
    resumable: bool,
    /// The connection used, if it is still good for a transfer.
    conn: Option<Ftp>,
}

/// Whether the server continues a file from an offset (`REST`). The offset is put back to 0
/// afterwards; a server that won't do that gives `None`: the connection can't be used again.
async fn accepts_rest(ftp: &mut Ftp) -> Option<bool> {
    let expected = [Status::RequestFilePending];
    match ftp.custom_command("REST 1", &expected).await {
        Ok(_) => ftp
            .custom_command("REST 0", &expected)
            .await
            .is_ok()
            .then_some(true),
        Err(FtpError::UnexpectedResponse(_)) => Some(false),
        Err(_) => None,
    }
}

async fn probe_ftp(ctx: &Arc<FtpCtx>, url: &Url) -> Result<FtpProbe, FetchError> {
    let ftp = connect(ctx).await?;
    within(ctx.reply_timeout, probe_file(ctx, ftp, url)).await
}

async fn probe_file(ctx: &FtpCtx, mut ftp: Ftp, url: &Url) -> Result<FtpProbe, FetchError> {
    let path = ctx.target.path.clone();
    let size = match ftp.size(&path).await {
        Ok(s) => Some(s as u64),
        Err(FtpError::UnexpectedResponse(r)) if r.status.code() == 550 => {
            // SIZE is answered with 550 both for missing files and for unsupported cases;
            // MDTM tells them apart (a missing file fails there too).
            if ftp.mdtm(&path).await.is_err() {
                return Err(FetchError::fatal(EngineError::Ftp {
                    message: format!("550 {} not found", ctx.target.path),
                }));
            }
            None
        }
        // The server doesn't know SIZE: the file ends where the transfer does.
        Err(FtpError::UnexpectedResponse(r)) if matches!(r.status.code(), 500..=504) => None,
        Err(e) => return Err(map_ftp(e)),
    };
    let last_modified = ftp.mdtm(&path).await.ok().map(|t| t.to_string());
    let rest = match size {
        Some(_) => accepts_rest(&mut ftp).await,
        None => Some(false),
    };
    let resumable = rest == Some(true);
    let name = filename::derive_file_name(None, url, None);
    let mime = mime_guess::from_path(&name)
        .first()
        .map(|m| m.essence_str().to_string());
    let info = ProbeInfo {
        final_url: url.clone(),
        file_name: name,
        size,
        resumable,
        mime,
        etag: None,
        last_modified,
        accept_ranges: resumable,
        content_encoding: None,
    };
    Ok(FtpProbe {
        info,
        size,
        resumable,
        conn: rest.is_some().then_some(ftp),
    })
}

fn build_ctx(
    engine: &EngineInner,
    url: &Url,
    req: &DownloadRequest,
) -> Result<Arc<FtpCtx>, EngineError> {
    let cfg = engine.config();
    let target = FtpTarget::parse(url, req.auth.as_ref())?;
    let proxy = Tunnel::new(req.proxy.as_ref().unwrap_or(&cfg.default_proxy))?;
    let tls = if target.secure {
        let mut cfg = engine.tls()?;
        cfg.alpn_protocols.clear();
        Some(tokio_rustls::TlsConnector::from(Arc::new(cfg)))
    } else {
        None
    };
    Ok(Arc::new(FtpCtx {
        target,
        tls,
        connect_timeout: cfg.connect_timeout,
        reply_timeout: cfg.read_timeout,
        local_address: cfg.local_address,
        proxy,
        implicit_port: IMPLICIT_PORT,
        on_implicit_port: AtomicBool::new(false),
    }))
}

/// Probes an FTP URL (for [`crate::Engine::probe`]).
pub(crate) async fn probe(
    engine: &EngineInner,
    req: &DownloadRequest,
) -> Result<ProbeInfo, EngineError> {
    let ctx = build_ctx(engine, &req.url, req)?;
    let p = probe_ftp(&ctx, &req.url).await.map_err(|e| e.error)?;
    if let Some(mut conn) = p.conn {
        let _ = tokio::time::timeout(Duration::from_secs(1), conn.quit()).await;
    }
    Ok(p.info)
}

fn stopped_error(job: &JobShared) -> EngineError {
    match job.stop_reason() {
        Some(StopReason::Cancel { .. }) => EngineError::Cancelled,
        _ => EngineError::Paused,
    }
}

/// Entry point of an FTP job.
pub(crate) async fn run(
    engine: Arc<EngineInner>,
    job: Arc<JobShared>,
    req: DownloadRequest,
    resume: Option<ResumeState>,
    extra_limiters: Vec<Arc<RateLimiter>>,
    mut cmd_rx: UnboundedReceiver<Command>,
) -> (Result<Completed, EngineError>, Option<ResumeState>) {
    let run_started = Instant::now();
    let cfg = engine.config();
    let max_retries = req.max_retries.unwrap_or(cfg.max_retries);
    let url = resume
        .as_ref()
        .map_or_else(|| req.url.clone(), |r| r.url.clone());
    let ctx = match build_ctx(&engine, &url, &req) {
        Ok(c) => c,
        Err(e) => return (Err(e), None),
    };
    // Probe with retries.
    let mut backoff = Backoff::default();
    let mut attempt = 0;
    let probe = loop {
        let r = tokio::select! {
            r = probe_ftp(&ctx, &url) => r,
            _ = job.stop.cancelled() => return (Err(stopped_error(&job)), None),
        };
        match r {
            Ok(p) => break p,
            Err(e)
                if e.kind != FailKind::Fatal && e.error.is_transient() && attempt < max_retries =>
            {
                attempt += 1;
                let delay = backoff.next_delay();
                job.emit(DownloadEvent::Retrying {
                    reason: e.error.to_string(),
                    attempt,
                    delay,
                });
                tokio::select! {
                    _ = tokio::time::sleep(delay) => {}
                    _ = job.stop.cancelled() => return (Err(stopped_error(&job)), None),
                }
            }
            Err(e) => return (Err(e.error), None),
        }
    };

    // Resume or fresh start.
    let mut fixed = None;
    let resume = match resume {
        // Another download has this name by now (this one's part file was deleted): starting over
        // under a new name, or both would write into one file.
        Some(r) if crate::parts::is_taken(&r.part_path, job.id) => {
            job.emit(DownloadEvent::Restarted {
                reason: "the unfinished file is gone; starting over".into(),
            });
            None
        }
        Some(r) if r.kind == ResumeKind::Ftp && r.resumable && probe.resumable => {
            let same = r.total_size == probe.size
                && (r.last_modified.is_none()
                    || probe.info.last_modified.is_none()
                    || r.last_modified == probe.info.last_modified);
            if !same {
                return (Err(EngineError::ValidatorMismatch), Some(r));
            }
            match r.verify_against_disk() {
                Ok(()) => Some(r),
                Err(e) => {
                    job.emit(DownloadEvent::Restarted {
                        reason: e.to_string(),
                    });
                    let _ = std::fs::remove_file(&r.part_path);
                    fixed = Some(r.final_path.clone());
                    None
                }
            }
        }
        Some(r) => {
            job.emit(DownloadEvent::Restarted {
                reason: "the download cannot be resumed; starting over".into(),
            });
            let _ = std::fs::remove_file(&r.part_path);
            fixed = Some(r.final_path.clone());
            None
        }
        None => None,
    };
    job.emit(DownloadEvent::Probed(probe.info.clone()));
    let ranged = probe.resumable;
    let (table, file, paths) = match &resume {
        Some(r) => {
            let total = r.total_size.unwrap_or(0);
            let file = match storage::open_part_file(&r.part_path) {
                Ok(f) => f,
                Err(e) => return (Err(EngineError::from_io(&e, 0)), None),
            };
            let table = Arc::new(SegmentTable::from_states(
                &r.segments,
                total,
                cfg.min_split_size,
            ));
            (
                table,
                file,
                Paths {
                    part: r.part_path.clone(),
                    final_path: r.final_path.clone(),
                },
            )
        }
        None => {
            let prepared = match transfer::prepare_destination(
                &req.destination,
                &probe.info.file_name,
                &cfg.temp_suffix,
                probe.size.filter(|_| ranged),
                fixed.as_deref(),
            ) {
                Ok(p) => p,
                Err(e) => return (Err(e), None),
            };
            let table = Arc::new(SegmentTable::new(probe.size, cfg.min_split_size, ranged));
            (
                table,
                prepared.file,
                Paths {
                    part: prepared.part_path,
                    final_path: prepared.final_path,
                },
            )
        }
    };
    {
        let mut m = job.meta();
        m.url = url.clone();
        m.final_url = Some(url.clone());
        m.total = probe.size;
        m.last_modified = probe.info.last_modified.clone();
        m.resumable = ranged;
        m.part_path = Some(paths.part.clone());
        crate::parts::claim(&paths.part, job.id);
        m.final_path = Some(paths.final_path.clone());
    }
    let writer = match Writer::spawn(
        file,
        table.clone(),
        engine.budget.clone(),
        engine.budget_total(),
        cfg.write_buffer,
    ) {
        Ok(w) => w,
        Err(e) => {
            return (
                Err(EngineError::Io {
                    message: format!("cannot start writer thread: {e}"),
                }),
                None,
            );
        }
    };
    job.set_source(ProgressSource::Segmented {
        table: table.clone(),
        writer: writer.clone(),
    });
    job.set_state(DownloadState::Downloading);

    let mut limiters = vec![job.limiter.clone()];
    limiters.extend(extra_limiters);
    limiters.push(engine.global.clone());
    let requested = if ranged {
        engine.connections(req.connections)
    } else {
        1
    };
    let host = format!("{}:{}", ctx.target.host, ctx.target.port);
    let seg = Arc::new(SegCtx {
        job: job.clone(),
        table: table.clone(),
        writer: writer.clone(),
        limiters,
        stop: job.stop.child_token(),
        host,
        host_limits: engine.host_limits.clone(),
        connected: AtomicUsize::new(0),
        connected_notify: Default::default(),
        active_workers: AtomicUsize::new(0),
        target: AtomicUsize::new(requested),
        source_generation: Arc::new(AtomicU64::new(0)),
        min_request: cfg.min_request_size,
        max_request: cfg.max_request_size,
        read_timeout: cfg.read_timeout,
        max_retries,
        race: ranged,
        few_requests: Default::default(),
    });
    let factory = Arc::new(FtpFactory {
        ctx,
        first: Mutex::new(probe.conn),
    });
    let before = table.downloaded();
    let outcome = supervisor::supervise(
        seg,
        factory,
        None,
        &mut cmd_rx,
        None,
        Params {
            requested,
            initial: usize::from(cfg.initial_connections),
            cap: usize::from(cfg.max_connections_cap),
        },
    )
    .await;
    let transferred = table.downloaded().saturating_sub(before);
    end_job(
        &job,
        &writer,
        &paths,
        outcome,
        &req,
        transferred,
        run_started,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_parsing() {
        let t = FtpTarget::parse(
            &Url::parse("ftp://ftp.example.com/pub/a%20b.iso").unwrap(),
            None,
        )
        .unwrap();
        assert_eq!(
            (t.host.as_str(), t.port, t.path.as_str()),
            ("ftp.example.com", 21, "/pub/a b.iso")
        );
        assert_eq!(
            (t.user.as_str(), t.pass.as_str()),
            ("anonymous", "anonymous@")
        );
        assert!(!t.secure && !t.any_port);
        let t =
            FtpTarget::parse(&Url::parse("ftps://u%40x:p%3Aw@h:2121/f").unwrap(), None).unwrap();
        assert_eq!(
            (t.user.as_str(), t.pass.as_str(), t.port),
            ("u@x", "p:w", 2121)
        );
        assert!(t.secure);
        let creds = Credentials {
            username: "c".into(),
            password: "d".into(),
            scheme: Default::default(),
        };
        let t = FtpTarget::parse(&Url::parse("ftp://h/f").unwrap(), Some(&creds)).unwrap();
        assert_eq!((t.user.as_str(), t.pass.as_str()), ("c", "d"));
        assert!(FtpTarget::parse(&Url::parse("ftp://h/dir/").unwrap(), None).is_err());
        assert!(FtpTarget::parse(&Url::parse("http://h/f").unwrap(), None).is_err());
        assert!(FtpTarget::parse(&Url::parse("ftp://h/a%0d%0aNOOP").unwrap(), None).is_err());
        assert!(FtpTarget::parse(&Url::parse("ftp://u%0d%0a:p@h/f").unwrap(), None).is_err());
        assert!(FtpTarget::parse(&Url::parse("ftp://u:p%0a@h/f").unwrap(), None).is_err());
        let bad_creds = Credentials {
            username: "u\r\n".into(),
            password: "p".into(),
            scheme: Default::default(),
        };
        assert!(FtpTarget::parse(&Url::parse("ftp://h/f").unwrap(), Some(&bad_creds)).is_err());
    }

    /// A client that trusts only the certificate of the server it comes with.
    fn tls_pair() -> (tokio_rustls::TlsAcceptor, tokio_rustls::TlsConnector) {
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let made = rcgen::generate_simple_self_signed(vec!["localhost".to_string()]).unwrap();
        let cert = made.cert.der().clone();
        let key = rustls::pki_types::PrivateKeyDer::try_from(made.signing_key.serialize_der());
        let server = rustls::ServerConfig::builder_with_provider(provider.clone())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert.clone()], key.unwrap())
            .unwrap();
        let mut roots = rustls::RootCertStore::empty();
        roots.add(cert).unwrap();
        let client = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth();
        (Arc::new(server).into(), Arc::new(client).into())
    }

    /// Reads `/f` from `from` over an encrypted session with `server`.
    async fn read_encrypted(
        port: u16,
        implicit_port: u16,
        any_port: bool,
        tls: tokio_rustls::TlsConnector,
        from: u64,
    ) -> Result<Vec<u8>, FetchError> {
        let url = Url::parse(&format!("ftps://u:p@localhost:{port}/f")).unwrap();
        let mut target = FtpTarget::parse(&url, None).unwrap();
        target.any_port = any_port;
        let ctx = Arc::new(FtpCtx {
            target,
            tls: Some(tls),
            connect_timeout: Duration::from_secs(5),
            reply_timeout: Duration::from_secs(5),
            local_address: None,
            proxy: None,
            implicit_port,
            on_implicit_port: AtomicBool::new(false),
        });
        let probe = probe_ftp(&ctx, &url).await?;
        assert_eq!((probe.size, probe.resumable), (Some(300_000), true));
        let factory = FtpFactory {
            ctx,
            first: Mutex::new(probe.conn),
        };
        let mut stream = factory.create(0).open(from, None).await?;
        let mut got = Vec::new();
        while let Some(chunk) = stream.next_chunk().await? {
            got.extend_from_slice(&chunk);
        }
        Ok(got)
    }

    #[tokio::test]
    async fn ftps_both_kinds() {
        use tm_testserver::{FtpOptions, FtpServer, expected_bytes};
        const FILE: &[(&str, u64, u64)] = &[("f", 9, 300_000)];
        let (acceptor, connector) = tls_pair();
        let options = FtpOptions {
            tls: Some(acceptor),
            ..Default::default()
        };
        // Explicit: AUTH TLS on the ordinary port. The password is sent only after it.
        let server = FtpServer::start_with(FILE, options.clone()).await.unwrap();
        let port = server.addr().port();
        let got = read_encrypted(port, 1, false, connector.clone(), 1000).await;
        assert!(got.unwrap() == expected_bytes(9, 1000..300_000));
        assert_eq!(server.commands()[0], "AUTH TLS");

        // Implicit, on its own port and found when nothing answers on the ordinary one.
        let options = FtpOptions {
            implicit: true,
            ..options
        };
        let server = FtpServer::start_with(FILE, options).await.unwrap();
        let port = server.addr().port();
        let got = read_encrypted(port, port, false, connector.clone(), 0).await;
        assert!(got.unwrap() == expected_bytes(9, 0..300_000));
        let closed = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().port()
        };
        let got = read_encrypted(closed, port, true, connector, 5).await;
        assert!(got.unwrap() == expected_bytes(9, 5..300_000));
    }

    #[tokio::test]
    async fn ftps_never_falls_back_to_plain() {
        use tm_testserver::{FtpOptions, FtpServer};
        const FILE: &[(&str, u64, u64)] = &[("f", 9, 300_000)];
        // A server without encryption, and one with a certificate nobody vouches for.
        let plain = FtpServer::start(FILE).await.unwrap();
        let (acceptor, _) = tls_pair();
        let options = FtpOptions {
            tls: Some(acceptor),
            ..Default::default()
        };
        let stranger = FtpServer::start_with(FILE, options).await.unwrap();
        for server in [&plain, &stranger] {
            let (_, connector) = tls_pair();
            let e = read_encrypted(server.addr().port(), 1, false, connector, 0)
                .await
                .unwrap_err();
            assert_eq!(e.kind, FailKind::Fatal, "{:?}", e.error);
            let sent = server.commands();
            assert!(!sent.iter().any(|c| c.starts_with("PASS")), "{sent:?}");
        }
    }

    #[test]
    fn error_mapping() {
        let resp = |code: u32, body: &str| {
            FtpError::UnexpectedResponse(suppaftp::types::Response {
                status: suppaftp::Status::from(code),
                body: body.as_bytes().to_vec(),
            })
        };
        assert_eq!(
            map_ftp(resp(421, "Too many connections")).kind,
            FailKind::Refused
        );
        assert_eq!(
            map_ftp(resp(530, "Sorry, maximum number of clients")).kind,
            FailKind::Refused
        );
        let e = map_ftp(resp(530, "Login incorrect"));
        assert_eq!(
            (e.kind, e.error),
            (FailKind::Fatal, EngineError::AuthRequired)
        );
        assert_eq!(map_ftp(resp(550, "No such file")).kind, FailKind::Fatal);
        assert_eq!(
            map_ftp(resp(425, "Can't open data connection")).kind,
            FailKind::Transient
        );
    }
}
