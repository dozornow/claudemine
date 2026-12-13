use futures_util::StreamExt;
use sha1::{Digest, Sha1};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

#[derive(Clone, Debug)]
pub struct DownloadItem {
    pub url: String,
    pub dest: PathBuf,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub mirrors: Vec<String>,
}

impl DownloadItem {
    pub fn new(url: impl Into<String>, dest: PathBuf) -> Self {
        DownloadItem { url: url.into(), dest, sha1: None, size: None, mirrors: Vec::new() }
    }
    pub fn with_sha1(mut self, sha1: Option<String>) -> Self {
        self.sha1 = sha1;
        self
    }
    pub fn with_size(mut self, size: Option<u64>) -> Self {
        self.size = size;
        self
    }
}

#[derive(Default, Clone, Debug)]
pub struct DownloadStats {
    pub done_files: u64,
    pub total_files: u64,
    pub done_bytes: u64,
    pub total_bytes: u64,
    pub speed: f64,
    pub eta: f64,
}

#[derive(Default)]
pub struct DownloadControl {
    pub paused: Arc<AtomicBool>,
    pub cancelled: Arc<AtomicBool>,
}

impl DownloadControl {
    pub fn new() -> Self {
        Self { paused: Arc::new(AtomicBool::new(false)), cancelled: Arc::new(AtomicBool::new(false)) }
    }
    pub fn pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
    }
    pub fn resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
    }
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

#[derive(Debug)]
pub enum DlError {
    Paused,
    Cancelled,
    Failed(String),
}

pub fn sha1_file(path: &std::path::Path) -> Option<String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).ok()?;
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(format!("{:x}", hasher.finalize()))
}

fn file_size(path: &std::path::Path) -> Option<u64> {
    std::fs::metadata(path).ok().map(|m| m.len())
}

pub fn is_satisfied(item: &DownloadItem) -> bool {
    match file_size(&item.dest) {
        None => false,
        Some(sz) => {
            if let Some(expected) = item.size {
                if sz != expected {
                    return false;
                }
            }
            if let Some(sha) = &item.sha1 {
                return sha1_file(&item.dest).map(|h| h.eq_ignore_ascii_case(sha)).unwrap_or(false);
            }
            true
        }
    }
}

async fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("CLAUDEMINE/0.1 (personal launcher)")
        .pool_max_idle_per_host(24)
        .timeout(Duration::from_secs(90))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

async fn download_one(
    client: &reqwest::Client,
    item: &DownloadItem,
    ctl: &DownloadControl,
    on_bytes: &Arc<dyn Fn(u64) + Send + Sync>,
    on_total: &Arc<dyn Fn(u64) + Send + Sync>,
) -> Result<(), DlError> {
    let part = item.dest.with_extension("part");
    if let Some(p) = part.parent() {
        let _ = tokio::fs::create_dir_all(p).await;
    }

    let mut urls = vec![item.url.clone()];
    urls.extend(item.mirrors.clone());
    let mut last_err = String::from("unknown error");

    for url in &urls {
        for attempt in 0..3u32 {
            if ctl.is_cancelled() {
                return Err(DlError::Cancelled);
            }
            if let Err(e) = try_download(client, url, item, &part, ctl, on_bytes, on_total).await {
                match e {
                    DlError::Paused => return Err(DlError::Paused),
                    DlError::Cancelled => return Err(DlError::Cancelled),
                    DlError::Failed(msg) => {
                        last_err = msg;
                        tokio::time::sleep(Duration::from_millis(250 * (attempt as u64 + 1))).await;
                    }
                }
            } else {
                return Ok(());
            }
        }
    }
    Err(DlError::Failed(format!("Не удалось скачать {}: {}", item.url, last_err)))
}

async fn try_download(
    client: &reqwest::Client,
    url: &str,
    item: &DownloadItem,
    part: &std::path::Path,
    ctl: &DownloadControl,
    on_bytes: &Arc<dyn Fn(u64) + Send + Sync>,
    on_total: &Arc<dyn Fn(u64) + Send + Sync>,
) -> Result<(), DlError> {
    let mut start = file_size(part).unwrap_or(0);
    let mut req = client.get(url);
    if start > 0 {
        req = req.header("Range", format!("bytes={start}-"));
    }
    let resp = req.send().await.map_err(|e| DlError::Failed(e.to_string()))?;
    if !resp.status().is_success() {
        return Err(DlError::Failed(format!("HTTP {}", resp.status())));
    }
    let status = resp.status();
    let content_len = resp.content_length().unwrap_or(0);
    on_total(start + content_len);
    if start > 0 && status.as_u16() != 206 {
        start = 0;
        let _ = tokio::fs::remove_file(part).await;
    }

    let mut file = if start > 0 {
        tokio::fs::OpenOptions::new().append(true).open(part).await
    } else {
        tokio::fs::File::create(part).await
    }
    .map_err(|e| DlError::Failed(e.to_string()))?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if ctl.is_cancelled() {
            return Err(DlError::Cancelled);
        }
        if ctl.is_paused() {
            let _ = file.flush().await;
            return Err(DlError::Paused);
        }
        let bytes = chunk.map_err(|e| DlError::Failed(e.to_string()))?;
        on_bytes(bytes.len() as u64);
        file.write_all(&bytes).await.map_err(|e| DlError::Failed(e.to_string()))?;
    }
    file.flush().await.map_err(|e| DlError::Failed(e.to_string()))?;
    drop(file);

    let _ = tokio::fs::remove_file(&item.dest).await;
    tokio::fs::rename(part, &item.dest).await.map_err(|e| DlError::Failed(e.to_string()))?;

    if let Some(sha) = &item.sha1 {
        if let Some(actual) = sha1_file(&item.dest) {
            if !actual.eq_ignore_ascii_case(sha) {
                let _ = tokio::fs::remove_file(&item.dest).await;
                return Err(DlError::Failed("hash mismatch".into()));
            }
        }
    }
    Ok(())
}

/// Download many files with bounded concurrency. Returns Ok on completion,
/// Err(Paused) if paused (partial files kept), Err(Cancelled) if cancelled.
pub async fn run_downloads(
    items: Vec<DownloadItem>,
    concurrency: usize,
    ctl: &DownloadControl,
    on_progress: Arc<dyn Fn(DownloadStats) + Send + Sync>,
) -> Result<(), DlError> {
    let total_files = items.len() as u64;
    let mut total_bytes: u64 = items.iter().filter_map(|i| i.size).sum();
    let done_bytes = Arc::new(AtomicU64::new(0));
    let done_files = Arc::new(AtomicU64::new(0));
    let extra_total = Arc::new(AtomicU64::new(0));

    let client = http_client().await;

    let ticker_stop = Arc::new(AtomicBool::new(false));
    {
        let done_bytes = done_bytes.clone();
        let done_files = done_files.clone();
        let extra_total = extra_total.clone();
        let stop = ticker_stop.clone();
        let on_progress = on_progress.clone();
        tokio::spawn(async move {
            let mut last = 0u64;
            let mut last_at = Instant::now();
            while !stop.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(700)).await;
                let now = done_bytes.load(Ordering::SeqCst);
                let dt = last_at.elapsed().as_secs_f64().max(0.001);
                let speed = (now.saturating_sub(last)) as f64 / dt;
                last = now;
                last_at = Instant::now();
                let total = total_bytes + extra_total.load(Ordering::SeqCst);
                let remaining = total.saturating_sub(now) as f64;
                let eta = if speed > 1.0 { remaining / speed } else { 0.0 };
                on_progress(DownloadStats {
                    done_files: done_files.load(Ordering::SeqCst),
                    total_files,
                    done_bytes: now,
                    total_bytes: total,
                    speed,
                    eta,
                });
            }
        });
    }

    let on_bytes = {
        let done = done_bytes.clone();
        Arc::new(move |n: u64| {
            done.fetch_add(n, Ordering::SeqCst);
        }) as Arc<dyn Fn(u64) + Send + Sync>
    };
    let on_total = {
        let extra = extra_total.clone();
        Arc::new(move |t: u64| {
            extra.fetch_add(t, Ordering::SeqCst);
        }) as Arc<dyn Fn(u64) + Send + Sync>
    };

    let index = Arc::new(AtomicU64::new(0));
    let items = Arc::new(items);
    let mut handles = Vec::new();
    let workers = concurrency.max(1).min(items.len().max(1));

    for _ in 0..workers {
        let items = items.clone();
        let index = index.clone();
        let ctl_paused = ctl.paused.clone();
        let ctl_cancelled = ctl.cancelled.clone();
        let on_bytes = on_bytes.clone();
        let on_total = on_total.clone();
        let done_files = done_files.clone();
        let client = client.clone();
        handles.push(tokio::spawn(async move {
            loop {
                if ctl_cancelled.load(Ordering::SeqCst) {
                    return Err(DlError::Cancelled);
                }
                if ctl_paused.load(Ordering::SeqCst) {
                    return Err(DlError::Paused);
                }
                let i = index.fetch_add(1, Ordering::SeqCst) as usize;
                if i >= items.len() {
                    return Ok(());
                }
                let item = &items[i];
                if is_satisfied(item) {
                    if let Some(sz) = file_size(&item.dest) {
                        done_bytes_ref(&done_files, 0);
                        let _ = sz;
                    }
                    done_files.fetch_add(1, Ordering::SeqCst);
                    continue;
                }
                let ctl_ref = DownloadControl {
                    paused: ctl_paused.clone(),
                    cancelled: ctl_cancelled.clone(),
                };
                download_one(&client, item, &ctl_ref, &on_bytes, &on_total).await?;
                done_files.fetch_add(1, Ordering::SeqCst);
            }
        }));
    }

    let mut result: Result<(), DlError> = Ok(());
    for h in handles {
        match h.await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                result = Err(e);
                break;
            }
            Err(e) => {
                result = Err(DlError::Failed(e.to_string()));
                break;
            }
        }
    }
    ticker_stop.store(true, Ordering::SeqCst);

    // wait for remaining workers if we broke early
    if matches!(result, Err(DlError::Paused)) {
        ctl.pause();
    }
    result
}

fn done_bytes_ref(_f: &Arc<AtomicU64>, _v: u64) {}
