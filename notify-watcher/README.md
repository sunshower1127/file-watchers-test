# notify-watcher

Rust [notify](https://github.com/notify-rs/notify) 크레이트(v8.2)의 **모든 핵심 API를 데모**하는 프로젝트.
`@parcel/watcher`와 비교 분석하기 위한 용도로 작성되었다.

## 프로젝트 구조

```
notify-watcher/
├── Cargo.toml
└── src/
    ├── main.rs                 # 메뉴 기반 진입점 (10가지 데모)
    ├── basic_watcher.rs        # 1. RecommendedWatcher (네이티브)
    ├── poll_watcher.rs         # 2. PollWatcher (폴링 + compare_contents)
    ├── poll_manual.rs          # 3. PollWatcher 수동 폴링
    ├── poll_initial_scan.rs    # 4. PollWatcher 초기 스캔 (with_initial_scan)
    ├── debouncer_mini.rs       # 5. Debouncer Mini (단순 디바운싱)
    ├── debouncer_full.rs       # 6. Debouncer Full (rename 추적 + FileIdMap)
    ├── event_printer.rs        # 7. 20종+ EventKind 2단계 enum 전체 시각화
    ├── config_demo.rs          # 8. Config 옵션 데모
    ├── serde_demo.rs           # 9. Event → JSON 직렬화
    └── batch_paths.rs          # 10. paths_mut 배치 API (add/remove/commit)
```

## 의존성

| 크레이트 | 버전 | 용도 |
|---------|------|------|
| `notify` | 8.2 | 핵심 파일 감시 (serde feature 포함) |
| `notify-debouncer-mini` | 0.6 | 단순 디바운서 |
| `notify-debouncer-full` | 0.7 | 고급 디바운서 (rename 추적) |
| `notify-types` | 2.0 | Event 타입 정의 (serde feature 포함) |
| `serde_json` | 1 | JSON 직렬화 |
| `chrono` | 0.4 | 타임스탬프 |
| `colored` | 2 | 터미널 색상 |
| `ctrlc` | 3 | Ctrl+C 처리 |

## 구현된 API 목록

### Watcher 종류

| Watcher | 데모 | 설명 |
|---------|------|------|
| `RecommendedWatcher` | basic_watcher | 플랫폼 최적 네이티브 감시 |
| `PollWatcher` | poll_watcher | 폴링 기반 (네트워크 FS 지원) |
| `PollWatcher` (manual) | poll_manual | `poll()` 직접 호출 |
| `PollWatcher` (initial scan) | poll_initial_scan | `with_initial_scan()`으로 기존 파일 발견 |

### 플랫폼별 백엔드

| OS | 백엔드 | WatcherKind |
|----|--------|-------------|
| Windows | ReadDirectoryChangesW | `ReadDirectoryChangesWatcher` |
| macOS | FSEvents (기본) / kqueue (선택) | `Fsevent` / `Kqueue` |
| Linux | inotify | `Inotify` |

### Config 옵션

| 옵션 | 기본값 | 설명 |
|------|--------|------|
| `with_poll_interval(Duration)` | 30초 | PollWatcher 스캔 주기 |
| `with_manual_polling()` | false | 자동 폴링 비활성화, `poll()` 직접 호출 |
| `with_compare_contents(bool)` | false | 파일 내용 해싱으로 변경 감지 |
| `with_follow_symlinks(bool)` | true | 심볼릭 링크 따라가기 |

### EventKind 2단계 enum 전체

```
EventKind (1단계)            Sub-Kind (2단계)
─────────────────────────    ──────────────────────────────────
Any                          -
Access(AccessKind)           Any, Read, Open(AccessMode), Close(AccessMode), Other
Create(CreateKind)           Any, File, Folder, Other
Modify(ModifyKind)           Any, Data(DataChange), Metadata(MetadataKind),
                                 Name(RenameMode), Other
Remove(RemoveKind)           Any, File, Folder, Other
Other                        -

AccessMode:   Any, Execute, Read, Write, Other
DataChange:   Any, Size, Content, Other
MetadataKind: Any, AccessTime, WriteTime, Permissions, Ownership, Extended, Other
RenameMode:   Any, To, From, Both, Other
```

### Event 구조체

```rust
Event {
    kind: EventKind,
    paths: Vec<PathBuf>,
    attrs: EventAttributes {
        tracker: Option<usize>,    // rename 쌍 매칭 (Linux inotify만)
        flag: Option<Flag>,        // Rescan (이벤트 누락 경고)
        info: Option<String>,
        source: Option<String>,
        process_id: Option<u32>,
    }
}
```

### 기타 API

| API | 데모 | 설명 |
|-----|------|------|
| `Watcher::kind()` | basic_watcher | 현재 백엔드 확인 |
| `Watcher::configure()` | basic_watcher | 런타임 설정 변경 |
| `Watcher::paths_mut()` | batch_paths | 배치 경로 등록/해제 (add/remove/commit) |
| `Event::need_rescan()` | event_printer | 이벤트 누락 여부 확인 |
| Serde 직렬화 | serde_demo | Event → JSON 변환 |

---

## 소스코드 분석으로 밝혀진 사실들

### compare_contents의 해시 함수

`Config::with_compare_contents(true)` 설정 시 PollWatcher가 파일 내용을 해싱하여 변경을 감지한다.

- **해시 함수**: Rust 표준 라이브러리의 `SipHash` (`std::collections::hash_map::RandomState`)
- **출력**: `u64` (64비트)
- **버퍼**: 512바이트 청크 단위로 읽기
- **비교 순서**: mtime 먼저 비교 → 같으면 hash 비교
- 암호학적 해시가 아닌 성능 우선 해시
- 해시값은 내부 `PathData` 구조체에만 저장되며, **사용자에게 노출되지 않는다**
- 소스에 `TODO: May allow user setup their custom BuildHasher`라는 주석이 있어 향후 커스텀 해셔 지원 가능성

```rust
// notify 8.2.0 poll.rs 내부
fn get_content_hash(build_hasher: &RandomState, path: &Path) -> io::Result<u64> {
    let mut hasher = build_hasher.build_hasher();
    let mut file = File::open(path)?;
    let mut buf = [0; 512];
    loop {
        let n = match file.read(&mut buf) {
            Ok(0) => break,
            Ok(len) => len,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        hasher.write(&buf[..n]);
    }
    Ok(hasher.finish())
}
```

### PollWatcher의 느린 I/O 처리

PollWatcher는 느린 파일 시스템에 대한 보호 장치가 거의 없다.

- **타임아웃 없음**: `File::open()`과 `file.read()`에 타임아웃이 전혀 없어, 네트워크 FS에서 무한 대기 가능
- **순차 처리**: 파일을 하나씩 순서대로 해싱, 병렬 처리 없음
- **전체 스캔 블록**: 파일 1개가 느리면 나머지 모든 파일 스캔이 뒤로 밀림
- **폴링 주기 드리프트**: 스캔 시간을 `poll_interval`에서 빼는 로직이 TODO 상태
- **에러 처리**: 해시 실패 시 `.ok()`으로 조용히 무시 → `hash=None` → 거짓 변경 이벤트 가능

단, `compare_contents=false`(기본값)에서는 `stat()`만 호출하므로 대부분의 환경에서 문제없다.

### stat() 폴링의 실제 성능

`compare_contents=false`일 때 PollWatcher는 `stat()` (mtime + size)만 조회한다.

- OS가 파일 메타데이터를 적극적으로 캐싱 (NTFS MFT 캐시, inode 캐시)
- **첫 번째 스캔** (콜드 캐시): 느릴 수 있음
- **두 번째 스캔 이후** (웜 캐시): HDD에서도 메모리에서 응답, SSD와 큰 차이 없음
- `compare_contents=true`일 때만 HDD 성능 문제가 심각해짐 (파일 전체를 512바이트씩 읽으므로)

| 설정 | SSD 1,000개 | HDD 1,000개 |
|------|-------------|-------------|
| `compare_contents=false` | ~1-5ms | ~5-20ms (캐시 히트) |
| `compare_contents=true` | ~50-200ms | ~5-30초 |

---

## Debouncer 비교: Mini vs Full

### 이벤트 구조체

```rust
// Mini — 최소한의 정보
DebouncedEvent { path: PathBuf, kind: DebouncedEventKind }
// kind: Any | AnyContinuous

// Full — 원본 Event + 타임스탬프
DebouncedEvent { event: Event, time: Instant }
```

### 내부 저장 방식

| | Mini | Full |
|---|---|---|
| 저장 | `HashMap<Path, Timestamp>` | `HashMap<Path, VecDeque<Event>>` |
| 이벤트 상세 | 버림 (타이밍만 보존) | 전부 보존 |

### 핵심 차이

| 기능 | Mini | Full |
|------|------|------|
| 이벤트 구분 | `Any` / `AnyContinuous` (2종) | Create/Modify/Remove/Rename 전부 |
| rename 매칭 | 불가 | Tracker + FileId로 From/To 쌍 매칭 |
| Create 후 Modify 억제 | X | O (노이즈 제거) |
| 디렉토리 삭제 중복 제거 | X | O |
| 타임스탬프 | X | O (`Instant`) |
| 에러 타입 | `Err(Error)` | `Err(Vec<Error>)` |
| 런타임 watch/unwatch | X (내부 Watcher 직접 접근) | O (메서드 제공) |
| FileIdMap 캐싱 | X | O (Windows/macOS) |

### 선택 기준

- **Mini**: "뭔가 바뀌었는지만 알면 됨" — 핫리로드 트리거, 단순 감시
- **Full**: "무엇이 어떻게 바뀌었는지 알아야 함" — IDE, 파일 동기화, 빌드 시스템

---

## Rename 추적: 플랫폼별 메커니즘

### Tracker ID

Tracker는 **Linux inotify의 `cookie` 값**이다. 커널이 `rename()` syscall 시 양쪽 이벤트에 동일한 `u32` cookie를 부여한다.

| 플랫폼 | 백엔드 | Tracker 제공 | rename 이벤트 |
|--------|--------|:---:|---|
| Linux | inotify | O | From + To + Both (3개) |
| Windows | ReadDirectoryChangesW | **X** | From + To (2개, 연결 안 됨) |
| macOS (FSEvents) | FSEvents | **X** | `RenameMode::Any` (1개, 방향 불명) |
| macOS (kqueue) | kqueue | **X** | `RenameMode::Any` (1개, 새 경로 불명) |

**Windows와 macOS에서는 Tracker가 없으므로**, debouncer-full이 `file-id` 크레이트로 보완한다.

### file-id 크레이트의 FileId

```rust
pub enum FileId {
    Inode { device_id: u64, inode_number: u64 },           // macOS/Linux
    LowRes { volume_serial_number: u32, file_index: u64 }, // Windows (XP+)
    HighRes { volume_serial_number: u64, file_id: u128 },  // Windows (Vista+)
}
```

Windows에서 파일 ID 취득:
1. **1차**: `GetFileInformationByHandleEx(FileIdInfo)` → 128비트 ID (Vista+)
2. **Fallback**: `GetFileInformationByHandle` → 64비트 file_index (XP+)

### 파일시스템별 rename 추적 신뢰도

| 파일시스템 | 파일 ID | 안정성 | rename 추적 |
|-----------|---------|--------|------------|
| NTFS | 128비트 (MFT 레코드) | 파일 수명 동안 불변 | **신뢰 가능** |
| ReFS | 128비트 네이티브 | 안정 | **신뢰 가능** |
| FAT32 | 0이거나 디렉토리 위치 기반 | 이동 시 변경됨 | **불가** |
| exFAT | 비신뢰 | 불안정 | **불가** |
| macOS APFS/HFS+ | inode | 안정 | **신뢰 가능** |
| SMB/CIFS NAS | 서버 구현 의존 | 0이거나 비일관적 | **불가** |

### NAS에서의 위험: 거짓 매칭

NAS가 모든 파일에 file_id = 0을 반환하면, 관련 없는 파일들이 같은 rename으로 잘못 매칭될 수 있다.

```rust
// NAS에서 안전하게 사용하려면 NoCache를 명시적으로 지정
let debouncer = new_debouncer_opt(
    Duration::from_secs(1),
    None,
    callback,
    NoCache,  // file ID 매칭 비활성화
    Config::default(),
)?;
```

---

## 오피스 문서 / Atomic Write 지원

### 결론: 특별한 지원 없음

notify는 atomic write, 파일 락, 임시 파일 패턴에 대한 특별한 처리가 **전혀 없다**.
소스코드 전체에서 "atomic", "lock" (Mutex 제외), "office", "swap", "safe-save" 관련 코드는 존재하지 않는다.

### 오피스 앱의 저장 패턴과 실제 이벤트

```
Word 저장 시 notify가 보내는 이벤트:
  Create(Any)        — ~$document.docx (락 파일)
  Create(Any)        — ~DFA1234.tmp (임시 파일)
  Modify(Any)        — ~DFA1234.tmp
  Remove(Any)        — document.docx (원본 삭제)
  Modify(Name(From)) — ~DFA1234.tmp
  Modify(Name(To))   — document.docx (rename)
  ...
```

7~10개의 개별 이벤트가 쏟아지며, notify는 이를 "한 번의 저장"으로 합쳐주지 않는다.

### 파일 잠금 감지

불가능하다. `ReadDirectoryChangesW`는 "파일이 수정됨" 이벤트만 제공하며, "파일이 잠김/풀림"은 Windows API 자체의 한계로 지원하지 않는다.

### macOS에서의 파일 잠금

| | Windows | macOS |
|---|---|---|
| 잠금 방식 | 강제적 (mandatory) | 권고적 (advisory) |
| 동작 | OS가 다른 프로세스의 접근을 차단 | 앱이 자발적으로 존중 |

macOS에서 Office 앱은 `~$filename` 락 파일과 `fcntl()` advisory lock을 조합하여 협력적으로 동작한다.

### 임시 파일 필터링

앱마다 패턴이 전부 다르므로 블랙리스트는 비현실적이다.

| 앱 | 패턴 |
|----|------|
| MS Word/Excel | `~$filename.docx`, `~WRD1234.tmp` |
| LibreOffice | `.~lock.filename.docx#` |
| Vim | `.filename.swp` |
| JetBrains | `filename___jb_tmp___` |
| VSCode | 임시 파일 안 씀 (직접 쓰기) |

**화이트리스트 방식이 권장된다** — 관심 있는 확장자만 필터링.

---

## @parcel/watcher와의 비교

| 기능 | @parcel/watcher | notify |
|------|----------------|--------|
| 스냅샷/오프라인 감지 | O (핵심 기능) | X (with_initial_scan으로 부분 대체) |
| 이벤트 세분화 | 3종 (create/update/delete) | 20종+ (2단계 enum) |
| rename 추적 | delete+create로 분리 | From/To + tracker로 쌍 매칭 |
| debounce | X (직접 구현) | O (별도 크레이트: mini/full) |
| 네트워크 FS | brute-force 백엔드 | PollWatcher |
| Watchman 연동 | O | X |
| ignore 필터링 | O (네이티브 레벨) | X (직접 구현) |
| 이벤트 배치 | O (배열로 전달) | X (개별 이벤트, debouncer로 보완) |
| metadata 변경 감지 | X | O (permissions, ownership 등) |
| Access 이벤트 | X | O (Linux inotify 한정) |
| Serde 직렬화 | X | O (JSON 변환) |
| 배치 경로 관리 | X | O (paths_mut API) |

## 빌드 & 실행

```bash
cd notify-watcher
cargo build
cargo run
```

메뉴에서 1~10을 선택하여 각 데모를 실행한다.
대부분의 데모는 `./test-dir` 디렉토리를 감시하며, 없으면 자동 생성된다.
