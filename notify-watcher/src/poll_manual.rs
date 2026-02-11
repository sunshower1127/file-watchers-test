// ============================================================================
// PollWatcher — 수동 폴링 (Manual Polling)
// ============================================================================
//
// with_manual_polling()을 사용하면 자동 스캔이 비활성화되고,
// PollWatcher::poll()을 직접 호출해야 변경 사항을 감지합니다.
//
// 용도: 특정 시점에만 변경 사항을 확인하고 싶을 때 (예: 빌드 전 한 번 스캔)
//
// ============================================================================

use notify::poll::PollWatcher;
use notify::{Config, Event, RecursiveMode, Watcher};
use std::io::{self, Write};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use crate::event_printer;

pub fn run() {
    println!("\n=== PollWatcher 수동 폴링 데모 ===");
    println!("Enter를 누를 때마다 한 번 스캔합니다.");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    // 수동 폴링 모드 설정
    let config = Config::default().with_manual_polling();

    println!("[Config] manual_polling: true (자동 스캔 비활성화)");
    println!("  poll_interval: {:?} (수동 모드이므로 무시됨)", config.poll_interval());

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

    println!("\n[준비 완료] test-dir에서 파일을 변경한 뒤 Enter를 누르세요.");
    println!("'q' 입력으로 종료.\n");

    loop {
        print!("[Enter로 스캔 / q로 종료] > ");
        io::stdout().flush().unwrap();

        let mut input = String::new();
        io::stdin().read_line(&mut input).unwrap();

        if input.trim() == "q" {
            println!("종료합니다.");
            break;
        }

        // 수동으로 poll() 호출
        if let Err(e) = watcher.poll() {
            eprintln!("[오류] poll 실패: {:?}", e);
            continue;
        }

        println!("[스캔 완료] 감지된 이벤트:");

        let mut count = 0;
        // poll 후 즉시 전달된 이벤트들을 수신
        loop {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Ok(event)) => {
                    count += 1;
                    println!(
                        "  {}. {} — {}",
                        count,
                        event_printer::format_event_kind(&event.kind),
                        event
                            .paths
                            .iter()
                            .map(|p| p.display().to_string())
                            .collect::<Vec<_>>()
                            .join(", ")
                    );
                }
                Ok(Err(e)) => eprintln!("  [오류] {:?}", e),
                Err(_) => break,
            }
        }

        if count == 0 {
            println!("  (변경 없음)");
        }
        println!();
    }
}
