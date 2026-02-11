// ============================================================================
// Config 옵션 데모
// ============================================================================
//
// notify::Config는 Watcher의 동작을 세밀하게 제어합니다:
//
// 1. with_poll_interval(Duration)
//    - PollWatcher의 스캔 주기 설정
//    - 기본값: 30초
//    - with_manual_polling()과 상호 배타적
//
// 2. with_manual_polling()
//    - 자동 폴링 비활성화
//    - PollWatcher::poll()을 직접 호출해야 함
//
// 3. with_compare_contents(bool)
//    - 파일 내용을 해싱하여 변경 감지 (기본: false)
//    - 수정 시간이 신뢰할 수 없는 FS 용 (네트워크 FS, pseudo FS)
//    - 성능 영향 큼: 모든 파일을 매번 읽고 해싱
//    - 런타임 변경 불가
//
// 4. with_follow_symlinks(bool)
//    - 심볼릭 링크를 따라갈지 여부 (기본: true)
//    - INotifyWatcher, KqueueWatcher, PollWatcher에 적용
//    - 런타임 변경 불가
//
// Config는 Copy, Clone, Default, Eq, Hash를 구현합니다.
//
// ============================================================================

use notify::{Config, Watcher, WatcherKind};
use std::time::Duration;

pub fn run() {
    println!("\n=== Config 옵션 데모 ===\n");

    // 1. 기본 Config
    let default_config = Config::default();
    println!("1. 기본 Config:");
    println!("   poll_interval:    {:?}", default_config.poll_interval());
    println!("   compare_contents: {}", default_config.compare_contents());
    println!("   follow_symlinks:  {}", default_config.follow_symlinks());

    // 2. 커스텀 Config — 빠른 폴링 + 내용 비교
    let fast_config = Config::default()
        .with_poll_interval(Duration::from_millis(500))
        .with_compare_contents(true);
    println!("\n2. 빠른 폴링 Config:");
    println!("   poll_interval:    {:?}", fast_config.poll_interval());
    println!("   compare_contents: {}", fast_config.compare_contents());
    println!("   follow_symlinks:  {}", fast_config.follow_symlinks());

    // 3. 수동 폴링 Config
    let manual_config = Config::default().with_manual_polling();
    println!("\n3. 수동 폴링 Config:");
    println!("   poll_interval:    {:?} (None = 수동 모드)", manual_config.poll_interval());
    println!("   compare_contents: {}", manual_config.compare_contents());

    // 4. 심볼릭 링크 비활성화
    let no_symlink_config = Config::default().with_follow_symlinks(false);
    println!("\n4. 심볼릭 링크 비활성화 Config:");
    println!("   follow_symlinks:  {}", no_symlink_config.follow_symlinks());

    // 5. Config의 Copy 특성 데모
    let config_a = Config::default().with_poll_interval(Duration::from_secs(5));
    let config_b = config_a; // Copy!
    println!("\n5. Config는 Copy trait 구현:");
    println!("   config_a == config_b: {}", config_a == config_b);

    // 6. 현재 플랫폼의 백엔드 확인
    let kind = <notify::RecommendedWatcher as Watcher>::kind();
    println!("\n6. 현재 플랫폼 백엔드:");
    println!("   WatcherKind: {:?}", kind);
    match kind {
        WatcherKind::ReadDirectoryChangesWatcher => {
            println!("   → Windows ReadDirectoryChangesW 사용");
            println!("   → poll_interval은 PollWatcher에서만 적용됨");
        }
        WatcherKind::Inotify => {
            println!("   → Linux inotify 사용");
            println!("   → follow_symlinks 옵션 적용됨");
        }
        WatcherKind::Fsevent => {
            println!("   → macOS FSEvents 사용");
        }
        WatcherKind::Kqueue => {
            println!("   → kqueue 사용");
            println!("   → follow_symlinks 옵션 적용됨");
        }
        _ => {}
    }

    println!("\n[완료] Config 옵션 데모 종료");
}
