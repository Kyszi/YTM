use crate::state::{AppSharedState, LyricLine, LyricsPayload};
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibResp {
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
}

pub fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('[') {
            continue;
        }
        if let Some(close) = trimmed.find(']') {
            let tag = &trimmed[1..close];
            let text = trimmed[close + 1..].trim().to_string();
            if let Some((m, s)) = tag.split_once(':') {
                if let (Ok(min), Ok(sec)) = (m.parse::<f64>(), s.parse::<f64>()) {
                    lines.push(LyricLine {
                        time: min * 60.0 + sec,
                        text,
                        end: None,
                        words: None,
                        synthetic: None,
                    });
                }
            }
        }
    }
    lines.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    lines
}

pub fn spawn_lyrics_worker(app: AppHandle, shared: Arc<AppSharedState>, cache_dir: PathBuf) {
    tauri::async_runtime::spawn(async move {
        let client = reqwest::Client::builder()
            .user_agent("YTMDesktop-Tauri/1.0")
            .build()
            .unwrap_or_default();
        let mut rx = shared.player_tx.subscribe();
        let mut last_key = String::new();

        while let Ok(state) = rx.recv().await {
            if !state.has_track || state.is_ad || state.title.is_empty() {
                continue;
            }
            let key = format!("{}::{}", state.artist, state.title);
            if key == last_key {
                continue;
            }
            last_key = key.clone();

            let loading = LyricsPayload {
                status: "loading".to_string(),
                source: String::new(),
                key: key.clone(),
                title: state.title.clone(),
                artist: state.artist.clone(),
                lines: Vec::new(),
            };
            *shared.lyrics.write() = loading.clone();
            let _ = app.emit("lyrics:update", &loading);

            let safe_name = format!(
                "{:x}.json",
                md5_hash(&key)
            );
            let cache_path = cache_dir.join("lyrics-cache").join(safe_name);
            if let Ok(cached_str) = std::fs::read_to_string(&cache_path) {
                if let Ok(mut cached) = serde_json::from_str::<LyricsPayload>(&cached_str) {
                    cached.source = "cache".to_string();
                    *shared.lyrics.write() = cached.clone();
                    let _ = app.emit("lyrics:update", &cached);
                    continue;
                }
            }

            let url = format!(
                "https://lrclib.net/api/get?artist_name={}&track_name={}&duration={}",
                urlencoding::encode(&state.artist),
                urlencoding::encode(&state.title),
                state.duration.round() as u64
            );

            let payload = match client.get(&url).send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(body) = resp.json::<LrcLibResp>().await {
                        if let Some(synced) = body.synced_lyrics.filter(|s| !s.trim().is_empty()) {
                            LyricsPayload {
                                status: "synced".to_string(),
                                source: "lrclib".to_string(),
                                key: key.clone(),
                                title: state.title.clone(),
                                artist: state.artist.clone(),
                                lines: parse_lrc(&synced),
                            }
                        } else if let Some(plain) = body.plain_lyrics.filter(|s| !s.trim().is_empty()) {
                            LyricsPayload {
                                status: "plain".to_string(),
                                source: "lrclib".to_string(),
                                key: key.clone(),
                                title: state.title.clone(),
                                artist: state.artist.clone(),
                                lines: plain
                                    .lines()
                                    .map(|l| LyricLine {
                                        time: -1.0,
                                        text: l.to_string(),
                                        end: None,
                                        words: None,
                                        synthetic: None,
                                    })
                                    .collect(),
                            }
                        } else {
                            LyricsPayload {
                                status: "none".to_string(),
                                source: String::new(),
                                key: key.clone(),
                                title: state.title.clone(),
                                artist: state.artist.clone(),
                                lines: Vec::new(),
                            }
                        }
                    } else {
                        LyricsPayload {
                            status: "none".to_string(),
                            source: String::new(),
                            key: key.clone(),
                            title: state.title.clone(),
                            artist: state.artist.clone(),
                            lines: Vec::new(),
                        }
                    }
                }
                Ok(_) => LyricsPayload {
                    status: "none".to_string(),
                    source: String::new(),
                    key: key.clone(),
                    title: state.title.clone(),
                    artist: state.artist.clone(),
                    lines: Vec::new(),
                },
                Err(_) => LyricsPayload {
                    status: "offline".to_string(),
                    source: String::new(),
                    key: key.clone(),
                    title: state.title.clone(),
                    artist: state.artist.clone(),
                    lines: Vec::new(),
                },
            };

            if payload.status == "synced" || payload.status == "plain" {
                if let Some(parent) = cache_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                if let Ok(json) = serde_json::to_string(&payload) {
                    let _ = std::fs::write(&cache_path, json);
                }
            }

            *shared.lyrics.write() = payload.clone();
            let _ = app.emit("lyrics:update", &payload);
        }
    });
}

fn md5_hash(input: &str) -> u128 {
    use md5::{Digest, Md5};
    let mut h = Md5::new();
    h.update(input.as_bytes());
    let res = h.finalize();
    u128::from_be_bytes(res.into())
}
