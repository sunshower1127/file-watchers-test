// ============================================================================
// Rust notify 8.2 — 종합 데모
// ============================================================================
// 이 프로젝트는 notify 크레이트(v8.2)의 모든 핵심 API를 데모합니다.
//
// 주요 기능:
//   1) RecommendedWatcher  — 플랫폼 최적 네이티브 감시
//   2) PollWatcher          — 폴링 기반 감시 (네트워크 FS 지원)
//   3) PollWatcher 수동 폴링 — manual polling 모드
//   4) PollWatcher 초기 스캔 — with_initial_scan으로 기존 파일 발견
//   5) Debouncer Mini       — 단순 시간 기반 디바운싱
//   6) Debouncer Full       — rename 추적 + FileIdMap 캐싱
//   7) 이벤트 상세 분석      — 20종+ EventKind 2단계 enum 전부 출력
//   8) Config 옵션 데모      — compare_contents, follow_symlinks, poll_interval
//   9) 직렬화(serde)        — Event → JSON 변환
//  10) paths_mut 배치 API   — 한 번에 여러 경로 등록/해제
// ============================================================================

mod basic_watcher;
mod poll_watcher;
mod poll_manual;
mod poll_initial_scan;
mod debouncer_mini;
mod debouncer_full;
mod event_printer;
mod config_demo;
mod serde_demo;
mod batch_paths;

use std::io::{self, Write};

fn main() {
    println!("╔══════════════════════════════════════════════════════════╗");
    println!("║     Rust notify 8.2 — File Watcher 종합 데모           ║");
    println!("╠══════════════════════════════════════════════════════════╣");
    println!("║  1. RecommendedWatcher (네이티브 감시)                  ║");
    println!("║  2. PollWatcher (폴링 기반)                            ║");
    println!("║  3. PollWatcher — 수동 폴링 (manual polling)           ║");
    println!("║  4. PollWatcher — 초기 스캔 (with_initial_scan)        ║");
    println!("║  5. Debouncer Mini (단순 디바운싱)                     ║");
    println!("║  6. Debouncer Full (rename 추적 + FileIdMap)           ║");
    println!("║  7. 이벤트 상세 분석 (20종+ EventKind)                 ║");
    println!("║  8. Config 옵션 데모                                   ║");
    println!("║  9. Serde 직렬화 데모                                  ║");
    println!("║ 10. paths_mut 배치 API 데모                            ║");
    println!("║  0. 종료                                               ║");
    println!("╚══════════════════════════════════════════════════════════╝");

    loop {
        print!("\n선택 > ");
        io::stdout().flush().unwrap();

        let mut input = String::new();
        io::stdin().read_line(&mut input).unwrap();
        let choice = input.trim();

        match choice {
            "1" => basic_watcher::run(),
            "2" => poll_watcher::run(),
            "3" => poll_manual::run(),
            "4" => poll_initial_scan::run(),
            "5" => debouncer_mini::run(),
            "6" => debouncer_full::run(),
            "7" => event_printer::run(),
            "8" => config_demo::run(),
            "9" => serde_demo::run(),
            "10" => batch_paths::run(),
            "0" => {
                println!("종료합니다.");
                break;
            }
            _ => println!("잘못된 선택입니다. 0~10 중 하나를 입력하세요."),
        }
    }
}
