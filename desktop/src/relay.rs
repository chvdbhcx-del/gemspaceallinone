//! Proxies with a login and password. WebView2 (Chromium) cannot answer a proxy's password prompt by itself, so
//! an account whose proxy has a login gets a small SOCKS5 server of its own on 127.0.0.1 without a password (only
//! this computer reaches it). The account's browser goes there, and each of its connections is opened through the
//! real proxy (SOCKS5 or HTTP CONNECT) with the login and password. Nothing here logs or shows the password.

use std::{
    collections::HashMap,
    future::Future,
    net::IpAddr,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};
use url::Url;

/// How long a proxy may take to connect or to answer one step.
const STEP: Duration = Duration::from_secs(20);

pub type Task = Pin<Box<dyn Future<Output = ()> + Send + 'static>>;

/// True when the proxy needs a login (WebView2 cannot use it directly).
pub fn needs_relay(url: &Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

/// The proxy address without the login and password, for showing.
pub fn masked(url: &Url) -> String {
    format!("{}://{}:{}", url.scheme(), url.host_str().unwrap_or_default(), url.port_or_known_default().unwrap_or_default())
}

struct Relay {
    port: u16,
    upstream: Arc<Mutex<Url>>,
    /// set by stop(): the server closes its port (within a second) and takes no more connections
    stop: Arc<AtomicBool>,
}

fn relays() -> &'static Mutex<HashMap<String, Relay>> {
    static R: OnceLock<Mutex<HashMap<String, Relay>>> = OnceLock::new();
    R.get_or_init(Default::default)
}

/// The local address the account's browser should use for `upstream`. One local server per account until it is
/// stopped (stop: the account was removed or its proxy changed), so the port stays the same while its browser
/// lives; `spawn` runs the server on the app's async runtime.
pub fn local_for(account: &str, upstream: &Url, spawn: impl FnOnce(Task)) -> std::io::Result<Url> {
    let mut map = relays().lock().unwrap();
    if let Some(r) = map.get(account) {
        *r.upstream.lock().unwrap() = upstream.clone();
        return Ok(local_url(r.port));
    }
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Mutex::new(upstream.clone()));
    let stop = Arc::new(AtomicBool::new(false));
    spawn(Box::pin(run(account.to_string(), listener, shared.clone(), stop.clone())));
    map.insert(account.to_string(), Relay { port, upstream: shared, stop });
    Ok(local_url(port))
}

/// Stops the account's local server (the account was removed or its proxy changed): nothing reaches the old
/// proxy through it any more. A later local_for starts a new one.
pub fn stop(account: &str) {
    if let Some(r) = relays().lock().unwrap().remove(account) {
        r.stop.store(true, Ordering::Release);
    }
}

fn local_url(port: u16) -> Url {
    Url::parse(&format!("socks5://127.0.0.1:{port}")).unwrap()
}

async fn run(account: String, listener: std::net::TcpListener, upstream: Arc<Mutex<Url>>, stop: Arc<AtomicBool>) {
    let Ok(listener) = TcpListener::from_std(listener) else {
        eprintln!("gemspace: local proxy could not start");
        return;
    };
    // the wait for a connection ends every second to see whether the server was stopped
    while !stop.load(Ordering::Acquire) {
        match timeout(Duration::from_secs(1), listener.accept()).await {
            Err(_) => {}
            Ok(Ok(_)) if stop.load(Ordering::Acquire) => return,
            Ok(Ok((client, _))) => {
                let up = upstream.lock().unwrap().clone();
                let account = account.clone();
                tokio::spawn(async move {
                    let _ = serve(client, &up, &account).await;
                });
            }
            Ok(Err(_)) => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
}

/// Why a connection through the proxy failed, in words for the account form.
#[derive(Debug, PartialEq)]
pub enum Fail {
    Unreachable,
    Timeout,
    Auth,
    Method,
    Refused(String),
    Garbled,
    /// the page's host opens, Gem Space's server (SERVER) does not
    NoServer,
}

impl Fail {
    pub fn text(&self) -> String {
        match self {
            Fail::Unreachable => "Прокси не отвечает: проверьте адрес и порт".into(),
            Fail::Timeout => "Прокси не ответил за 20 секунд".into(),
            Fail::Auth => "Прокси не принял логин или пароль".into(),
            Fail::Method => "Прокси не принимает вход по логину и паролю: возможно, это не SOCKS5, а HTTP-прокси, или наоборот".into(),
            Fail::Refused(why) => format!("Прокси не открыл соединение с Gem Space ({why})"),
            Fail::NoServer => format!(
                "Прокси открывает страницу Gem Space, но не пускает к его серверу {SERVER}: вход будет, а после входа страница останется пустой. Нужен другой прокси"
            ),
            Fail::Garbled => "Прокси ответил непонятно: возможно, указан не тот тип (socks5:// или http://)".into(),
        }
    }
}

impl From<std::io::Error> for Fail {
    fn from(_: std::io::Error) -> Fail {
        Fail::Garbled
    }
}

async fn step<T>(f: impl Future<Output = Result<T, Fail>>) -> Result<T, Fail> {
    timeout(STEP, f).await.map_err(|_| Fail::Timeout)?
}

/// Checks a proxy (with or without a login) by opening a connection through it to Gem Space. Returns the time it
/// took in milliseconds.
/// Both Gem Space hosts are tried: the page (web.gemspace.com) and its server (gemim.gemspace.com, where the
/// signed-in page gets its chats). A proxy that lets the page through but not the server shows the sign-in
/// page, and once signed in a black page.
pub async fn check(upstream: &Url) -> Result<u128, Fail> {
    let started = Instant::now();
    let stream = open(upstream, "web.gemspace.com", 443).await?;
    drop(stream);
    let ms = started.elapsed().as_millis();
    match open(upstream, SERVER, 443).await {
        Ok(stream) => drop(stream),
        Err(Fail::Auth) => return Err(Fail::Auth),
        Err(_) => return Err(Fail::NoServer),
    }
    Ok(ms)
}

/// Gem Space's server, which the signed-in page needs.
pub const SERVER: &str = "gemim.gemspace.com";

/// account, host, what went wrong (for the user)
type Reporter = Box<dyn Fn(&str, &str, &str) + Send + Sync>;

/// Where the local proxy servers tell what they could not open (lib.rs: the sign-in report).
pub fn set_reporter(f: impl Fn(&str, &str, &str) + Send + Sync + 'static) {
    let _ = reporter().set(Box::new(f));
}

fn reporter() -> &'static OnceLock<Reporter> {
    static R: OnceLock<Reporter> = OnceLock::new();
    &R
}

/// Tells the sign-in report that the account's proxy did not open `host`, at most once a minute per host.
fn report_fail(account: &str, host: &str, port: u16, fail: &Fail) {
    static LAST: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let key = format!("{account} {host}");
    {
        let mut last = LAST.get_or_init(Default::default).lock().unwrap();
        if last.get(&key).is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
            return;
        }
        last.insert(key, Instant::now());
    }
    if let Some(f) = reporter().get() {
        let _ = port;
        f(account, host, &fail.text());
    }
}

/// One client of the local SOCKS5 server: the browser asks for host:port, the real proxy connects it.
async fn serve(mut client: TcpStream, upstream: &Url, account: &str) -> Result<(), Fail> {
    let _ = client.set_nodelay(true);
    let (host, port) = step(socks_accept(&mut client)).await?;
    match open(upstream, &host, port).await {
        Ok(mut remote) => {
            client.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            let _ = tokio::io::copy_bidirectional(&mut client, &mut remote).await;
            Ok(())
        }
        Err(e) => {
            report_fail(account, &host, port, &e);
            // general failure, or "host unreachable" when the proxy did not open it
            let code = if matches!(e, Fail::Refused(_)) { 4 } else { 1 };
            let _ = client.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await;
            Err(e)
        }
    }
}

/// The server side of a SOCKS5 greeting and CONNECT request (no password). Returns the address asked for.
async fn socks_accept<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S) -> Result<(String, u16), Fail> {
    let mut head = [0u8; 2];
    s.read_exact(&mut head).await?;
    if head[0] != 5 {
        return Err(Fail::Garbled);
    }
    let mut methods = vec![0u8; head[1] as usize];
    s.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        s.write_all(&[5, 0xff]).await?;
        return Err(Fail::Method);
    }
    s.write_all(&[5, 0]).await?;
    let mut req = [0u8; 4];
    s.read_exact(&mut req).await?;
    if req[0] != 5 || req[1] != 1 {
        // only CONNECT: no BIND, no UDP
        s.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
        return Err(Fail::Garbled);
    }
    let host = read_addr(s, req[3]).await?;
    let port = s.read_u16().await?;
    Ok((host, port))
}

async fn read_addr<S: AsyncRead + Unpin>(s: &mut S, atyp: u8) -> Result<String, Fail> {
    Ok(match atyp {
        1 => {
            let mut b = [0u8; 4];
            s.read_exact(&mut b).await?;
            IpAddr::from(b).to_string()
        }
        4 => {
            let mut b = [0u8; 16];
            s.read_exact(&mut b).await?;
            IpAddr::from(b).to_string()
        }
        3 => {
            let n = s.read_u8().await? as usize;
            let mut b = vec![0u8; n];
            s.read_exact(&mut b).await?;
            String::from_utf8(b).map_err(|_| Fail::Garbled)?
        }
        _ => return Err(Fail::Garbled),
    })
}

/// Opens host:port through the proxy, logging in when it has a login.
pub async fn open(upstream: &Url, host: &str, port: u16) -> Result<TcpStream, Fail> {
    let proxy_host = upstream.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_string();
    // the URL leaves out a port that is the scheme's default (an HTTP proxy on port 80)
    let proxy_port = upstream.port_or_known_default().unwrap_or(1080);
    let mut s = match timeout(STEP, TcpStream::connect((proxy_host.as_str(), proxy_port))).await {
        Err(_) => return Err(Fail::Timeout),
        Ok(Err(_)) => return Err(Fail::Unreachable),
        Ok(Ok(s)) => s,
    };
    let _ = s.set_nodelay(true);
    let user = decode(upstream.username());
    let pass = decode(upstream.password().unwrap_or(""));
    if upstream.scheme() == "socks5" {
        step(socks_connect(&mut s, &user, &pass, host, port)).await?;
    } else {
        step(http_connect(&mut s, &user, &pass, host, port)).await?;
    }
    Ok(s)
}

/// The client side of SOCKS5 with a login and password (RFC 1928, 1929).
async fn socks_connect<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S, user: &str, pass: &str, host: &str, port: u16) -> Result<(), Fail> {
    let login = !user.is_empty() || !pass.is_empty();
    if login {
        s.write_all(&[5, 2, 0, 2]).await?;
    } else {
        s.write_all(&[5, 1, 0]).await?;
    }
    let mut pick = [0u8; 2];
    s.read_exact(&mut pick).await?;
    if pick[0] != 5 {
        return Err(Fail::Garbled);
    }
    match pick[1] {
        0 => {}
        2 if login => {
            if user.len() > 255 || pass.len() > 255 {
                return Err(Fail::Auth);
            }
            let mut msg = vec![1, user.len() as u8];
            msg.extend_from_slice(user.as_bytes());
            msg.push(pass.len() as u8);
            msg.extend_from_slice(pass.as_bytes());
            s.write_all(&msg).await?;
            let mut ok = [0u8; 2];
            s.read_exact(&mut ok).await?;
            if ok[1] != 0 {
                return Err(Fail::Auth);
            }
        }
        0xff if login => return Err(Fail::Auth),
        _ => return Err(Fail::Method),
    }
    let mut req = vec![5, 1, 0];
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            req.push(1);
            req.extend_from_slice(&ip.octets());
        }
        Ok(IpAddr::V6(ip)) => {
            req.push(4);
            req.extend_from_slice(&ip.octets());
        }
        Err(_) => {
            if host.len() > 255 {
                return Err(Fail::Garbled);
            }
            req.push(3);
            req.push(host.len() as u8);
            req.extend_from_slice(host.as_bytes());
        }
    }
    req.extend_from_slice(&port.to_be_bytes());
    s.write_all(&req).await?;
    let mut rep = [0u8; 4];
    s.read_exact(&mut rep).await?;
    if rep[0] != 5 {
        return Err(Fail::Garbled);
    }
    if rep[1] != 0 {
        let why = match rep[1] {
            2 => "запрещено правилами прокси",
            3 => "сеть недоступна",
            4 => "сервер недоступен",
            5 => "соединение отклонено",
            6 => "истекло время",
            _ => "ошибка прокси",
        };
        return Err(Fail::Refused(why.into()));
    }
    read_addr(s, rep[3]).await?;
    s.read_u16().await?;
    Ok(())
}

/// The client side of an HTTP CONNECT with Basic authorization.
async fn http_connect<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S, user: &str, pass: &str, host: &str, port: u16) -> Result<(), Fail> {
    // the address goes into the request line: nothing that could end it or add a header
    if host.is_empty() || host.chars().any(|c| c.is_ascii_control() || c == ' ') {
        return Err(Fail::Garbled);
    }
    let target = if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") };
    let mut req = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n");
    if !user.is_empty() || !pass.is_empty() {
        req.push_str(&format!("Proxy-Authorization: Basic {}\r\n", base64(format!("{user}:{pass}").as_bytes())));
    }
    req.push_str("\r\n");
    s.write_all(req.as_bytes()).await?;
    // the answer's head byte by byte, so nothing of the tunnel after it is read here
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() > 16 * 1024 {
            return Err(Fail::Garbled);
        }
        head.push(s.read_u8().await?);
    }
    let line = String::from_utf8_lossy(&head);
    let mut parts = line.split_whitespace();
    let (Some(version), Some(code)) = (parts.next(), parts.next()) else { return Err(Fail::Garbled) };
    if !version.starts_with("HTTP/") {
        return Err(Fail::Garbled);
    }
    match code {
        c if c.starts_with('2') => Ok(()),
        "407" => Err(Fail::Auth),
        c => Err(Fail::Refused(format!("ответ {c}"))),
    }
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// The URL keeps the login and password %-encoded.
fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            let hex = |c: u8| (c as char).to_digit(16).unwrap() as u8;
            out.push(hex(b[i + 1]) << 4 | hex(b[i + 2]));
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    #[test]
    fn base64_and_decode() {
        assert_eq!(base64(b"user:pass"), "dXNlcjpwYXNz");
        assert_eq!(base64(b"a"), "YQ==");
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(decode("p%40ss%3Aw"), "p@ss:w");
        assert_eq!(decode("50%"), "50%");
        assert_eq!(decode("%zz"), "%zz");
    }

    #[test]
    fn masks_the_password() {
        let u = Url::parse("socks5://login:secret@10.0.0.1:1080").unwrap();
        assert!(needs_relay(&u));
        assert_eq!(masked(&u), "socks5://10.0.0.1:1080");
        assert!(!needs_relay(&Url::parse("http://10.0.0.1:8080").unwrap()));
        assert_eq!(masked(&Url::parse("http://u:p@10.0.0.1:80").unwrap()), "http://10.0.0.1:80");
    }

    #[test]
    fn http_target_cannot_add_headers() {
        rt().block_on(async {
            let mut buf: Vec<u8> = Vec::new();
            let bad = http_connect(&mut tokio::io::join(&b""[..], &mut buf), "u", "p", "a.test:443 HTTP/1.1\r\nX-Evil: 1\r\n", 443).await;
            assert_eq!(bad.unwrap_err(), Fail::Garbled);
            assert!(buf.is_empty());
        });
    }

    /// A fake SOCKS5 proxy with a login, in front of a fake site that answers "pong" to "ping".
    async fn fake_socks(user: &'static str, pass: &'static str) -> u16 {
        let site = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let site_port = site.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut c, _) = site.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut b = [0u8; 4];
                    if c.read_exact(&mut b).await.is_ok() && &b == b"ping" {
                        let _ = c.write_all(b"pong").await;
                    }
                });
            }
        });
        let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = proxy.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut c, _) = proxy.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut h = [0u8; 2];
                    c.read_exact(&mut h).await.unwrap();
                    let mut m = vec![0u8; h[1] as usize];
                    c.read_exact(&mut m).await.unwrap();
                    assert!(m.contains(&2));
                    c.write_all(&[5, 2]).await.unwrap();
                    let _ver = c.read_u8().await.unwrap();
                    let n = c.read_u8().await.unwrap() as usize;
                    let mut u = vec![0u8; n];
                    c.read_exact(&mut u).await.unwrap();
                    let n = c.read_u8().await.unwrap() as usize;
                    let mut p = vec![0u8; n];
                    c.read_exact(&mut p).await.unwrap();
                    if u != user.as_bytes() || p != pass.as_bytes() {
                        c.write_all(&[1, 1]).await.unwrap();
                        return;
                    }
                    c.write_all(&[1, 0]).await.unwrap();
                    let mut r = [0u8; 4];
                    c.read_exact(&mut r).await.unwrap();
                    let host = read_addr(&mut c, r[3]).await.unwrap();
                    let _port = c.read_u16().await.unwrap();
                    // the page of Gem Space opens too, its server (SERVER) does not: see a_proxy_without_the_server
                    if host != "site.test" && host != "web.gemspace.com" {
                        c.write_all(&[5, 4, 0, 1, 0, 0, 0, 0, 0, 0]).await.unwrap();
                        return;
                    }
                    c.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.unwrap();
                    let mut s = TcpStream::connect(("127.0.0.1", site_port)).await.unwrap();
                    let _ = tokio::io::copy_bidirectional(&mut c, &mut s).await;
                });
            }
        });
        port
    }

    /// A fake HTTP proxy that wants Basic user:pass and tunnels to a site answering "pong".
    async fn fake_http() -> u16 {
        let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = proxy.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut c, _) = proxy.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut head = Vec::new();
                    while !head.ends_with(b"\r\n\r\n") {
                        head.push(c.read_u8().await.unwrap());
                    }
                    let head = String::from_utf8(head).unwrap();
                    assert!(head.starts_with("CONNECT site.test:443 HTTP/1.1\r\n"));
                    if !head.contains("Proxy-Authorization: Basic dXNlcjpwQHNz\r\n") {
                        c.write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\n\r\n").await.unwrap();
                        return;
                    }
                    c.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await.unwrap();
                    let mut b = [0u8; 4];
                    c.read_exact(&mut b).await.unwrap();
                    assert_eq!(&b, b"ping");
                    c.write_all(b"pong").await.unwrap();
                });
            }
        });
        port
    }

    async fn ping(mut s: TcpStream) -> Vec<u8> {
        s.write_all(b"ping").await.unwrap();
        let mut b = [0u8; 4];
        s.read_exact(&mut b).await.unwrap();
        b.to_vec()
    }

    #[test]
    fn a_proxy_without_the_server() {
        rt().block_on(async {
            let port = fake_socks("user", "p@ss").await;
            let good = Url::parse(&format!("socks5://user:p%40ss@127.0.0.1:{port}")).unwrap();
            assert_eq!(check(&good).await.unwrap_err(), Fail::NoServer);
            assert!(Fail::NoServer.text().contains(SERVER));
            let bad = Url::parse(&format!("socks5://user:wrong@127.0.0.1:{port}")).unwrap();
            assert_eq!(check(&bad).await.unwrap_err(), Fail::Auth);
        });
    }

    #[test]
    fn socks5_with_login() {
        rt().block_on(async {
            let port = fake_socks("user", "p@ss").await;
            let good = Url::parse(&format!("socks5://user:p%40ss@127.0.0.1:{port}")).unwrap();
            assert_eq!(ping(open(&good, "site.test", 443).await.unwrap()).await, b"pong");
            let bad = Url::parse(&format!("socks5://user:wrong@127.0.0.1:{port}")).unwrap();
            assert_eq!(open(&bad, "site.test", 443).await.unwrap_err(), Fail::Auth);
            assert!(matches!(open(&good, "other.test", 443).await.unwrap_err(), Fail::Refused(_)));
        });
    }

    #[test]
    fn http_with_login() {
        rt().block_on(async {
            let port = fake_http().await;
            let good = Url::parse(&format!("http://user:p%40ss@127.0.0.1:{port}")).unwrap();
            assert_eq!(ping(open(&good, "site.test", 443).await.unwrap()).await, b"pong");
            let bad = Url::parse(&format!("http://user:nope@127.0.0.1:{port}")).unwrap();
            assert_eq!(open(&bad, "site.test", 443).await.unwrap_err(), Fail::Auth);
        });
    }

    #[test]
    fn unreachable_proxy() {
        rt().block_on(async {
            // port 1, where nothing listens: a port just given back by the system may be taken by the fake proxy
            // of another test running at the same time
            let u = Url::parse("socks5://u:p@127.0.0.1:1").unwrap();
            assert_eq!(open(&u, "site.test", 443).await.unwrap_err(), Fail::Unreachable);
        });
    }

    /// The browser's side: a plain SOCKS5 client through the local server reaches the site via the proxy.
    #[test]
    fn local_server_forwards_with_login() {
        rt().block_on(async {
            let port = fake_socks("user", "p@ss").await;
            let up = Url::parse(&format!("socks5://user:p%40ss@127.0.0.1:{port}")).unwrap();
            let local = local_for("test-acc", &up, |t| {
                tokio::spawn(t);
            })
            .unwrap();
            assert_eq!(local.host_str(), Some("127.0.0.1"));
            let no_login = Url::parse(&format!("socks5://127.0.0.1:{}", local.port().unwrap())).unwrap();
            assert_eq!(ping(open(&no_login, "site.test", 443).await.unwrap()).await, b"pong");
            // the same account keeps its port
            let again = local_for("test-acc", &up, |_| panic!("started twice")).unwrap();
            assert_eq!(again, local);
        });
    }

    /// A stopped server ends and gives up its port; the account's next local_for starts a new one.
    #[test]
    fn a_stopped_server_ends() {
        rt().block_on(async {
            let up = Url::parse("socks5://user:pw@127.0.0.1:9").unwrap();
            let mut task = None;
            local_for("stop-acc", &up, |t| task = Some(tokio::spawn(t))).unwrap();
            stop("stop-acc");
            assert!(!relays().lock().unwrap().contains_key("stop-acc"));
            task.unwrap().await.unwrap();
            let mut started = false;
            local_for("stop-acc", &up, |t| {
                started = true;
                tokio::spawn(t);
            })
            .unwrap();
            assert!(started);
            stop("stop-acc");
        });
    }
}
