/**
 * @parcel/watcher 종합 데모
 *
 * 구현된 기능:
 *   1. subscribe          – 실시간 재귀 디렉토리 감시
 *   2. writeSnapshot      – 디렉토리 상태 스냅샷 저장
 *   3. getEventsSince     – 스냅샷 이후 변경 사항 조회 (오프라인 감지)
 *   4. ignore 필터링       – 경로/글로브 패턴으로 특정 파일·디렉토리 제외
 *   5. backend 선택        – 플랫폼별 백엔드 명시 지정
 *   6. 이벤트 합치기(coalescing) – create+update→create, create+delete→무시
 *   7. rename 추적         – delete + create 쌍으로 분리
 *   8. unsubscribe        – 구독 해제
 *   9. 다중 구독           – 같은 디렉토리에 여러 콜백 등록
 *  10. 에러 핸들링         – 콜백의 err 파라미터 처리
 */

import watcher from "@parcel/watcher";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// ─── 유틸리티 ───────────────────────────────────────────────
const ROOT = path.resolve("./test-playground");
const SNAPSHOT_PATH = path.resolve("./snapshot.txt");

const log = (tag, ...args) =>
  console.log(`\x1b[36m[${tag}]\x1b[0m`, ...args);

const separator = (title) =>
  console.log(`\n${"═".repeat(60)}\n  ${title}\n${"═".repeat(60)}`);

async function ensureCleanDir(dir) {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
}

function formatEvents(events) {
  return events
    .map((e) => `  ${e.type.padEnd(8)} ${path.relative(ROOT, e.path)}`)
    .join("\n");
}

// ─── 1. 기본 subscribe ──────────────────────────────────────
async function demo_subscribe() {
  separator("1. 기본 subscribe – 실시간 재귀 감시");
  await ensureCleanDir(ROOT);

  const subscription = await watcher.subscribe(ROOT, (err, events) => {
    if (err) {
      console.error("  에러:", err);
      return;
    }
    log("subscribe", `이벤트 ${events.length}개 수신:`);
    console.log(formatEvents(events));
  });

  log("subscribe", `감시 시작: ${ROOT}`);

  // 파일 생성
  await fs.writeFile(path.join(ROOT, "hello.txt"), "world");
  await sleep(500);

  // 파일 수정
  await fs.writeFile(path.join(ROOT, "hello.txt"), "world updated!");
  await sleep(500);

  // 파일 삭제
  await fs.unlink(path.join(ROOT, "hello.txt"));
  await sleep(500);

  await subscription.unsubscribe();
  log("subscribe", "구독 해제 완료");
}

// ─── 2. 하위 디렉토리 재귀 감시 ─────────────────────────────
async function demo_recursive() {
  separator("2. 하위 디렉토리 재귀 감시");
  await ensureCleanDir(ROOT);

  const subscription = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return console.error(err);
    log("recursive", `이벤트 ${events.length}개:`);
    console.log(formatEvents(events));
  });

  // 중첩 디렉토리 생성 후 파일 작성
  const nested = path.join(ROOT, "a", "b", "c");
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(nested, "deep.txt"), "깊은 파일");
  await sleep(500);

  await subscription.unsubscribe();
}

// ─── 3. writeSnapshot + getEventsSince (오프라인 감지) ───────
async function demo_snapshot() {
  separator("3. writeSnapshot + getEventsSince – 오프라인 변경 감지");
  await ensureCleanDir(ROOT);

  // 초기 파일 생성
  await fs.writeFile(path.join(ROOT, "before.txt"), "스냅샷 전 파일");
  await sleep(200);

  // 스냅샷 저장
  const snapshotResult = await watcher.writeSnapshot(ROOT, SNAPSHOT_PATH);
  log("snapshot", `스냅샷 저장됨: ${snapshotResult}`);

  // 스냅샷 이후 변경 (프로그램이 꺼져 있었다고 가정)
  await fs.writeFile(path.join(ROOT, "after.txt"), "스냅샷 후 새 파일");
  await fs.writeFile(path.join(ROOT, "before.txt"), "내용 수정됨");
  await fs.mkdir(path.join(ROOT, "new-dir"), { recursive: true });
  await fs.writeFile(path.join(ROOT, "new-dir", "nested.txt"), "중첩 파일");

  // 변경 사항 조회
  const events = await watcher.getEventsSince(ROOT, SNAPSHOT_PATH);
  log("getEventsSince", `스냅샷 이후 ${events.length}개 변경 감지:`);
  console.log(formatEvents(events));

  // 스냅샷 파일 정리
  await fs.unlink(SNAPSHOT_PATH).catch(() => {});
}

// ─── 4. ignore 필터링 (경로 + 글로브 패턴) ──────────────────
async function demo_ignore() {
  separator("4. ignore 필터링 – 경로 & 글로브 패턴");
  await ensureCleanDir(ROOT);

  // ignore할 디렉토리 사전 생성
  await fs.mkdir(path.join(ROOT, "node_modules"), { recursive: true });
  await fs.mkdir(path.join(ROOT, "dist"), { recursive: true });
  await fs.mkdir(path.join(ROOT, "src"), { recursive: true });

  const subscription = await watcher.subscribe(
    ROOT,
    (err, events) => {
      if (err) return console.error(err);
      log("ignore", `이벤트 ${events.length}개:`);
      console.log(formatEvents(events));
    },
    {
      ignore: [
        // 절대 경로로 디렉토리 무시
        path.join(ROOT, "node_modules"),
        // 상대 글로브 패턴으로 무시
        "**/*.log",
        // dist 디렉토리 무시
        "dist",
      ],
    }
  );

  log("ignore", "ignore 설정: node_modules(절대경로), **/*.log(글로브), dist(상대경로)");

  // 무시되어야 할 파일들
  await fs.writeFile(path.join(ROOT, "node_modules", "pkg.js"), "ignored");
  await fs.writeFile(path.join(ROOT, "dist", "bundle.js"), "ignored");
  await fs.writeFile(path.join(ROOT, "debug.log"), "ignored by glob");

  // 감지되어야 할 파일
  await fs.writeFile(path.join(ROOT, "src", "app.js"), "감지됨!");
  await sleep(500);

  await subscription.unsubscribe();
  log("ignore", "→ src/app.js만 이벤트가 발생해야 정상");
}

// ─── 5. backend 명시 선택 ───────────────────────────────────
async function demo_backend() {
  separator("5. backend 명시 선택");
  await ensureCleanDir(ROOT);

  // Windows에서는 'windows' 백엔드가 기본
  // 사용 가능한 백엔드: fs-events(macOS), watchman, inotify(Linux),
  //                     kqueue(BSD), windows, brute-force(쿼리전용)
  const platform = process.platform;
  let backendName;
  if (platform === "win32") backendName = "windows";
  else if (platform === "darwin") backendName = "fs-events";
  else backendName = "inotify";

  log("backend", `플랫폼: ${platform} → 백엔드: ${backendName}`);

  const subscription = await watcher.subscribe(
    ROOT,
    (err, events) => {
      if (err) return console.error(err);
      log("backend", `[${backendName}] 이벤트 ${events.length}개:`);
      console.log(formatEvents(events));
    },
    { backend: backendName }
  );

  await fs.writeFile(path.join(ROOT, "backend-test.txt"), "백엔드 테스트");
  await sleep(500);

  await subscription.unsubscribe();
}

// ─── 6. 이벤트 합치기(coalescing) 데모 ──────────────────────
async function demo_coalescing() {
  separator("6. 이벤트 합치기(coalescing) – 빠른 연속 변경");
  await ensureCleanDir(ROOT);

  const subscription = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return console.error(err);
    log("coalescing", `합쳐진 이벤트 ${events.length}개:`);
    console.log(formatEvents(events));
  });

  log("coalescing", "연속으로 10개 파일 생성+수정 (한 번에 배치됨)");

  // 빠른 연속 변경 → 이벤트가 합쳐져서 한 번에 전달
  for (let i = 0; i < 10; i++) {
    const filePath = path.join(ROOT, `batch-${i}.txt`);
    await fs.writeFile(filePath, `v1`);
    await fs.writeFile(filePath, `v2`); // create+update → create만 남음
  }
  await sleep(500);

  await subscription.unsubscribe();
}

// ─── 7. rename 추적 (delete + create) ───────────────────────
async function demo_rename() {
  separator("7. rename 추적 – delete + create 쌍");
  await ensureCleanDir(ROOT);

  await fs.writeFile(path.join(ROOT, "old-name.txt"), "rename 테스트");
  await sleep(300);

  const subscription = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return console.error(err);
    log("rename", `이벤트 ${events.length}개:`);
    console.log(formatEvents(events));
    log("rename", "→ old-name.txt=delete, new-name.txt=create 쌍이 예상됨");
  });

  // 파일 이름 변경
  await fs.rename(
    path.join(ROOT, "old-name.txt"),
    path.join(ROOT, "new-name.txt")
  );
  await sleep(500);

  await subscription.unsubscribe();
}

// ─── 8. 다중 구독 ──────────────────────────────────────────
async function demo_multiple_subscriptions() {
  separator("8. 다중 구독 – 같은 디렉토리에 여러 콜백");
  await ensureCleanDir(ROOT);

  const sub1 = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return console.error(err);
    log("구독A", `${events.length}개 이벤트 수신`);
  });

  const sub2 = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return console.error(err);
    log("구독B", `${events.length}개 이벤트 수신`);
  });

  log("multi", "2개의 독립 구독이 같은 디렉토리 감시 중");

  await fs.writeFile(path.join(ROOT, "multi.txt"), "양쪽 다 받아야 함");
  await sleep(500);

  // 개별 해제
  await sub1.unsubscribe();
  log("multi", "구독A 해제, 구독B만 남음");

  await fs.writeFile(path.join(ROOT, "multi2.txt"), "B만 받아야 함");
  await sleep(500);

  await sub2.unsubscribe();
  log("multi", "모든 구독 해제");
}

// ─── 9. snapshot + ignore 조합 ──────────────────────────────
async function demo_snapshot_with_ignore() {
  separator("9. snapshot + ignore 조합");
  await ensureCleanDir(ROOT);
  await fs.mkdir(path.join(ROOT, "cache"), { recursive: true });
  await fs.mkdir(path.join(ROOT, "src"), { recursive: true });

  const opts = {
    ignore: ["cache", "**/*.tmp"],
  };

  // 스냅샷 저장 (ignore 적용)
  await watcher.writeSnapshot(ROOT, SNAPSHOT_PATH, opts);
  log("snap+ignore", "스냅샷 저장 (cache, *.tmp 무시)");

  // 변경 발생
  await fs.writeFile(path.join(ROOT, "cache", "data.bin"), "무시됨");
  await fs.writeFile(path.join(ROOT, "src", "temp.tmp"), "무시됨");
  await fs.writeFile(path.join(ROOT, "src", "main.js"), "감지됨!");

  const events = await watcher.getEventsSince(ROOT, SNAPSHOT_PATH, opts);
  log("snap+ignore", `감지된 이벤트 ${events.length}개:`);
  console.log(formatEvents(events));
  log("snap+ignore", "→ src/main.js만 나와야 정상");

  await fs.unlink(SNAPSHOT_PATH).catch(() => {});
}

// ─── 10. 에러 핸들링 ────────────────────────────────────────
async function demo_error_handling() {
  separator("10. 에러 핸들링");

  // 존재하지 않는 디렉토리 감시 시도
  try {
    await watcher.subscribe("./nonexistent-dir-12345", (err, events) => {
      if (err) {
        log("error", `콜백 에러: ${err.message}`);
        return;
      }
    });
  } catch (err) {
    log("error", `subscribe 에러 캐치: ${err.message}`);
  }

  // 존재하지 않는 스냅샷으로 getEventsSince 시도
  try {
    await watcher.getEventsSince(ROOT, "./nonexistent-snapshot.txt");
  } catch (err) {
    log("error", `getEventsSince 에러 캐치: ${err.message}`);
  }

  // 잘못된 백엔드 지정
  try {
    await watcher.subscribe(
      ROOT,
      (err, events) => {},
      { backend: "invalid-backend" }
    );
  } catch (err) {
    log("error", `잘못된 백엔드 에러: ${err.message}`);
  }
}

// ─── 메인 실행 ──────────────────────────────────────────────
async function main() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║       @parcel/watcher 종합 기능 데모 (v2.5.x)       ║");
  console.log("╠══════════════════════════════════════════════════════╣");
  console.log("║  플랫폼별 백엔드:                                    ║");
  console.log("║    macOS   → FSEvents / kqueue                      ║");
  console.log("║    Linux   → inotify                                ║");
  console.log("║    Windows → ReadDirectoryChangesW                  ║");
  console.log("║    공통     → Watchman (설치 시) / brute-force(쿼리) ║");
  console.log("╚══════════════════════════════════════════════════════╝");
  console.log(`  현재 플랫폼: ${process.platform} / ${process.arch}`);
  console.log(`  Node.js: ${process.version}\n`);

  await demo_subscribe();
  await demo_recursive();
  await demo_snapshot();
  await demo_ignore();
  await demo_backend();
  await demo_coalescing();
  await demo_rename();
  await demo_multiple_subscriptions();
  await demo_snapshot_with_ignore();
  await demo_error_handling();

  // 정리
  await fs.rm(ROOT, { recursive: true, force: true }).catch(() => {});
  await fs.unlink(SNAPSHOT_PATH).catch(() => {});

  separator("모든 데모 완료!");
}

main().catch(console.error);
