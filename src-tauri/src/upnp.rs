use regex::Regex;
use std::net::UdpSocket;
use std::time::Duration;

#[derive(Clone)]
pub struct Gateway {
    pub control_url: String,
    pub service_type: String,
}

pub fn local_ipv4() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    socket.local_addr().ok().map(|a| a.ip().to_string())
}

fn ssdp_discover(timeout: Duration) -> Vec<String> {
    let mut locations = Vec::new();
    let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else { return locations };
    let _ = socket.set_read_timeout(Some(Duration::from_millis(400)));
    let msg = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n";
    let _ = socket.send_to(msg.as_bytes(), "239.255.255.250:1900");
    let start = std::time::Instant::now();
    let loc_re = Regex::new(r"(?i)LOCATION:\s*(\S+)").unwrap();
    let mut buf = [0u8; 4096];
    while start.elapsed() < timeout {
        match socket.recv_from(&mut buf) {
            Ok((n, _)) => {
                let text = String::from_utf8_lossy(&buf[..n]);
                if let Some(c) = loc_re.captures(&text) {
                    locations.push(c[1].trim().to_string());
                }
            }
            Err(_) => break,
        }
    }
    locations
}

async fn discover_gateway() -> Option<Gateway> {
    let locations = tokio::task::spawn_blocking(|| ssdp_discover(Duration::from_secs(3))).await.ok()?;
    let desc_re = Regex::new(r"(?is)<service>(.*?)</service>").unwrap();
    let type_re = Regex::new(r"(?is)<serviceType>([^<]+)</serviceType>").unwrap();
    let ctrl_re = Regex::new(r"(?is)<controlURL>([^<]+)</controlURL>").unwrap();
    for loc in locations {
        let Ok(resp) = crate::versions::http().get(&loc).send().await else { continue };
        let Ok(xml) = resp.text().await else { continue };
        let base = url::origin(&loc);
        for cap in desc_re.captures_iter(&xml) {
            let svc = &cap[1];
            let Some(t) = type_re.captures(svc) else { continue };
            let Some(c) = ctrl_re.captures(svc) else { continue };
            let stype = t[1].to_string();
            if stype.contains("WANIPConnection") || stype.contains("WANPPPConnection") {
                let ctrl = url::resolve(&base, c[1].trim());
                return Some(Gateway { control_url: ctrl, service_type: stype });
            }
        }
        let _ = resp;
    }
    None
}

mod url {
    pub fn origin(u: &str) -> String {
        if let Some(scheme_end) = u.find("://") {
            let rest = &u[scheme_end + 3..];
            let host_end = rest.find('/').unwrap_or(rest.len());
            format!("{}{}", &u[..scheme_end + 3], &rest[..host_end])
        } else {
            String::new()
        }
    }
    pub fn resolve(base: &str, path: &str) -> String {
        if path.starts_with("http") {
            path.to_string()
        } else if path.starts_with('/') {
            format!("{base}{path}")
        } else {
            format!("{base}/{path}")
        }
    }
}

fn soap_envelope(service_type: &str, action: &str, inner: &str) -> String {
    format!(
        "<?xml version=\"1.0\"?>\n<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">\n<s:Body>\n<u:{action} xmlns:u=\"{service_type}\">\n{inner}\n</u:{action}>\n</s:Body>\n</s:Envelope>"
    )
}

async fn soap(gw: &Gateway, action: &str, body: String) -> Result<String, String> {
    let res = crate::versions::http()
        .post(&gw.control_url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header("SOAPAction", format!("\"{}#{}\"", gw.service_type, action))
        .header("Connection", "close")
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let text = res.text().await.map_err(|e| e.to_string())?;
    Ok(text)
}

pub struct MapResult {
    pub ok: bool,
    pub external_ip: Option<String>,
    pub error: Option<String>,
}

pub async fn add_port_mapping(external_port: u16, internal_port: u16, internal_ip: &str, description: &str) -> MapResult {
    let Some(gw) = discover_gateway().await else {
        return MapResult { ok: false, external_ip: None, error: Some("UPnP-шлюз не найден".into()) };
    };
    let inner = format!(
        "<NewRemoteHost></NewRemoteHost><NewExternalPort>{external_port}</NewExternalPort><NewProtocol>TCP</NewProtocol><NewInternalPort>{internal_port}</NewInternalPort><NewInternalClient>{internal_ip}</NewInternalClient><NewEnabled>1</NewEnabled><NewPortMappingDescription>{description}</NewPortMappingDescription><NewLeaseDuration>0</NewLeaseDuration>"
    );
    match soap(&gw, "AddPortMapping", soap_envelope(&gw.service_type, "AddPortMapping", &inner)).await {
        Ok(_) => {
            let mut external_ip = None;
            if let Ok(resp) = soap(&gw, "GetExternalIPAddress", soap_envelope(&gw.service_type, "GetExternalIPAddress", "")).await {
                let re = Regex::new(r"<NewExternalIPAddress>([^<]+)</NewExternalIPAddress>").unwrap();
                external_ip = re.captures(&resp).map(|c| c[1].to_string());
            }
            MapResult { ok: true, external_ip, error: None }
        }
        Err(e) => MapResult { ok: false, external_ip: None, error: Some(e) },
    }
}

pub async fn remove_port_mapping(external_port: u16) {
    if let Some(gw) = discover_gateway().await {
        let inner = format!("<NewRemoteHost></NewRemoteHost><NewExternalPort>{external_port}</NewExternalPort><NewProtocol>TCP</NewProtocol>");
        let _ = soap(&gw, "DeletePortMapping", soap_envelope(&gw.service_type, "DeletePortMapping", &inner)).await;
    }
}
