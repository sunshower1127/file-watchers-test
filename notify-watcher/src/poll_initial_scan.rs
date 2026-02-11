// ============================================================================
// PollWatcher — 초기 스캔 (with_initial_scan)
// ============================================================================
//
// PollWatcher::with_initial_scan()은 감시 시작 시 디렉토리 내 기존 파일을
// 모두 발견하고 scan_callback을 통해 알려줍니다.
//
// 이는 @parcel/watcher의 스냅샷 기능과 유사하게, 감시 시작 시점의
// 파일 시스템 상태를 파악할 수 있게 해줍니다.
//
// ScanEventHandler trait:
//   fn handle_event(&mut self, event: ScanEvent)
//   ScanEvent는 초기 스캔 중 발견된 파일 정보를 담고 있습니다.
//
// ============================================================================

use notify::poll::PollWatcher;
use notify::{Config, Event, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== PollWatcher 초기 스캔 데모 ===");
    println!("감시 시작 시 기존 파일을 모두 발견합니다.\n");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    // 테스트용 파일 몇 개 생성
    let sample_files = ["init_a.txt", "init_b.txt", "init_c.txt"];
    for name in &sample_files {
        let path = test_dir.join(name);
        if !path.exists() {
            std::fs::write(&path, format!("초기 파일: {}", name)).unwrap();
        }
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let (scan_tx, scan_rx) = mpsc::channel::<PathBuf>();

    let config = Config::default().with_poll_interval(Duration::from_secs(3));

    // with_initial_scan: 초기 스캔 콜백 + 이벤트 핸들러 모두 전달
    let mut watcher = PollWatcher::with_initial_scan(
        move |res| {
            tx.send(res).unwrap();
        },
        config,
        move |scan_event: notify::Result<std::path::PathBuf>| {
            // scan_event는 Result<PathBuf>: 초기 스캔 중 발견된 파일 경로
            if let Ok(path) = scan_event {
                let _ = scan_tx.send(path);
            }
        },
    )
    .expect("PollWatcher::with_initial_scan 생성 실패");

    watcher
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    // 초기 스캔 결과 수집
    println!("[초기 스캔 결과] 발견된 기존 파일:");
    let mut scan_count = 0;
    loop {
        match scan_rx.recv_timeout(Duration::from_secs(2)) {
            Ok(path) => {
                scan_count += 1;
                println!("  {}. {}", scan_count, path.display());
            }
            Err(_) => break,
        }
    }
    println!("총 {}개 파일 발견\n", scan_count);

    println!("[감시 시작] 이제 파일을 변경해보세요. Ctrl+C로 종료.\n");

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
