// ============================================================================
// RecommendedWatcher — 플랫폼 최적 네이티브 감시
// ============================================================================
//
// recommended_watcher()는 현재 OS에 맞는 최적의 백엔드를 자동 선택합니다:
//   - Windows:  ReadDirectoryChangesW API
//   - macOS:    FSEvents (기본) 또는 kqueue (feature 선택)
//   - Linux:    inotify
//
// Watcher::kind()로 어떤 백엔드가 선택되었는지 확인할 수 있습니다.
//
// RecursiveMode:
//   - Recursive    — 하위 디렉토리 전부 감시
//   - NonRecursive — 해당 디렉토리만 감시
//
// ============================================================================

use notify::{recommended_watcher, Config, Event, RecursiveMode, Watcher, WatcherKind};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== RecommendedWatcher 데모 ===");
    println!("플랫폼에 최적화된 네이티브 파일 감시를 시작합니다.");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    let mut watcher = recommended_watcher(move |res| {
        tx.send(res).unwrap();
    })
    .expect("RecommendedWatcher 생성 실패");

    // Watcher::kind() — 어떤 백엔드가 선택되었는지 확인
    let kind = <notify::RecommendedWatcher as Watcher>::kind();
    let backend_name = match kind {
        WatcherKind::Inotify => "inotify (Linux)",
        WatcherKind::Fsevent => "FSEvents (macOS)",
        WatcherKind::Kqueue => "kqueue (macOS/BSD)",
        WatcherKind::ReadDirectoryChangesWatcher => "ReadDirectoryChangesW (Windows)",
        WatcherKind::PollWatcher => "PollWatcher (폴링)",
        WatcherKind::NullWatcher => "NullWatcher (stub)",
        _ => "Unknown",
    };
    println!("[백엔드] {}", backend_name);

    // Recursive 모드로 감시 시작
    watcher
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    println!("[감시 시작] test-dir (Recursive 모드)");
    println!("파일을 생성/수정/삭제해보세요. Ctrl+C로 종료.\n");

    // configure() — 런타임 설정 변경 가능
    match watcher.configure(Config::default()) {
        Ok(true) => println!("[config] 런타임 설정 적용 성공"),
        Ok(false) => println!("[config] 이 백엔드는 런타임 설정 미지원"),
        Err(e) => println!("[config] 설정 오류: {:?}", e),
    }

    loop {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Ok(event)) => {
                let now = chrono::Local::now().format("%H:%M:%S%.3f");
                println!("[{}] {}", now, event_printer::format_event_kind(&event.kind));
                for path in &event.paths {
                    println!("       경로: {}", path.display());
                }
                println!();
            }
            Ok(Err(e)) => eprintln!("[오류] {:?}", e),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}
