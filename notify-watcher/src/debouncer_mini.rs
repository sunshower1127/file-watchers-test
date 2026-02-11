// ============================================================================
// Debouncer Mini — 단순 시간 기반 디바운싱
// ============================================================================
//
// notify-debouncer-mini (v0.6)는 파일당 하나의 이벤트만 방출하는 단순 디바운서입니다.
//
// 핵심 API:
//   new_debouncer(Duration, callback) → Debouncer
//   new_debouncer_opt(Duration, Config, callback) → Debouncer  (커스텀 설정)
//
// DebouncedEvent:
//   - path: PathBuf
//   - kind: DebouncedEventKind (Any | AnyContinuous)
//
// Debouncer 구조체:
//   - watcher() → &mut dyn Watcher  (내부 Watcher 접근)
//   - Drop 시 자동 정리
//
// ============================================================================

use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

pub fn run() {
    println!("\n=== Debouncer Mini 데모 ===");
    println!("500ms 디바운싱: 짧은 시간 내 여러 이벤트를 하나로 합칩니다.\n");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    let (tx, rx) = mpsc::channel();

    // 500ms 디바운싱 생성
    let mut debouncer = new_debouncer(Duration::from_millis(500), move |result| {
        tx.send(result).unwrap();
    })
    .expect("debouncer 생성 실패");

    // 내부 Watcher에 접근하여 watch 등록
    debouncer
        .watcher()
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    println!("[감시 시작] test-dir (Debouncer Mini, 500ms)");
    println!("빠르게 여러 번 파일을 수정해보세요 — 하나의 이벤트로 합쳐집니다.");
    println!("Ctrl+C로 종료.\n");

    loop {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Ok(events)) => {
                let now = chrono::Local::now().format("%H:%M:%S%.3f");
                println!("[{}] 디바운싱된 이벤트 {}개:", now, events.len());
                for event in &events {
                    let kind_str = match event.kind {
                        DebouncedEventKind::Any => "Any (이벤트 감지)",
                        DebouncedEventKind::AnyContinuous => "AnyContinuous (연속 쓰기 타임아웃)",
                        _ => "Unknown (비exhaustive 신규 variant)",
                    };
                    println!("  {} — {}", kind_str, event.path.display());
                }
                println!();
            }
            Ok(Err(error)) => {
                eprintln!("[오류] {:?}", error);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}
