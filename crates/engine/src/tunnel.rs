//! TCP connections through an HTTP (`CONNECT`) or SOCKS5 proxy, for protocols `reqwest`
//! doesn't speak (FTP). The proxy resolves the host name, so no DNS request leaks.

use std::io::{Error, ErrorKind, Result};
use std::net::IpAddr;
use std::time::Duration;

use base64::Engine as _;
use percent_encoding::percent_decode_str;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_socks::tcp::Socks5Stream;

use crate::error::EngineError;
use crate::ftp::connect_any;
use crate::http::client::proxy_url;
use crate::request::ProxyConfig;

/// Longest answer accepted to `CONNECT`.
const MAX_ANSWER: usize = 16 * 1024;

/// The proxy to go through.
#[derive(Clone)]
pub(crate) struct Tunnel {
    socks: bool,
    host: String,
    port: u16,
    login: Option<(String, String)>,
}

impl Tunnel {
    /// `None` for a direct connection. The system proxy is a setting for web pages, so FTP
    /// connects directly there too, as browsers do.
    pub(crate) fn new(proxy: &ProxyConfig) -> std::result::Result<Option<Tunnel>, EngineError> {
        let (url, username, password, socks) = match proxy {
            ProxyConfig::None | ProxyConfig::System => return Ok(None),
            ProxyConfig::Http {
                url,
                username,
                password,
            } => (url, username, password, false),
            ProxyConfig::Socks5 {
                url,
                username,
                password,
            } => (url, username, password, true),
        };
        let invalid = |m: &str| EngineError::InvalidUrl {
            message: format!("proxy: {m}"),
        };
        let url = url::Url::parse(&proxy_url(url, &None, &None, socks)?)
            .map_err(|e| invalid(&e.to_string()))?;
        if url.scheme() == "https" {
            return Err(invalid(
                "FTP needs an http or SOCKS5 proxy, not an https one",
            ));
        }
        let decode = |s: &str| percent_decode_str(s).decode_utf8_lossy().into_owned();
        let login = match username {
            Some(u) => Some((u.clone(), password.clone().unwrap_or_default())),
            None if !url.username().is_empty() => Some((
                decode(url.username()),
                url.password().map(decode).unwrap_or_default(),
            )),
            None => None,
        };
        let host = url.host_str().ok_or_else(|| invalid("missing host"))?;
        Ok(Some(Tunnel {
            socks,
            host: host.trim_matches(['[', ']']).to_string(),
            port: url
                .port_or_known_default()
                .unwrap_or(if socks { 1080 } else { 80 }),
            login,
        }))
    }

    /// A connection to `host:port` through the proxy.
    pub(crate) async fn connect(
        &self,
        host: &str,
        port: u16,
        local: Option<IpAddr>,
        timeout: Duration,
    ) -> Result<TcpStream> {
        let addrs = tokio::net::lookup_host((self.host.as_str(), self.port)).await?;
        let proxy = connect_any(addrs, local, timeout)
            .await
            .map_err(|e| Error::new(e.kind(), format!("the proxy doesn't answer: {e}")))?;
        let tunnel = async {
            if self.socks {
                self.socks5(proxy, host, port).await
            } else {
                self.http(proxy, host, port).await
            }
        };
        tokio::time::timeout(timeout, tunnel)
            .await
            .map_err(|_| Error::new(ErrorKind::TimedOut, "the proxy took too long"))?
    }

    async fn socks5(&self, proxy: TcpStream, host: &str, port: u16) -> Result<TcpStream> {
        let target = (host, port);
        match &self.login {
            Some((user, password)) => {
                Socks5Stream::connect_with_password_and_socket(proxy, target, user, password).await
            }
            None => Socks5Stream::connect_with_socket(proxy, target).await,
        }
        .map(Socks5Stream::into_inner)
        .map_err(|e| Error::other(format!("SOCKS5 proxy: {e}")))
    }

    async fn http(&self, mut proxy: TcpStream, host: &str, port: u16) -> Result<TcpStream> {
        let target = if host.contains(':') {
            format!("[{host}]:{port}")
        } else {
            format!("{host}:{port}")
        };
        let mut request = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n");
        if let Some((user, password)) = &self.login {
            let login =
                base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}"));
            request += &format!("Proxy-Authorization: Basic {login}\r\n");
        }
        request += "\r\n";
        proxy.write_all(request.as_bytes()).await?;
        // One byte at a time: what follows the answer already belongs to the FTP server.
        let mut answer = Vec::new();
        while !answer.ends_with(b"\r\n\r\n") {
            if answer.len() >= MAX_ANSWER {
                return Err(Error::other("the proxy's answer is too long"));
            }
            answer.push(proxy.read_u8().await?);
        }
        let first = String::from_utf8_lossy(&answer);
        let first = first.lines().next().unwrap_or_default();
        match first.split_whitespace().nth(1) {
            Some(code) if code.len() == 3 && code.starts_with('2') => Ok(proxy),
            _ => Err(Error::new(
                ErrorKind::PermissionDenied,
                format!("the proxy refused to connect to {target}: {first}"),
            )),
        }
    }
}
