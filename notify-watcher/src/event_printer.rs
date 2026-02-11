// ============================================================================
// 이벤트 상세 분석 — notify의 20종+ EventKind 2단계 enum 전부 시각화
// ============================================================================
//
// notify의 EventKind는 2단계 enum 구조:
//
// EventKind (1단계)          | Sub-Kind (2단계)
// ────────────────────────── | ─────────────────────────────────────
// Any                       | -
// Access(AccessKind)         | Any, Read, Open(AccessMode), Close(AccessMode), Other
// Create(CreateKind)         | Any, File, Folder, Other
// Modify(ModifyKind)         | Any, Data(DataChange), Metadata(MetadataKind),
//                            |     Name(RenameMode), Other
// Remove(RemoveKind)         | Any, File, Folder, Other
// Other                     | -
//
// AccessMode:   Any, Execute, Read, Write, Other
// DataChange:   Any, Size, Content, Other
// MetadataKind: Any, AccessTime, WriteTime, Permissions, Ownership, Extended, Other
// RenameMode:   Any, To, From, Both, Other
//
// Event 구조체:
//   - kind: EventKind          — 이벤트 종류
//   - paths: Vec<PathBuf>      — 관련 경로들 (rename 시 [from, to])
//   - attrs: EventAttributes   — tracker, flag(Rescan), info, source, process_id
//
// ============================================================================

use notify::event::*;
use notify::{recommended_watcher, Event, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

/// EventKind를 한국어/영어 혼합으로 상세 출력
pub fn format_event_kind(kind: &EventKind) -> String {
    match kind {
        // ── 1단계: Any / Other ──
        EventKind::Any => "Any (알 수 없는 이벤트)".to_string(),
        EventKind::Other => "Other (기타 이벤트)".to_string(),

        // ── 1단계: Access ──
        EventKind::Access(access) => {
            let sub = match access {
                AccessKind::Any => "Any",
                AccessKind::Read => "Read (파일 읽기)",
                AccessKind::Open(mode) => return format!("Access::Open({})", format_access_mode(mode)),
                AccessKind::Close(mode) => return format!("Access::Close({})", format_access_mode(mode)),
                AccessKind::Other => "Other",
            };
            format!("Access::{}", sub)
        }

        // ── 1단계: Create ──
        EventKind::Create(create) => {
            let sub = match create {
                CreateKind::Any => "Any",
                CreateKind::File => "File (파일 생성)",
                CreateKind::Folder => "Folder (폴더 생성)",
                CreateKind::Other => "Other",
            };
            format!("Create::{}", sub)
        }

        // ── 1단계: Modify ──
        EventKind::Modify(modify) => {
            let sub = match modify {
                ModifyKind::Any => "Any".to_string(),
                ModifyKind::Data(data) => format!("Data({})", format_data_change(data)),
                ModifyKind::Metadata(meta) => format!("Metadata({})", format_metadata_kind(meta)),
                ModifyKind::Name(rename) => format!("Name({})", format_rename_mode(rename)),
                ModifyKind::Other => "Other".to_string(),
            };
            format!("Modify::{}", sub)
        }

        // ── 1단계: Remove ──
        EventKind::Remove(remove) => {
            let sub = match remove {
                RemoveKind::Any => "Any",
                RemoveKind::File => "File (파일 삭제)",
                RemoveKind::Folder => "Folder (폴더 삭제)",
                RemoveKind::Other => "Other",
            };
            format!("Remove::{}", sub)
        }
    }
}

fn format_access_mode(mode: &AccessMode) -> String {
    match mode {
        AccessMode::Any => "Any".to_string(),
        AccessMode::Execute => "Execute (실행)".to_string(),
        AccessMode::Read => "Read (읽기)".to_string(),
        AccessMode::Write => "Write (쓰기)".to_string(),
        AccessMode::Other => "Other".to_string(),
    }
}

fn format_data_change(data: &DataChange) -> String {
    match data {
        DataChange::Any => "Any".to_string(),
        DataChange::Size => "Size (크기 변경)".to_string(),
        DataChange::Content => "Content (내용 변경)".to_string(),
        DataChange::Other => "Other".to_string(),
    }
}

fn format_metadata_kind(meta: &MetadataKind) -> String {
    match meta {
        MetadataKind::Any => "Any".to_string(),
        MetadataKind::AccessTime => "AccessTime (접근 시간)".to_string(),
        MetadataKind::WriteTime => "WriteTime (수정 시간)".to_string(),
        MetadataKind::Permissions => "Permissions (권한)".to_string(),
        MetadataKind::Ownership => "Ownership (소유자)".to_string(),
        MetadataKind::Extended => "Extended (확장 속성)".to_string(),
        MetadataKind::Other => "Other".to_string(),
    }
}

fn format_rename_mode(rename: &RenameMode) -> String {
    match rename {
        RenameMode::Any => "Any".to_string(),
        RenameMode::To => "To (이름 변경 대상)".to_string(),
        RenameMode::From => "From (이름 변경 원본)".to_string(),
        RenameMode::Both => "Both (원본+대상 동시)".to_string(),
        RenameMode::Other => "Other".to_string(),
    }
}

/// Event 전체를 상세하게 포맷
pub fn format_event_detail(event: &Event) -> String {
    let mut lines = Vec::new();

    lines.push(format!("  종류: {}", format_event_kind(&event.kind)));
    lines.push(format!(
        "  경로: [{}]",
        event
            .paths
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join(", ")
    ));

    // EventAttributes 상세
    if let Some(tracker) = event.attrs.tracker() {
        lines.push(format!("  tracker: {}", tracker));
    }
    if let Some(flag) = event.attrs.flag() {
        lines.push(format!("  flag: {:?}", flag));
    }
    if let Some(info) = event.attrs.info() {
        lines.push(format!("  info: {}", info));
    }
    if let Some(source) = event.attrs.source() {
        lines.push(format!("  source: {}", source));
    }
    if let Some(pid) = event.attrs.process_id() {
        lines.push(format!("  process_id: {}", pid));
    }
    if event.need_rescan() {
        lines.push("  ⚠ need_rescan: true (이벤트 누락 가능)".to_string());
    }

    lines.join("\n")
}

pub fn run() {
    println!("\n=== 이벤트 상세 분석 데모 ===");
    println!("notify EventKind 2단계 enum 전체를 시각화합니다.");
    println!("감시 대상: ./test-dir (없으면 자동 생성)");
    println!("Ctrl+C로 종료\n");

    let test_dir = Path::new("./test-dir");
    if !test_dir.exists() {
        std::fs::create_dir_all(test_dir).unwrap();
        println!("[준비] test-dir 생성됨");
    }

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

    let mut watcher = recommended_watcher(move |res| {
        tx.send(res).unwrap();
    })
    .expect("watcher 생성 실패");

    watcher
        .watch(test_dir, RecursiveMode::Recursive)
        .expect("watch 실패");

    println!("[감시 시작] test-dir 내에서 파일을 생성/수정/삭제/이름변경 해보세요.\n");

    loop {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Ok(event)) => {
                let now = chrono::Local::now().format("%H:%M:%S%.3f");
                println!("[{}] 이벤트 감지:", now);
                println!("{}", format_event_detail(&event));
                println!();
            }
            Ok(Err(e)) => {
                eprintln!("[오류] {:?}", e);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // 타임아웃 — 계속 대기
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                println!("[종료] 채널 끊어짐");
                break;
            }
        }
    }
}
