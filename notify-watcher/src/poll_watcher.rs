// ============================================================================
// PollWatcher — 폴링 기반 감시 (네트워크 FS / pseudo FS 지원)
// ============================================================================
//
// PollWatcher는 주기적으로 파일 시스템을 스캔하여 변경을 감지합니다.
// 네이티브 API가 없는 네트워크 드라이브, pseudo FS(/sys, /proc) 등에서 유용합니다.
//
// Config 옵션:
//   - with_poll_interval(Duration) — 스캔 주기 (기본 30초)
//   - with_compare_contents(true)  — 파일 내용 해싱으로 변경 감지
//                                    (수정 시간이 신뢰할 수 없는 FS용)
//   - with_follow_symlinks(bool)   — 심볼릭 링크 따라가기 (기본 true)
//
// ============================================================================

use notify::poll::PollWatcher;
use notify::{Config, Event, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== PollWatcher 데모 ===");
    println!("폴링 기반 감시: 2초 간격으로 스캔합니다.");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    // Config: 2초 간격 폴링 + 내용 비교 활성화
    let config = Config::default()
        .with_poll_interval(Duration::from_secs(2))
        .with_compare_contents(true);

    println!("[Config]");
    println!("  poll_interval: {:?}", config.poll_interval());
    println!("  compare_contents: {}", config.compare_contents());
    println!("  follow_symlinks: {}", config.follow_symlinks());

    let mut watcher = PollWatcher::new(
        move |res| {
            tx.send(res).unwrap();
        },
        config,
    )
    .expect("PollWatcher 생성 실패");

    watcher
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    println!("\n[감시 시작] test-dir (PollWatcher, 2초 간격)");
    println!("파일을 생성/수정/삭제해보세요. Ctrl+C로 종료.\n");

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
