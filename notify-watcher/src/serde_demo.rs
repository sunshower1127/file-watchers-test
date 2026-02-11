// ============================================================================
// Serde 직렬화 데모
// ============================================================================
//
// notify 8.x에서 Event는 serde feature로 JSON 직렬화/역직렬화가 가능합니다.
//
// v8의 직렬화 변경사항 (v6 대비):
//   - 이벤트 구조가 flat하게 직렬화됨
//   - camelCase 필드 명명 규칙 사용
//   - serialization-compat-6 feature로 v6 형식 호환 가능
//
// Event의 직렬화 구조:
//   {
//     "kind": { "modify": { "data": "content" } },
//     "paths": ["path/to/file"],
//     "attrs": {
//       "tracker": 12345,
//       "flag": "rescan",
//       "info": "some info",
//       "source": "source info"
//     }
//   }
//
// ============================================================================

use notify::event::*;
use notify::Event;
use std::path::PathBuf;

pub fn run() {
    println!("\n=== Serde 직렬화 데모 ===\n");

    // 다양한 EventKind로 Event를 만들어 JSON으로 변환

    let test_events: Vec<(&str, Event)> = vec![
        // 1. 기본 Any
        ("Any 이벤트", {
            let mut e = Event::new(EventKind::Any);
            e.paths.push(PathBuf::from("/test/unknown.txt"));
            e
        }),
        // 2. Create::File
        ("Create::File", {
            let mut e = Event::new(EventKind::Create(CreateKind::File));
            e.paths.push(PathBuf::from("/test/new_file.txt"));
            e
        }),
        // 3. Modify::Data(Content)
        ("Modify::Data(Content)", {
            let mut e = Event::new(EventKind::Modify(ModifyKind::Data(DataChange::Content)));
            e.paths.push(PathBuf::from("/test/modified.txt"));
            e
        }),
        // 4. Modify::Metadata(Permissions)
        ("Modify::Metadata(Permissions)", {
            let mut e = Event::new(EventKind::Modify(ModifyKind::Metadata(
                MetadataKind::Permissions,
            )));
            e.paths.push(PathBuf::from("/test/perms.txt"));
            e
        }),
        // 5. Modify::Name(Both) — rename with two paths
        ("Modify::Name(Both) — rename", {
            let mut e = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)));
            e.paths.push(PathBuf::from("/test/old_name.txt"));
            e.paths.push(PathBuf::from("/test/new_name.txt"));
            e
        }),
        // 6. Remove::Folder
        ("Remove::Folder", {
            let mut e = Event::new(EventKind::Remove(RemoveKind::Folder));
            e.paths.push(PathBuf::from("/test/deleted_dir"));
            e
        }),
        // 7. Access::Close(Write) — Linux inotify 한정
        ("Access::Close(Write)", {
            let mut e = Event::new(EventKind::Access(AccessKind::Close(AccessMode::Write)));
            e.paths.push(PathBuf::from("/test/accessed.txt"));
            e
        }),
        // 8. EventAttributes 포함
        ("Event with attributes", {
            let mut e = Event::new(EventKind::Modify(ModifyKind::Data(DataChange::Size)));
            e.paths.push(PathBuf::from("/test/sized.txt"));
            e.attrs.set_tracker(42);
            e.attrs.set_info("size changed from 100 to 200 bytes");
            e.attrs.set_process_id(1234);
            e
        }),
        // 9. Rescan flag
        ("Event with Rescan flag", {
            let mut e = Event::new(EventKind::Any);
            e.paths.push(PathBuf::from("/test/rescan"));
            e.attrs.set_flag(Flag::Rescan);
            e
        }),
    ];

    for (label, event) in &test_events {
        let json = serde_json::to_string_pretty(event).unwrap();
        println!("{}:", label);
        println!("{}", json);
        println!();

        // 역직렬화 확인
        let deserialized: Event = serde_json::from_str(&json).unwrap();
        assert_eq!(event.kind, deserialized.kind);
        assert_eq!(event.paths, deserialized.paths);
    }

    println!("[완료] 모든 이벤트 직렬화/역직렬화 성공!");
}
