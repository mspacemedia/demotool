// demotool native player shell.
//
// The exported .exe is this program with a demo appended to it:
//   [shell exe bytes][demo .html bytes][b"DEMOTOOL"][u64 little-endian length of the html]
// At startup the shell reads its own file, extracts the HTML and shows it fullscreen in WebView2
// (built into Windows 10/11). The page is served from memory through a custom protocol, so there
// is no size limit and nothing is written next to the exe.
#![windows_subsystem = "windows"]

use std::borrow::Cow;
use tao::{
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Fullscreen, WindowBuilder},
};
use wry::{
    http::{header::CONTENT_TYPE, Response},
    WebContext, WebViewBuilder,
};

const MAGIC: &[u8; 8] = b"DEMOTOOL";

const NO_DEMO: &str = r#"<!doctype html><html><body style="background:#000;color:#ccc;font:16px system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
<div>This is the demotool player shell. Export a demo as .exe from the editor to get a playable file.<br><br>Press Esc to quit.</div>
</body></html>"#;

/// The HTML appended to this executable, if any.
fn embedded_demo() -> Option<Vec<u8>> {
    let exe = std::env::current_exe().ok()?;
    let bytes = std::fs::read(exe).ok()?;
    if bytes.len() < 16 {
        return None;
    }
    let footer = &bytes[bytes.len() - 16..];
    if &footer[..8] != MAGIC {
        return None;
    }
    let len = u64::from_le_bytes(footer[8..16].try_into().ok()?) as usize;
    let end = bytes.len() - 16;
    let start = end.checked_sub(len)?;
    Some(bytes[start..end].to_vec())
}

/// The demo's <title>, for the window title.
fn title_of(html: &[u8]) -> String {
    let head = String::from_utf8_lossy(&html[..html.len().min(65536)]);
    head.find("<title>")
        .and_then(|i| head[i + 7..].find("</title>").map(|j| head[i + 7..i + 7 + j].to_string()))
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "demo".to_string())
}

#[derive(Debug)]
enum UserEvent {
    Quit,
    ToggleFullscreen,
}

fn main() -> wry::Result<()> {
    // `demo.exe --check`: verify the embedded demo and exit without opening a window (used by tests).
    // A GUI-subsystem exe has no console, so the result goes to a file next to the temp dir.
    if std::env::args().any(|a| a == "--check") {
        let report = match embedded_demo() {
            Some(h) => format!("ok {} bytes, title \"{}\", player={}\n", h.len(), title_of(&h), String::from_utf8_lossy(&h).contains("id=\"demo-data\"")),
            None => "no demo embedded\n".to_string(),
        };
        let _ = std::fs::write(std::env::temp_dir().join("demotool-player-check.txt"), report);
        return Ok(());
    }
    let html = embedded_demo().unwrap_or_else(|| NO_DEMO.as_bytes().to_vec());
    let title = title_of(&html);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title(&title)
        .with_inner_size(tao::dpi::LogicalSize::new(1280.0, 720.0))
        .with_fullscreen(Some(Fullscreen::Borderless(None)))
        .build(&event_loop)
        .expect("could not create window");

    // keep WebView2's profile out of the exe's folder
    let mut context = WebContext::new(Some(std::env::temp_dir().join("demotool-player")));

    let page = html;
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_custom_protocol("demo".into(), move |_id, _request| {
            Response::builder()
                .header(CONTENT_TYPE, "text/html; charset=utf-8")
                .body(Cow::Owned(page.clone()))
                .unwrap()
        })
        // Esc quits, F11 toggles fullscreen (the page itself uses Space / F)
        .with_initialization_script(
            r#"window.addEventListener('keydown', (e) => {
                 if (e.key === 'Escape') window.ipc.postMessage('quit');
                 if (e.key === 'F11') { e.preventDefault(); window.ipc.postMessage('fullscreen'); }
               }, true);"#,
        )
        .with_ipc_handler(move |req| {
            let _ = match req.body().as_str() {
                "quit" => proxy.send_event(UserEvent::Quit),
                "fullscreen" => proxy.send_event(UserEvent::ToggleFullscreen),
                _ => Ok(()),
            };
        })
        // Lock the page in: it may only show the embedded demo. No navigating to other sites,
        // no popups, no downloads, no devtools. (The page also has no access to files or processes:
        // the only bridge to native code is the two IPC messages above.)
        .with_navigation_handler(|url| is_demo_url(&url))
        .with_new_window_req_handler(|_url, _features| wry::NewWindowResponse::Deny)
        .with_download_started_handler(|_url, _path| false)
        .with_devtools(false)
        .with_url("demo://localhost/")
        .with_background_color((0, 0, 0, 255));

    let _webview = builder.build(&window)?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } | Event::UserEvent(UserEvent::Quit) => *control_flow = ControlFlow::Exit,
            Event::UserEvent(UserEvent::ToggleFullscreen) => {
                let fs = if window.fullscreen().is_some() { None } else { Some(Fullscreen::Borderless(None)) };
                window.set_fullscreen(fs);
            }
            _ => {}
        }
    });
}

/// The embedded demo's own address (wry serves `demo://localhost/` as `http(s)://demo.localhost/` on Windows).
fn is_demo_url(url: &str) -> bool {
    let u = url.to_ascii_lowercase();
    u.starts_with("demo://localhost")
        || u.starts_with("http://demo.localhost")
        || u.starts_with("https://demo.localhost")
        || u == "about:blank"
}
