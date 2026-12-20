use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
pub struct OllamaModelInfo {
    pub name: String,
    pub size: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OllamaStatus {
    pub installed: bool,
    pub running: bool,
    pub binary_path: Option<String>,
    pub models: Vec<OllamaModelInfo>,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct OllamaPullProgress {
    model: String,
    line: String,
    done: bool,
    error: Option<String>,
}

fn find_ollama_binary() -> Option<PathBuf> {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(if cfg!(windows) { "ollama.exe" } else { "ollama" });
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let fallbacks: &[&str] = if cfg!(target_os = "macos") {
        &[
            "/usr/local/bin/ollama",
            "/opt/homebrew/bin/ollama",
            "/Applications/Ollama.app/Contents/Resources/ollama",
        ]
    } else if cfg!(target_os = "linux") {
        &["/usr/local/bin/ollama", "/usr/bin/ollama"]
    } else {
        &[]
    };
    for path in fallbacks {
        let candidate = PathBuf::from(path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn is_ollama_running() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], 11434).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(350)).is_ok()
}

fn get_version(bin: &Path) -> Option<String> {
    let output = Command::new(bin).arg("--version").output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let fallback = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = if !text.is_empty() { text } else { fallback };
    let line = combined.lines().next()?.trim().to_string();
    if line.is_empty() { None } else { Some(line) }
}

fn list_models(bin: &Path) -> Vec<OllamaModelInfo> {
    let output = match Command::new(bin).arg("list").output() {
        Ok(o) if o.status.success() => o,
        _ => return Vec::new(),
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut models = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        if idx == 0 && line.trim_start().starts_with("NAME") {
            continue;
        }
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            // Format: NAME  ID  SIZE_NUM SIZE_UNIT  MODIFIED...
            models.push(OllamaModelInfo {
                name: cols[0].to_string(),
                size: format!("{} {}", cols[2], cols[3]),
            });
        } else if !cols.is_empty() {
            models.push(OllamaModelInfo {
                name: cols[0].to_string(),
                size: String::new(),
            });
        }
    }
    models
}

fn collect_status() -> OllamaStatus {
    let bin = find_ollama_binary();
    let running = is_ollama_running();
    match bin {
        Some(path) => {
            let version = get_version(&path);
            let models = if running { list_models(&path) } else { Vec::new() };
            OllamaStatus {
                installed: true,
                running,
                binary_path: Some(path.to_string_lossy().to_string()),
                models,
                version,
                error: None,
            }
        }
        None => OllamaStatus {
            installed: false,
            running,
            binary_path: None,
            models: Vec::new(),
            version: None,
            error: if running { None } else { Some("Ollama is not installed on this Mac.".to_string()) },
        },
    }
}

fn start_server_blocking() -> Result<OllamaStatus, String> {
    if is_ollama_running() {
        return Ok(collect_status());
    }
    let bin = find_ollama_binary()
        .ok_or_else(|| "Ollama is not installed. Install it from https://ollama.com/download".to_string())?;

    // Tuned for Apple Silicon unified memory (e.g. 16 GB M4):
    // - Flash attention + q8_0 KV cache keep memory low and generation fast
    // - 16K context prevents silent truncation of Synapse's prompt & tools (Ollama defaults to 4K!)
    // - 10m keep-alive avoids reloading between messages but frees the RAM soon after you stop
    // - Single parallel slot stops background jobs from doubling KV cache RAM
    // - One loaded model: a second one on 16 GB pushes macOS into swap, which lags the whole Mac
    // Leave OLLAMA_ORIGINS unset: Ollama's default already allows tauri://* and localhost:*.
    Command::new(&bin)
        .arg("serve")
        .env("OLLAMA_FLASH_ATTENTION", "1")
        .env("OLLAMA_KV_CACHE_TYPE", "q8_0")
        .env("OLLAMA_CONTEXT_LENGTH", "16384")
        .env("OLLAMA_KEEP_ALIVE", "10m")
        .env("OLLAMA_NUM_PARALLEL", "1")
        .env("OLLAMA_MAX_LOADED_MODELS", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to start Ollama: {}", e))?;

    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if is_ollama_running() {
            return Ok(collect_status());
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    let mut status = collect_status();
    if !status.running {
        status.error = Some("Ollama was started, but port 11434 is not ready yet. Try refreshing in a moment.".to_string());
    }
    Ok(status)
}

fn valid_model_tag(model: &str) -> bool {
    let trimmed = model.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return false;
    }
    let mut chars = trimmed.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '-'))
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if let Some('[') = chars.peek() {
                chars.next();
                while let Some(next) = chars.next() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            continue;
        }
        if !c.is_control() {
            out.push(c);
        }
    }
    out.trim().to_string()
}

fn read_pull_stream(reader: impl Read, app: &AppHandle, model: &str) {
    let mut buf_reader = BufReader::new(reader);
    let mut chunk = Vec::new();
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_line = String::new();
    loop {
        chunk.clear();
        let mut byte = [0u8; 1];
        let mut hit_eof = false;
        loop {
            match buf_reader.read(&mut byte) {
                Ok(0) => {
                    hit_eof = true;
                    break;
                }
                Ok(_) => {
                    if byte[0] == b'\n' || byte[0] == b'\r' {
                        break;
                    }
                    chunk.push(byte[0]);
                }
                Err(_) => {
                    hit_eof = true;
                    break;
                }
            }
        }
        if !chunk.is_empty() {
            let line = strip_ansi(&String::from_utf8_lossy(&chunk));
            if !line.is_empty() && line != last_line && last_emit.elapsed() >= Duration::from_millis(120) {
                last_line = line.clone();
                last_emit = Instant::now();
                let _ = app.emit(
                    "ollama-pull-progress",
                    OllamaPullProgress {
                        model: model.to_string(),
                        line,
                        done: false,
                        error: None,
                    },
                );
            }
        }
        if hit_eof {
            break;
        }
    }
}

#[tauri::command]
pub async fn ollama_status() -> Result<OllamaStatus, String> {
    crate::off_main(|| Ok(collect_status())).await
}

#[tauri::command]
pub async fn ollama_start() -> Result<OllamaStatus, String> {
    crate::off_main(start_server_blocking).await
}

#[tauri::command]
pub async fn ollama_pull_model(app: AppHandle, model: String) -> Result<(), String> {
    let trimmed = model.trim().to_string();
    if !valid_model_tag(&trimmed) {
        return Err("Invalid Ollama model name.".to_string());
    }
    crate::off_main(move || {
        if !is_ollama_running() {
            let _ = start_server_blocking()?;
        }
        let bin = find_ollama_binary()
            .ok_or_else(|| "Ollama is not installed. Install it from https://ollama.com/download".to_string())?;
        let mut child = Command::new(&bin)
            .args(["pull", &trimmed])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to run ollama pull: {}", e))?;

        let stderr = child.stderr.take();
        let stdout = child.stdout.take();
        let app_err = app.clone();
        let model_err = trimmed.clone();
        let err_thread = stderr.map(|s| {
            std::thread::spawn(move || read_pull_stream(s, &app_err, &model_err))
        });
        if let Some(s) = stdout {
            let mut reader = BufReader::new(s);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                let clean = strip_ansi(&line);
                if !clean.is_empty() {
                    let _ = app.emit(
                        "ollama-pull-progress",
                        OllamaPullProgress {
                            model: trimmed.clone(),
                            line: clean,
                            done: false,
                            error: None,
                        },
                    );
                }
                line.clear();
            }
        }
        if let Some(handle) = err_thread {
            let _ = handle.join();
        }
        let status = child.wait().map_err(|e| format!("Failed waiting for ollama pull: {}", e))?;
        if status.success() {
            let _ = app.emit(
                "ollama-pull-progress",
                OllamaPullProgress {
                    model: trimmed,
                    line: "Download complete".to_string(),
                    done: true,
                    error: None,
                },
            );
            Ok(())
        } else {
            let msg = format!("ollama pull exited with status {}", status);
            let _ = app.emit(
                "ollama-pull-progress",
                OllamaPullProgress {
                    model: trimmed,
                    line: msg.clone(),
                    done: true,
                    error: Some(msg.clone()),
                },
            );
            Err(msg)
        }
    })
    .await
}
