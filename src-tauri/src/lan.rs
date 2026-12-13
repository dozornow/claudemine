use crate::model::{LanPeer, LanRoom, LanWorld};
use crate::upnp;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const MULTICAST_ADDR: &str = "224.0.2.60";
const MULTICAST_PORT: u16 = 4445;
const HANDSHAKE: &str = "CLAUDEMINE1";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct RoomCode {
    v: u32,
    ip: String,
    port: u16,
    tok: String,
    name: String,
    ver: String,
    network: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relay: Option<RelayInfo>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct RelayInfo {
    host: String,
    port: u16,
    room: String,
}

#[derive(Default)]
pub struct LanState {
    pub worlds: HashMap<String, LanWorld>,
    pub room: Option<LanRoom>,
    scan_stop: Option<Arc<AtomicBool>>,
    host_stop: Option<Arc<AtomicBool>>,
    guest_stop: Option<Arc<AtomicBool>>,
    host_external_port: u16,
}

pub static LAN: LazyLock<Mutex<LanState>> = LazyLock::new(|| Mutex::new(LanState::default()));

fn rand_hex(n: usize) -> String {
    let mut rng = rand::thread_rng();
    (0..n).map(|_| format!("{:x}", rng.gen_range(0u8..16))).collect()
}

fn encode_code(code: &RoomCode) -> String {
    format!("CM1-{}", URL_SAFE_NO_PAD.encode(serde_json::to_string(code).unwrap()))
}

fn decode_code(input: &str) -> Result<RoomCode, String> {
    let clean = input.trim().trim_start_matches("CM1-");
    let bytes = URL_SAFE_NO_PAD.decode(clean).map_err(|_| "Неверный код комнаты")?;
    serde_json::from_slice::<RoomCode>(&bytes).map_err(|_| "Неверный код комнаты".to_string())
}

pub fn start_scan(app: AppHandle) {
    {
        let mut state = LAN.lock().unwrap();
        if state.scan_stop.is_some() {
            return;
        }
        state.scan_stop = Some(Arc::new(AtomicBool::new(false)));
    }
    let stop = LAN.lock().unwrap().scan_stop.clone().unwrap();
    std::thread::spawn(move || {
        let socket = match UdpSocket::bind(format!("0.0.0.0:{MULTICAST_PORT}")) {
            Ok(s) => s,
            Err(_) => return,
        };
        let _ = socket.join_multicast_v4(&MULTICAST_ADDR.parse().unwrap(), &"0.0.0.0".parse().unwrap());
        let _ = socket.set_read_timeout(Some(Duration::from_millis(500)));
        let mut buf = [0u8; 4096];
        while !stop.load(Ordering::SeqCst) {
            match socket.recv_from(&mut buf) {
                Ok((n, addr)) => {
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    let motd = extract(&text, "[MOTD]", "[/MOTD]").unwrap_or_else(|| "Неизвестный мир".into());
                    let port_str = extract(&text, "[AD]", "[/AD]").unwrap_or_default();
                    if let Ok(port) = port_str.trim().parse::<u16>() {
                        let key = format!("{}:{}", addr.ip(), port);
                        let world = LanWorld { motd: motd.trim().to_string(), host_ip: addr.ip().to_string(), port, players: None };
                        let list = {
                            let mut state = LAN.lock().unwrap();
                            state.worlds.insert(key, world);
                            state.worlds.values().cloned().collect::<Vec<_>>()
                        };
                        let _ = app.emit("lanWorlds", list);
                    }
                }
                Err(_) => continue,
            }
        }
    });
}

fn extract(text: &str, start: &str, end: &str) -> Option<String> {
    let s = text.find(start)? + start.len();
    let e = text[s..].find(end)? + s;
    Some(text[s..e].to_string())
}

pub fn stop_scan() {
    let mut state = LAN.lock().unwrap();
    if let Some(stop) = state.scan_stop.take() {
        stop.store(true, Ordering::SeqCst);
    }
}

pub fn list_worlds() -> Vec<LanWorld> {
    LAN.lock().unwrap().worlds.values().cloned().collect()
}

pub fn get_room() -> Option<LanRoom> {
    LAN.lock().unwrap().room.clone()
}

fn emit_room(app: &AppHandle, room: Option<LanRoom>) {
    let _ = app.emit("lanRoom", room);
}

pub async fn host(app: AppHandle, world: LanWorld, mc_version: String, host_name: String) -> Result<LanRoom, String> {
    leave(&app).await;

    let token = rand_hex(8);
    let listener = TcpListener::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let target_port = world.port;

    let mut network = "lan".to_string();
    let mut code_ip = upnp::local_ipv4().unwrap_or_else(|| "127.0.0.1".into());
    let mut relay: Option<RelayInfo> = None;

    let settings = crate::commands::settings_snapshot();
    if let Some(lan_ip) = upnp::local_ipv4() {
        let map = upnp::add_port_mapping(port, port, &lan_ip, &format!("CLAUDEMINE {}", &world.motd)).await;
        if map.ok {
            if let Some(ext) = map.external_ip {
                network = "direct".into();
                code_ip = ext;
            }
        } else if let (Some(rh), Some(rp)) = (settings.lan_relay_host.clone(), settings.lan_relay_port) {
            network = "relay".into();
            code_ip = rh.clone();
            relay = Some(RelayInfo { host: rh, port: rp, room: token.clone() });
        }
    }

    let code = encode_code(&RoomCode {
        v: 1,
        ip: code_ip,
        port,
        tok: token.clone(),
        name: world.motd.clone(),
        ver: mc_version.clone(),
        network: network.clone(),
        relay,
    });

    let room = LanRoom {
        id: token.clone(),
        code,
        world_name: world.motd.clone(),
        host_name,
        mc_version,
        local_port: port,
        state: network.clone(),
        players: 1,
        network: network.clone(),
        peers: Vec::new(),
        created_at: crate::paths::now_ms(),
    };

    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut state = LAN.lock().unwrap();
        state.host_stop = Some(stop.clone());
        state.host_external_port = port;
        state.room = Some(room.clone());
    }

    let app2 = app.clone();
    std::thread::spawn(move || {
        let _ = listener.set_nonblocking(true);
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let app3 = app2.clone();
                    let expected = token.clone();
                    std::thread::spawn(move || accept_host_client(stream, expected, target_port, app3));
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(150));
                }
                Err(_) => break,
            }
        }
    });

    emit_room(&app, Some(room.clone()));
    Ok(room)
}

fn accept_host_client(mut stream: TcpStream, expected: String, target_port: u16, app: AppHandle) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let mut handshake = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        match stream.read(&mut byte) {
            Ok(0) => return,
            Ok(_) => {
                handshake.push(byte[0]);
                if byte[0] == b'\n' || handshake.len() > 256 {
                    break;
                }
            }
            Err(_) => return,
        }
    }
    let line = String::from_utf8_lossy(&handshake).trim().to_string();
    if line != format!("{HANDSHAKE} {expected}") {
        let _ = stream.shutdown(std::net::Shutdown::Both);
        return;
    }
    let _ = stream.set_read_timeout(None);
    let Ok(upstream) = TcpStream::connect(("127.0.0.1", target_port)) else {
        return;
    };
    // announce guest arrival
    {
        let mut state = LAN.lock().unwrap();
        if let Some(room) = state.room.as_mut() {
            room.players = 2;
            room.peers = vec![LanPeer { id: rand_hex(8), name: "Гость".into(), role: "guest".into(), connected: true, rtt_ms: None }];
        }
    }
    emit_room(&app, LAN.lock().unwrap().room.clone());
    pipe(stream, upstream);
}

pub async fn join(app: AppHandle, code: String, mc_version: String) -> Result<LanRoom, String> {
    leave(&app).await;
    let payload = decode_code(&code)?;

    let listener = TcpListener::bind("127.0.0.1:25565")
        .or_else(|_| TcpListener::bind("127.0.0.1:0"))
        .map_err(|e| e.to_string())?;
    let local_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let room = LanRoom {
        id: rand_hex(8),
        code: code.clone(),
        world_name: payload.name.clone(),
        host_name: payload.name.clone(),
        mc_version: if mc_version.is_empty() { payload.ver.clone() } else { mc_version },
        local_port,
        state: "connecting".into(),
        players: 2,
        network: payload.network.clone(),
        peers: vec![
            LanPeer { id: "host".into(), name: payload.name.clone(), role: "host".into(), connected: false, rtt_ms: None },
            LanPeer { id: "me".into(), name: "Я".into(), role: "guest".into(), connected: true, rtt_ms: None },
        ],
        created_at: crate::paths::now_ms(),
    };

    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut state = LAN.lock().unwrap();
        state.guest_stop = Some(stop.clone());
        state.room = Some(room.clone());
    }

    let app2 = app.clone();
    let payload2 = payload.clone();
    std::thread::spawn(move || {
        let _ = listener.set_nonblocking(true);
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let app3 = app2.clone();
                    let payload3 = payload2.clone();
                    std::thread::spawn(move || accept_guest_client(stream, payload3, app3));
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(150));
                }
                Err(_) => break,
            }
        }
    });

    emit_room(&app, Some(room.clone()));
    Ok(room)
}

fn accept_guest_client(mut client: TcpStream, payload: RoomCode, app: AppHandle) {
    let connect_direct = || -> Option<TcpStream> {
        let addr = format!("{}:{}", payload.ip, payload.port);
        let parsed = addr.parse().ok()?;
        TcpStream::connect_timeout(&parsed, Duration::from_secs(8)).ok()
    };
    let mut upstream = connect_direct();
    if upstream.is_none() {
        if let Some(relay) = &payload.relay {
            if let Ok(mut s) = TcpStream::connect((relay.host.clone(), relay.port)) {
                let _ = s.write_all(format!("JOIN {}\n", relay.room).as_bytes());
                upstream = Some(s);
            }
        }
    }
    let Some(mut upstream) = upstream else {
        let _ = client.shutdown(std::net::Shutdown::Both);
        return;
    };
    let _ = upstream.write_all(format!("{HANDSHAKE} {}\n", payload.tok).as_bytes());
    {
        let mut state = LAN.lock().unwrap();
        if let Some(room) = state.room.as_mut() {
            room.state = "connected".into();
            if let Some(p) = room.peers.iter_mut().find(|p| p.role == "host") {
                p.connected = true;
            }
        }
    }
    emit_room(&app, LAN.lock().unwrap().room.clone());
    pipe(client, upstream);
}

fn pipe(a: TcpStream, b: TcpStream) {
    let a2 = match a.try_clone() {
        Ok(x) => x,
        Err(_) => return,
    };
    let b2 = match b.try_clone() {
        Ok(x) => x,
        Err(_) => return,
    };
    let t1 = std::thread::spawn(move || copy_stream(a, b));
    let t2 = std::thread::spawn(move || copy_stream(a2, b2));
    let _ = t1.join();
    let _ = t2.join();
}

fn copy_stream(mut from: TcpStream, mut to: TcpStream) {
    let mut buf = [0u8; 16384];
    loop {
        match from.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if to.write_all(&buf[..n]).is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let _ = to.shutdown(std::net::Shutdown::Both);
}

pub async fn leave(app: &AppHandle) {
    let (host_stop, guest_stop, ext_port) = {
        let mut state = LAN.lock().unwrap();
        let h = state.host_stop.take();
        let g = state.guest_stop.take();
        let e = state.host_external_port;
        state.host_external_port = 0;
        state.room = None;
        (h, g, e)
    };
    if let Some(s) = host_stop {
        s.store(true, Ordering::SeqCst);
    }
    if let Some(s) = guest_stop {
        s.store(true, Ordering::SeqCst);
    }
    if ext_port != 0 {
        upnp::remove_port_mapping(ext_port).await;
    }
    emit_room(app, None);
}

/// Standalone relay server (used by `npm run relay` equivalent and by users).
pub fn start_relay_server(port: u16) {
    std::thread::spawn(move || {
        let rooms: Arc<Mutex<HashMap<String, TcpStream>>> = Arc::new(Mutex::new(HashMap::new()));
        let Ok(listener) = TcpListener::bind(("0.0.0.0", port)) else { return };
        for stream in listener.incoming() {
            let Ok(mut socket) = stream else { continue };
            let rooms = rooms.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 512];
                let n = match socket.read(&mut buf) {
                    Ok(n) if n > 0 => n,
                    _ => return,
                };
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let mut lines = text.splitn(2, '\n');
                let first = lines.next().unwrap_or("").trim();
                let rest = lines.next().unwrap_or("").to_string();
                let parts: Vec<&str> = first.split_whitespace().collect();
                if parts.len() < 2 {
                    return;
                }
                let (cmd, room) = (parts[0], parts[1].to_string());
                if cmd == "HOST" {
                    if let Some(old) = rooms.lock().unwrap().insert(room, socket.try_clone().unwrap()) {
                        drop(old);
                    }
                } else if cmd == "JOIN" {
                    let host = rooms.lock().unwrap().remove(&room);
                    if let Some(mut host) = host {
                        if !rest.is_empty() {
                            let _ = host.write_all(rest.as_bytes());
                        }
                        let a = socket.try_clone();
                        let b = host.try_clone();
                        if let (Ok(a), Ok(b)) = (a, b) {
                            pipe(host, socket);
                            let _ = (a, b);
                        }
                    }
                }
            });
        }
    });
}
