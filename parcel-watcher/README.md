# @parcel/watcher 분석 및 프로덕션 래퍼

`@parcel/watcher` v2.5.x 기반으로 파일 감시 기능을 분석하고, 프로덕션에서 사용 가능한 래퍼 클래스(`FileWatcher`)를 구현한 프로젝트.

---

## 목차

- [핵심 API](#핵심-api)
- [이벤트 구조](#이벤트-구조)
- [이벤트 합치기 (Coalescing) 내부 동작](#이벤트-합치기-coalescing-내부-동작)
- [Rename 추적](#rename-추적)
- [플랫폼별 백엔드](#플랫폼별-백엔드)
- [Debounce](#debounce)
- [스냅샷 파일 포맷](#스냅샷-파일-포맷)
- [NAS / 네트워크 파일시스템 한계](#nas--네트워크-파일시스템-한계)
- [brute-force 백엔드](#brute-force-백엔드)
- [벤치마크 결과 (2만 파일 기준)](#벤치마크-결과-2만-파일-기준)
- [FileWatcher 프로덕션 클래스](#filewatcher-프로덕션-클래스)
- [파일 구조](#파일-구조)

---

## 핵심 API

`@parcel/watcher`는 3개의 주요 API를 제공한다.

### subscribe — 실시간 감시

```js
const sub = await watcher.subscribe(dir, (err, events) => {
  console.log(events);
}, {
  ignore: ['**/node_modules', '**/*.log'],
  backend: 'windows', // 선택사항
});

await sub.unsubscribe();
```

- 디렉토리를 **재귀적으로** 감시
- 이벤트는 내부 debounce를 거쳐 **배치로 한 번에** 콜백 전달
- 같은 디렉토리에 **여러 구독** 가능 (내부적으로 watcher 인스턴스 공유)

### writeSnapshot — 디렉토리 상태 저장

```js
await watcher.writeSnapshot(dir, snapshotPath, { backend: 'brute-force' });
```

### getEventsSince — 스냅샷 이후 변경 조회

```js
const events = await watcher.getEventsSince(dir, snapshotPath, { backend: 'brute-force' });
```

- `writeSnapshot` + `getEventsSince` 조합으로 **프로그램이 꺼져있던 동안의 변경**도 감지 가능
- `@parcel/watcher`의 핵심 차별점

### 공통 옵션

| 옵션 | 타입 | 설명 |
|------|------|------|
| `ignore` | `string[]` | 절대경로, 상대경로, 글로브 패턴 (picomatch 호환) |
| `backend` | `string` | `"fs-events"`, `"watchman"`, `"inotify"`, `"kqueue"`, `"windows"`, `"brute-force"` |

---

## 이벤트 구조

```js
{
  type: "create" | "update" | "delete",  // 딱 3종류
  path: "/absolute/path/to/file"         // 절대 경로
}
```

Rust notify의 ~20종 이벤트와 대비되는 극도로 단순한 구조.

---

## 이벤트 합치기 (Coalescing) 내부 동작

C++ 소스(`src/Event.hh`)에서 확인한 실제 로직. 각 이벤트는 `isCreated`/`isDeleted` 두 boolean 플래그로 관리된다.

```cpp
// EventList::create()
if (event->isDeleted) {
  event->isDeleted = false;   // delete+create → update로 처리
} else {
  event->isCreated = true;
}

// EventList::remove()
event->isDeleted = true;

// EventList::update()
// isCreated=false, isDeleted=false → 자동으로 update

// getEvents() — 최종 필터
if (isCreated && isDeleted) → 이벤트 드롭 (생긴 적 없는 것처럼)
```

### Coalescing 진리표

같은 debounce 윈도우 안에서 같은 경로에 대해:

| 시퀀스 | isCreated | isDeleted | 최종 이벤트 |
|--------|-----------|-----------|------------|
| create만 | true | false | **create** |
| delete만 | false | true | **delete** |
| update만 | false | false | **update** |
| delete → create | false | false | **update** (Issue #72 수정) |
| create → delete | true | true | **드롭** (없던 일) |
| create → update | true | false | **create** |

`delete → create`가 `update`로 합쳐지는 건 VS Code에서 git의 `.git/HEAD` atomic write가 잘못 보고되던 [Issue #72](https://github.com/parcel-bundler/watcher/issues/72) 수정 결과.

---

## Rename 추적

**@parcel/watcher는 rename을 추적하지 않는다. 의도적으로 포기한 설계.**

### OS가 실제로 보내는 원시 이벤트

| 플랫폼 | 원시 이벤트 | rename 매칭 메커니즘 |
|--------|------------|---------------------|
| Windows | `FILE_ACTION_RENAMED_OLD_NAME` + `_NEW_NAME` | 연속 2개 이벤트 (99.9% 붙어서 옴) |
| macOS | `kFSEventStreamEventFlagItemRenamed` × 2 | 이벤트 ID가 정확히 1 차이 |
| Linux | `IN_MOVED_FROM` + `IN_MOVED_TO` | `cookie` 필드로 매칭 |

### @parcel/watcher의 처리

```cpp
// Windows 백엔드 실제 코드 (WindowsBackend.cc)
case FILE_ACTION_RENAMED_OLD_NAME:   // → remove()로 변환
case FILE_ACTION_RENAMED_NEW_NAME:   // → create()로 변환
```

OS가 rename 정보를 줘도 **의도적으로 버리고** `delete(old) + create(new)` 쌍으로 변환한다.

### rename vs 실제 삭제+생성 구분

**불가능하다.** 둘 다 `delete + create`로 나온다.

단, **같은 경로**에서 delete → create가 발생하면 (atomic write 패턴) coalescing에 의해 `update`로 합쳐진다. **다른 경로**면 별도 Event 객체이므로 합쳐지지 않고 `delete(A) + create(B)` 쌍으로 전달된다.

---

## 플랫폼별 백엔드

### 백엔드 선택 우선순위 (`Backend.cc` 소스 확인)

| 플랫폼 | 1순위 | 2순위 | fallback |
|--------|-------|-------|----------|
| macOS | FSEvents | — | BruteForce |
| Windows | ReadDirectoryChangesW | — | BruteForce |
| Linux | inotify | kqueue | BruteForce |
| BSD | kqueue | — | BruteForce |
| WASM | WasmBackend | — | BruteForce |
| 공통 (선택) | Watchman (설치 시) | — | — |

**BruteForceBackend는 `shared/` 디렉토리에 있고, 모든 플랫폼에서 항상 컴파일된다.**

### 백엔드별 특성

| | ReadDirectoryChangesW (Win) | FSEvents (macOS) | inotify (Linux) |
|---|---|---|---|
| 동작 방식 | 커널 실시간 이벤트 | 데몬이 로그를 디스크에 기록 | 커널 실시간 이벤트 |
| 프로그램 종료 후 | 이벤트 유실 | **로그에 남아있음** | 이벤트 유실 |
| 과거 조회 | brute-force 필요 | UUID로 네이티브 조회 | brute-force 필요 |
| FD 사용 | 루트 1개 핸들 | 스트림 1개 | **디렉토리당 1개** (주의) |
| 재귀 감시 | 내장 | 내장 | 수동 등록 필요 |

macOS의 FSEvents는 원래 **Time Machine 백업용**으로 설계되어 모든 볼륨의 이벤트를 지속적으로 로그에 기록한다. 그래서 스냅샷에 UUID 하나만 저장하면 되고, 과거 조회가 밀리초 단위로 가능하다.

---

## Debounce

`Debounce.cc` 소스에서 확인한 내부 동작:

```
이벤트 발생 → MIN_WAIT_TIME 동안 추가 이벤트 대기
              ├─ 추가 이벤트 옴 → 타이머 리셋, 계속 대기
              └─ 조용함 → 모은 이벤트 한번에 콜백 전달

              단, MAX_WAIT_TIME 초과하면 강제 전달 (무한 대기 방지)
```

| | @parcel/watcher | Rust notify (debouncer) |
|---|---|---|
| debounce 존재 | 내부 탑재 | 별도 크레이트 |
| 사용자 설정 가능 | **불가** (타이밍 고정) | `Duration` 지정 가능 |
| API 노출 | 없음 | `new_debouncer(Duration::from_secs(2))` |

사용자 지정 debounce가 필요하면 직접 구현해야 한다.

---

## 스냅샷 파일 포맷

직접 생성하여 분석한 결과, **일반 텍스트 파일**이다.

```
2                                          ← 파일 개수
83C:\...\a.txt134152509916752883 0         ← 경로길이 + 절대경로 + mtime + 크기
83C:\...\b.txt134152509916762901 0         ← 동일 구조
```

| 필드 | 설명 |
|------|------|
| 경로 길이 | 뒤따르는 경로 문자열의 바이트 수 |
| 절대 경로 | 파일의 전체 경로 |
| mtime | 마지막 수정 시각 (Windows FILETIME) |
| 크기 | 파일 크기 (bytes) |

- **영구 파일** — 프로세스가 죽어도 디스크에 남음 (오프라인 감지의 핵심)
- **자동 삭제 안 됨** — 직접 관리 필요
- **백엔드 무관 동일 포맷** (macOS FSEvents만 예외: UUID 하나만 저장)
- 2만 파일 기준 약 **2~3MB** (경로 길이에 비례)

### 스냅샷과 앱 강제종료

Electron 등에서 강제종료(작업관리자, 크래시, 정전) 시에는 cleanup 코드가 실행되지 않아 스냅샷을 찍을 수 없다. 해결책: **종료 시가 아니라 주기적으로 스냅샷을 저장**한다.

```
기존:    앱 시작 ──── 감시 중 ──── 종료 시 스냅샷 💀 (강제종료=유실)
올바름:  앱 시작 ── 스냅샷 ── 스냅샷 ── 스냅샷 ── 💀 (최대 N초 유실)
                    30초     30초     30초
```

---

## NAS / 네트워크 파일시스템 한계

### subscribe (실시간 감시)

| 플랫폼 | 네이티브 백엔드 | NAS에서? | 이유 |
|--------|----------------|---------|------|
| Linux | inotify | **동작 안 함** | 로컬 VFS 이벤트만 감지 |
| macOS | FSEvents | **동작 안 함** | 로컬 볼륨 전용 |
| Windows | ReadDirectoryChangesW | **부분적** | SMB가 notification 지원하지만 불안정 |

**가장 위험한 동작**: NAS 경로에 `subscribe()`하면 **에러 없이 성공**하지만, 원격 변경을 **조용히 무시**한다.

### Watchman도 불가

Watchman은 네트워크 파일시스템을 [명시적으로 차단](https://github.com/facebook/watchman/issues/201)한다. NFS polling 요청에 대한 Facebook 메인테이너 답변:

> "polling solution with O(tree-size) and at the mercy of the network isn't top of our list"

**구현되지 않았고, 할 계획도 없다.**

### 근본 원인

NFS/SMB 프로토콜 자체에 change notification 스펙이 없다. 서버 → 클라이언트 방향의 "파일 바뀌었다" 알림 메커니즘이 프로토콜 레벨에 존재하지 않아, 클라이언트 측 어떤 라이브러리도 네트워크 너머 변경을 감지할 수 없다.

### 네트워크 경로 자동 감지

native watcher가 동작하지 않는 경로를 `subscribe()` 전에 감지할 수 있다.

| 체크 | 감지 대상 | 방법 | 비용 |
|------|----------|------|------|
| UNC 경로 | `\\server\share` | `path.startsWith("\\\\")` | 0 |
| 매핑 드라이브 (Win) | `Z:\` 네트워크 드라이브 | `DriveInfo.DriveType === "Network"` | PowerShell 1회 |
| 네트워크 FS (macOS/Linux) | nfs, cifs, smbfs | `df -T` 출력에서 FS 타입 확인 | 프로세스 1회 |

---

## brute-force 백엔드

### subscribe vs 쿼리

| | subscribe (실시간) | getEventsSince (쿼리) |
|---|---|---|
| brute-force | **불가** (전 플랫폼) | **가능** (전 플랫폼, macOS 포함) |

README에는 macOS에서 brute-force가 빠져있지만, **실제 소스(`Backend.cc`)를 확인하면 모든 플랫폼에서 fallback으로 포함**된다. macOS에서도 `fts`는 BSD 함수라 사용 가능.

### FD(핸들) 사용

| 백엔드 | 동시 열림 수 |
|--------|-------------|
| brute-force (Linux) | **O(디렉토리 깊이)** — 깊이우선 탐색, 지나간 건 닫음 |
| brute-force (Windows) | 디렉토리 하나당 핸들 1개, 순차 처리 |
| inotify (Linux) | **O(전체 디렉토리 수)** — FD 고갈 주의 |
| ReadDirectoryChangesW | 1개 |
| FSEvents | 1개 |

brute-force는 스캔 중에도 트리를 깊이우선으로 내려가면서 지나간 디렉토리는 닫기 때문에, 디렉토리가 10만 개여도 동시에 열리는 FD는 트리 깊이(수십 개) 수준.

---

## 벤치마크 결과 (2만 파일 기준)

`benchmark.mjs`로 30초간 측정. `visualize.py`로 그래프 생성.

### Native Subscribe vs Brute-force Polling (5초 간격)

| 항목 | Native | Brute-force |
|------|--------|-------------|
| 평균 CPU | ~0% (유휴 대기) | 낮음 (스캔 시 순간 스파이크) |
| 피크 CPU | ~1% | **~30%** (스캔 순간) |
| RSS 메모리 | ~49MB | ~47MB |
| V8 Heap | 5~6MB | 5~6MB |
| OS 핸들 수 | ~237 | ~234 |
| 감지 지연 | 수~수십ms | 최대 polling 간격 |

**결론**: 메모리와 핸들은 거의 동일. CPU 피크만 차이. 2만 파일 수준에서 brute-force polling은 충분히 실용적이나, 로컬에서 굳이 쓸 이유는 없음.

---

## Settle 로직 — 파일 쓰기 완료 확인

Office 등 대용량 파일의 atomic save 패턴:

```
1. ~$temp.docx 생성 (임시 파일에 쓰기)
2. document.docx 삭제
3. ~$temp.docx → document.docx rename
```

이벤트를 즉시 처리하면 불완전한 파일을 읽게 된다. **mtime + size가 안정될 때까지 대기** 후 이벤트를 발행하는 settle 패턴이 필요하다.

```
poll 1: a.docx mtime=100 → 변경 감지, 처리 보류
poll 2: a.docx mtime=100 → 동일 → 안정됨, 처리
poll 2: a.docx mtime=200 → 또 변경 → 보류
poll 3: a.docx mtime=200 → 동일 → 안정됨, 처리
```

이 패턴은 native/polling 모드 모두에 적용해야 한다.

---

## FileWatcher 프로덕션 클래스

`FileWatcher.mjs` — 위 분석을 바탕으로 구현한 프로덕션 래퍼.

### 사용법

```js
import { FileWatcher } from "./FileWatcher.mjs";

const fw = new FileWatcher("C:\\docs", {
  mode: "auto",              // "auto" | "native" | "polling"
  pollingInterval: 5000,     // polling 주기 (ms)
  snapshotInterval: 30000,   // 주기적 스냅샷 (ms)
  snapshotPath: "./snap",    // 스냅샷 저장 위치
  ignore: ["**/*.tmp"],      // ignore 패턴
  settleTimeout: 1500,       // settle 대기 (ms)
  settleCheckInterval: 500,  // settle 체크 주기 (ms)
});

fw.on("events", (events) => { /* settled 완료된 이벤트 */ });
fw.on("offline-events", (events) => { /* 앱 꺼진 동안 변경된 것 */ });
fw.on("mode-change", (mode, info) => { /* 모드 전환 알림 */ });
fw.on("error", (err) => { /* 에러 */ });
fw.on("ready", (mode) => { /* 감시 시작됨 */ });

await fw.start();
```

### 런타임 제어

```js
await fw.switchMode("polling");       // 모드 전환
fw.setPollingInterval(10000);         // polling 주기 변경
fw.getStatus();                       // 상태 조회
await fw.stop();                      // 종료 (마지막 스냅샷 저장)
```

### 동작 흐름

```
start()
  ├─ 디렉토리 접근 확인
  ├─ 모드 결정 (auto → 네트워크 경로 감지)
  │   ├─ 로컬 → native
  │   └─ 네트워크 → polling
  ├─ 오프라인 변경 복구 (이전 스냅샷 대비)
  │   └─ emit("offline-events", [...])
  ├─ 감시 시작 (native subscribe 또는 polling loop)
  ├─ 주기적 스냅샷 저장 시작 (크래시 대비)
  └─ emit("ready", mode)

이벤트 수신 시
  ├─ delete → 즉시 emit("events", [...])
  └─ create/update → settle 확인 (mtime+size 안정 대기)
       ├─ 안정됨 → emit("events", [...])
       └─ 파일 사라짐 (atomic save 중간) → 재시도 후 판단

stop()
  ├─ 구독/타이머 정리
  ├─ settle 대기 중인 것 정리
  └─ 마지막 스냅샷 저장
```

### 검증된 기능

| 기능 | 테스트 결과 |
|------|------------|
| auto 모드 (로컬 → native) | DriveType: Fixed 감지, native 선택 |
| ignore 필터링 (`*.tmp`) | 이벤트 안 옴 |
| settle 감지 | 쓰기 완료 후 이벤트 발행 |
| 삭제 이벤트 즉시 발행 | settle 없이 바로 전달 |
| 오프라인 변경 감지 | 꺼진 동안 생성된 파일 감지 |
| 런타임 모드 전환 | native ↔ polling 전환 후 양쪽 다 이벤트 수신 |
| UNC 경로 감지 | `\\server\share` → 네트워크 판정 |
| DriveType 감지 | `C:\` → Fixed, 네트워크 드라이브 → Network |

---

## 파일 구조

```
parcel-watcher/
├── FileWatcher.mjs          # 프로덕션 래퍼 클래스
├── index.mjs                # @parcel/watcher API 10가지 기능 데모
├── benchmark.mjs            # native vs brute-force 벤치마크 (CPU/메모리/핸들)
├── visualize.py             # 벤치마크 결과 시각화 (matplotlib)
├── test-filewatcher.mjs     # FileWatcher 클래스 통합 테스트
├── test-detect-nas.mjs      # 네트워크 경로 감지 테스트
├── test-nas-behavior.mjs    # NAS 경로 subscribe 동작 테스트
├── test-snapshot.mjs        # 스냅샷 파일 포맷 분석
├── test-handles.mjs         # OS 핸들 수 측정 방법 테스트
├── benchmark-results/       # 벤치마크 CSV + 그래프
│   ├── native.csv
│   ├── brute-force.csv
│   └── benchmark-chart.png
├── package.json
└── pyproject.toml           # Python 의존성 (matplotlib)
```
