// ============================================================================
// Debouncer Full — rename 추적 + FileIdMap 캐싱
// ============================================================================
//
// notify-debouncer-full (v0.7)은 고급 디바운서로:
//   - rename From/To 이벤트를 자동으로 쌍 매칭
//   - 중복 Create 방지
//   - Create 뒤의 Modify 이벤트 병합
//   - 디렉토리 삭제 시 중복 Remove 통합
//   - FileIdMap으로 파일 시스템 ID 추적 (rename 추적 강화)
//
// 핵심 API:
//   new_debouncer(Duration, filter, callback) → Debouncer
//   new_debouncer_opt(Duration, filter, callback, FileIdMap, Config) → Debouncer
//
// DebouncedEvent:
//   - event: Event (원본 notify 이벤트)
//   - time: Instant (발생 시각)
//   - 이벤트 정보가 Event에 그대로 담겨있어 EventKind 분석 가능
//
// FileIdMap vs NoCache:
//   - FileIdMap: 파일 시스템 ID 기반 rename 추적 (더 정확)
//   - NoCache: 캐시 없음 (성능 우선)
//
// ============================================================================

use notify::RecursiveMode;
use notify_debouncer_full::new_debouncer;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== Debouncer Full 데모 ===");
    println!("1초 디바운싱 + rename 자동 매칭 + FileIdMap 캐싱\n");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    let (tx, rx) = mpsc::channel();

    // new_debouncer: Duration, filter (None = 필터 없음), callback
    // 내부적으로 FileIdMap(RecommendedCache)을 사용하여 rename 추적
    let mut debouncer = new_debouncer(
        Duration::from_secs(1),
        None, // 필터 없음 — 모든 이벤트 수신
        move |result| {
            tx.send(result).unwrap();
        },
    )
    .expect("debouncer full 생성 실패");

    debouncer
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    println!("[감시 시작] test-dir (Debouncer Full, 1초)");
    println!("rename 테스트: 파일 이름을 변경하면 From/To가 자동 매칭됩니다.");
    println!("Ctrl+C로 종료.\n");

    loop {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Ok(events)) => {
                let now = chrono::Local::now().format("%H:%M:%S%.3f");
                println!(
                    "[{}] 디바운싱된 이벤트 {}개 (rename 매칭 완료):",
                    now,
                    events.len()
                );
                for debounced in &events {
                    println!("{}", event_printer::format_event_detail(&debounced.event));
                    println!();
                }
            }
            Ok(Err(errors)) => {
                for e in errors {
                    eprintln!("[오류] {:?}", e);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}
