# file-watchers-test

**Electron 앱에서 사용할 파일 감시 라이브러리를 선정하기 위한 비교 분석 프로젝트.**

두 가지 후보 라이브러리의 API를 전부 구현하고, 소스코드 레벨까지 파헤쳐서 내부 동작을 비교했다.

---

## 후보 라이브러리

| | @parcel/watcher | Rust notify |
|---|---|---|
| **언어** | C++ (N-API 바인딩) | Rust |
| **버전** | v2.5.x | v8.2.0 |
| **Electron 통합** | `npm install` (네이티브 애드온) | FFI 또는 sidecar 바이너리 |

---

## 비교 결과 요약

### 기능 비교

| 기능 | @parcel/watcher | Rust notify |
|------|----------------|-------------|
| **스냅샷/오프라인 감지** | O (핵심 기능) | X (with_initial_scan으로 부분 대체) |
| **이벤트 세분화** | 3종 (create/update/delete) | 20종+ (2단계 enum) |
| **rename 추적** | 의도적으로 포기 (delete+create) | From/To + tracker/FileId로 쌍 매칭 |
| **debounce** | 내장 (타이밍 고정, 설정 불가) | 별도 크레이트 (Duration 지정 가능) |
| **네트워크 FS** | brute-force 백엔드 | PollWatcher |
| **Watchman 연동** | O | X |
| **ignore 필터링** | O (네이티브 레벨, glob 지원) | X (직접 구현) |
| **이벤트 배치** | O (배열로 한 번에 전달) | X (개별 이벤트, debouncer로 보완) |
| **이벤트 합치기 (coalescing)** | O (C++ 레벨, 진리표 기반) | X (debouncer-full이 부분 대체) |
| **metadata 변경 감지** | X | O (permissions, ownership 등) |
| **Access 이벤트** | X | O (Linux inotify 한정) |
| **Serde 직렬화** | X | O (JSON 변환) |
| **배치 경로 관리** | X | O (paths_mut API) |

### 아키텍처 비교

| | @parcel/watcher | Rust notify |
|---|---|---|
| **이벤트 모델** | 배치 (배열로 한 번에) | 개별 (콜백당 1개) |
| **rename 처리** | delete+create로 단순화 | 플랫폼별로 다름 (Tracker, FileId, 또는 불가) |
| **debounce 제어** | 불가 (내부 고정) | Duration 자유 설정 |
| **coalescing** | 자동 (같은 경로 이벤트 병합) | debouncer-full 사용 시 부분적 |
| **스냅샷** | 파일로 저장 (mtime+size) | 없음 |
| **NAS 감지** | 없음 (조용히 실패) | 없음 (조용히 실패) |

### 플랫폼별 백엔드

| OS | @parcel/watcher | Rust notify |
|----|----------------|-------------|
| Windows | ReadDirectoryChangesW | ReadDirectoryChangesW |
| macOS | FSEvents | FSEvents (기본) / kqueue (선택) |
| Linux | inotify | inotify |
| 폴링 | brute-force (getEventsSince 전용) | PollWatcher (실시간 가능) |

### rename 추적 신뢰도

| 환경 | @parcel/watcher | Rust notify (debouncer-full) |
|------|----------------|------------------------------|
| **Windows NTFS** | delete+create (rename 포기) | FileId(128비트 MFT)로 매칭 — 신뢰 가능 |
| **macOS APFS** | delete+create (rename 포기) | FileId(inode)로 매칭 — 신뢰 가능 |
| **Linux** | delete+create (rename 포기) | Tracker(inotify cookie) — 커널 보장 |
| **NAS (SMB/CIFS)** | delete+create | FileId 불안정 — 거짓 매칭 위험 |
| **FAT32/exFAT** | delete+create | FileId 불안정 — 매칭 불가 |

---

## 소스코드 분석으로 밝혀진 주요 사실

### @parcel/watcher

- **이벤트 합치기**는 `isCreated`/`isDeleted` boolean 2개로 관리 (`Event.hh`)
- `delete → create` (atomic write)가 `update`로 합쳐지는 건 VS Code의 `.git/HEAD` 버그 수정 결과 ([Issue #72](https://github.com/parcel-bundler/watcher/issues/72))
- rename 정보를 OS가 줘도 **의도적으로 버리고** delete+create로 변환
- debounce 타이밍은 하드코딩, 사용자 설정 불가
- NAS에서 subscribe하면 **에러 없이 성공하지만 원격 변경을 조용히 무시**
- macOS FSEvents는 원래 Time Machine 백업용 — UUID 하나로 과거 조회 가능
- 스냅샷은 일반 텍스트 (경로+mtime+size), 2만 파일 기준 ~2-3MB

### Rust notify

- `compare_contents`의 해시 함수는 **SipHash** (Rust 표준 `RandomState`), 출력 `u64`
- 해시값은 내부 `PathData`에만 저장, 사용자에게 **노출되지 않음**
- PollWatcher는 느린 I/O에 **타임아웃/취소 메커니즘 없음** — 네트워크 FS에서 무한 대기 가능
- 폴링 주기 드리프트: 스캔 시간을 interval에서 빼는 로직이 **TODO 상태**
- `stat()` 폴링은 OS 캐싱 덕분에 HDD에서도 두 번째 스캔부터 빠름 (콜드 캐시만 느림)
- `compare_contents=true`일 때만 HDD 성능 문제 심각 (512바이트씩 전체 읽기)
- **Tracker ID는 Linux inotify에서만 제공** — Windows/macOS는 없음
- Windows/macOS에서 rename 매칭은 `file-id` 크레이트의 FileId에 의존
- NAS에서 FileId가 0 반환 시 **관련 없는 파일이 거짓 매칭**될 위험
- 오피스 문서의 atomic write, 파일 락, 임시 파일에 대한 특별 처리 **전혀 없음**

---

## 공통 한계

### 오피스 문서 / Atomic Write

**두 라이브러리 모두** 오피스 앱의 저장 패턴에 대한 특별 처리가 없다.

```
Word 저장 시:
  1. ~$document.docx 생성 (락 파일)
  2. 임시 파일에 내용 쓰기
  3. 원본 삭제
  4. 임시 파일 → 원본으로 rename
  → 7~10개 개별 이벤트가 발생
```

앱마다 임시 파일 패턴이 다르므로 블랙리스트는 비현실적:

| 앱 | 패턴 |
|----|------|
| MS Word/Excel | `~$filename.docx`, `~WRD1234.tmp` |
| LibreOffice | `.~lock.filename.docx#` |
| Vim | `.filename.swp` |
| JetBrains | `filename___jb_tmp___` |
| VSCode | 임시 파일 안 씀 (직접 쓰기) |

**권장: 화이트리스트 방식** — 관심 있는 확장자만 필터링.

### NAS / 네트워크 파일시스템

두 라이브러리 모두 NAS에서 네이티브 감시가 **불가능하거나 불안정**하다.
NFS/SMB 프로토콜 자체에 change notification 스펙이 없기 때문이다.

| | @parcel/watcher | Rust notify |
|---|---|---|
| NAS 감지 | 없음 (조용히 실패) | 없음 (조용히 실패) |
| 폴링 fallback | brute-force (getEventsSince만) | PollWatcher (실시간 가능) |
| 파일 ID 신뢰도 | 해당 없음 | NAS에서 불안정 |

### 파일 잠금

OS 수준의 파일 잠금 감지는 **어떤 file watcher 라이브러리도 지원하지 않는다**.
`ReadDirectoryChangesW`는 "파일이 잠김/풀림" 이벤트를 제공하지 않는다 — Windows API 자체의 한계.

---

## 제외된 후보군

### Python (watchdog 등)

- Electron 앱에서 **Python 바이너리를 번들링하기 어려움**
- `pyinstaller`/`cx_Freeze` 등으로 빌드해도 용량이 크고 배포 복잡
- Electron의 `asar` 패키징과 궁합이 안 맞음
- Node.js 네이티브 애드온이나 Rust sidecar 대비 이점 없음

### chokidar (Node.js)

- macOS에서 **FSEvents 대신 `fs.watchFile` (polling) 을 혼용**하는 구식 방식
- 대규모 디렉토리에서 **메모리 사용량이 높음** — 파일당 `fs.StatWatcher` 인스턴스 생성
- `@parcel/watcher`가 C++ 네이티브로 같은 일을 더 효율적으로 처리
- chokidar v4에서 개선 시도 중이나, 아직 안정화되지 않음

### Go (fsnotify 등)

- Go → Node.js/Electron 연동 시 **cgo 의존성 문제**
- cgo를 사용하면 크로스 컴파일이 복잡해짐 (각 플랫폼별 C 툴체인 필요)
- macOS에서 cgo + FSEvents 조합의 알려진 이슈들
- 순수 Go 구현인 `fsnotify`는 cgo 없지만, Electron과 통합하려면 결국 별도 프로세스 + IPC 필요
- Rust는 `neon`이나 `napi-rs`로 Node.js 네이티브 애드온을 직접 빌드할 수 있어 통합이 더 깔끔

---

## 프로젝트 구조

```
file-watchers-test/
├── README.md                   # 이 파일 (비교 분석 종합)
├── parcel-watcher/             # @parcel/watcher 분석 및 프로덕션 래퍼
│   ├── FileWatcher.mjs         # 프로덕션 래퍼 클래스
│   ├── index.mjs               # API 10가지 기능 데모
│   ├── benchmark.mjs           # native vs brute-force 벤치마크
│   ├── visualize.py            # 벤치마크 시각화
│   ├── test-filewatcher.mjs    # 통합 테스트
│   ├── test-detect-nas.mjs     # 네트워크 경로 감지 테스트
│   ├── test-nas-behavior.mjs   # NAS subscribe 동작 테스트
│   ├── test-snapshot.mjs       # 스냅샷 포맷 분석
│   ├── benchmark-results/      # 벤치마크 CSV + 그래프
│   ├── package.json
│   └── README.md
└── notify-watcher/             # Rust notify 종합 데모
    ├── Cargo.toml
    ├── src/
    │   ├── main.rs             # 메뉴 기반 진입점 (10가지 데모)
    │   ├── basic_watcher.rs    # RecommendedWatcher (네이티브)
    │   ├── poll_watcher.rs     # PollWatcher (폴링 + compare_contents)
    │   ├── poll_manual.rs      # PollWatcher 수동 폴링
    │   ├── poll_initial_scan.rs # PollWatcher 초기 스캔
    │   ├── debouncer_mini.rs   # Debouncer Mini
    │   ├── debouncer_full.rs   # Debouncer Full (rename 추적)
    │   ├── event_printer.rs    # EventKind 전체 시각화
    │   ├── config_demo.rs      # Config 옵션 데모
    │   ├── serde_demo.rs       # Serde 직렬화 데모
    │   └── batch_paths.rs      # paths_mut 배치 API
    └── README.md
```

## 실행 방법

### @parcel/watcher

```bash
cd parcel-watcher
npm install
node index.mjs           # API 데모
node test-filewatcher.mjs # 프로덕션 래퍼 테스트
node benchmark.mjs        # 벤치마크
```

### Rust notify

```bash
cd notify-watcher
cargo build
cargo run                 # 메뉴에서 1~10 선택
```
