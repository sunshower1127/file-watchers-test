// ============================================================================
// paths_mut 배치 API 데모
// ============================================================================
//
// Watcher::paths_mut()는 여러 경로를 한 번에 등록/해제할 수 있는 배치 API입니다.
//
// 반환값: Box<dyn PathsMut>
//   - PathsMut trait 메서드:
//     - add(path, recursive_mode) — 경로 감시 등록
//     - remove(path) — 경로 감시 해제
//     - commit() — 등록/해제 일괄 적용
//
// 개별 watch/unwatch 호출보다 효율적입니다.
// (내부적으로 한 번에 처리하여 오버헤드 최소화)
//
// ============================================================================

use notify::{recommended_watcher, Event, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== paths_mut 배치 API 데모 ===\n");

    // 여러 디렉토리 준비
    let dirs = ["./test-dir/batch_a", "./test-dir/batch_b", "./test-dir/batch_c"];
    for dir in &dirs {
        std::fs::create_dir_all(dir).unwrap();
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    let mut watcher = recommended_watcher(move |res| {
        tx.send(res).unwrap();
    })
    .expect("watcher 생성 실패");

    // ── paths_mut로 한 번에 여러 경로 등록 ──
    println!("[배치 등록] paths_mut()로 3개 디렉토리 한 번에 등록:");
    {
        let mut paths = watcher.paths_mut();
        for dir in &dirs {
            let path = Path::new(dir);
            paths.add(path, RecursiveMode::Recursive).unwrap();
            println!("  + {}", dir);
        }
        paths.commit().unwrap(); // 일괄 적용
    }

    println!("\n[감시 시작] 3개 디렉토리 모두 감시 중...");
    println!("파일을 생성해보세요. 3초 후 batch_c를 해제합니다.\n");

    // 3초간 이벤트 수신
    let start = std::time::Instant::now();
    while start.elapsed() < Duration::from_secs(3) {
        if let Ok(Ok(event)) = rx.recv_timeout(Duration::from_millis(200)) {
            let now = chrono::Local::now().format("%H:%M:%S%.3f");
            println!("[{}] {}", now, event_printer::format_event_kind(&event.kind));
            for path in &event.paths {
                println!("       경로: {}", path.display());
            }
        }
    }

    // ── paths_mut로 하나의 경로 해제 ──
    println!("\n[배치 해제] batch_c 감시 해제:");
    {
        let mut paths = watcher.paths_mut();
        paths.remove(Path::new("./test-dir/batch_c")).unwrap();
        println!("  - ./test-dir/batch_c");
        paths.commit().unwrap(); // 일괄 적용
    }

    println!("\n[결과] batch_a, batch_b만 감시 중. batch_c는 해제됨.");
    println!("파일을 변경해보세요. Ctrl+C로 종료.\n");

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
