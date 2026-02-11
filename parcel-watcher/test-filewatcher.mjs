/**
 * FileWatcher 클래스 테스트
 */

import { FileWatcher } from "./FileWatcher.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve("./fw-test-playground");
const SNAP = path.resolve("./fw-test.snap");

const log = (tag, ...args) =>
  console.log(`\x1b[36m[${tag}]\x1b[0m`, ...args);

const separator = (title) =>
  console.log(`\n${"═".repeat(50)}\n  ${title}\n${"═".repeat(50)}`);

// ─── 준비 ───────────────────────────────────────────────────
await fs.rm(ROOT, { recursive: true, force: true });
await fs.mkdir(ROOT, { recursive: true });
await fs.writeFile(path.join(ROOT, "existing.txt"), "이전부터 있던 파일");

// ─── 1. 기본 사용 (auto 모드) ───────────────────────────────
separator("1. 기본 사용 — auto 모드 (로컬 → native)");

const fw = new FileWatcher(ROOT, {
  snapshotPath: SNAP,
  ignore: ["**/*.tmp"],
  settleTimeout: 1500,
  settleCheckInterval: 300,
  snapshotInterval: 10000,
});

fw.on("ready", (mode) => log("ready", `감시 시작 (모드: ${mode})`));
fw.on("mode-change", (mode, info) => log("mode", `${mode}`, info));
fw.on("events", (events) => {
  for (const e of events) {
    log("event", `${e.type.padEnd(8)} ${path.relative(ROOT, e.path)}`);
  }
});
fw.on("offline-events", (events) => {
  log("offline", `오프라인 변경 ${events.length}개 감지:`);
  for (const e of events) {
    log("offline", `  ${e.type.padEnd(8)} ${path.relative(ROOT, e.path)}`);
  }
});
fw.on("error", (err) => log("error", err.message));

await fw.start();
log("status", JSON.stringify(fw.getStatus(), null, 2));

// 파일 생성
await sleep(500);
log("action", "파일 생성: hello.txt");
await fs.writeFile(path.join(ROOT, "hello.txt"), "안녕하세요");
await sleep(2500); // settle 대기

// 파일 수정
log("action", "파일 수정: hello.txt");
await fs.writeFile(path.join(ROOT, "hello.txt"), "수정됨!");
await sleep(2500);

// ignore 테스트
log("action", "파일 생성: temp.tmp (무시되어야 함)");
await fs.writeFile(path.join(ROOT, "temp.tmp"), "무시");
await sleep(2000);

// 파일 삭제
log("action", "파일 삭제: hello.txt");
await fs.unlink(path.join(ROOT, "hello.txt"));
await sleep(2000);

await fw.stop();
log("stop", "감시 중지 완료\n");

// ─── 2. 오프라인 감지 테스트 ─────────────────────────────────
separator("2. 오프라인 변경 감지");

// watcher 꺼진 상태에서 변경
log("action", "watcher 꺼진 상태에서 파일 2개 생성");
await fs.writeFile(path.join(ROOT, "offline1.txt"), "오프라인 생성1");
await fs.writeFile(path.join(ROOT, "offline2.txt"), "오프라인 생성2");
await sleep(500);

// 다시 시작 → offline-events 발생해야 함
const fw2 = new FileWatcher(ROOT, { snapshotPath: SNAP });
fw2.on("offline-events", (events) => {
  log("offline", `오프라인 변경 ${events.length}개 감지:`);
  for (const e of events) {
    log("offline", `  ${e.type.padEnd(8)} ${path.relative(ROOT, e.path)}`);
  }
});
fw2.on("ready", (mode) => log("ready", `감시 재시작 (모드: ${mode})`));

await fw2.start();
await sleep(1000);
await fw2.stop();

// ─── 3. 모드 전환 테스트 ─────────────────────────────────────
separator("3. 런타임 모드 전환 (native → polling → native)");

const fw3 = new FileWatcher(ROOT, {
  snapshotPath: SNAP,
  pollingInterval: 2000,
});
fw3.on("mode-change", (mode) => log("mode", `전환됨: ${mode}`));
fw3.on("events", (events) => {
  for (const e of events) {
    log("event", `${e.type.padEnd(8)} ${path.relative(ROOT, e.path)}`);
  }
});

await fw3.start();
log("status", `현재 모드: ${fw3.getStatus().mode}`);

// polling으로 전환
await fw3.switchMode("polling");
log("status", `전환 후: ${fw3.getStatus().mode}`);

await fs.writeFile(path.join(ROOT, "polling-test.txt"), "polling 모드 테스트");
await sleep(4000); // polling 주기 대기

// 다시 native로
await fw3.switchMode("native");
log("status", `전환 후: ${fw3.getStatus().mode}`);

await fs.writeFile(path.join(ROOT, "native-test.txt"), "native 모드 테스트");
await sleep(2500);

await fw3.stop();

// ─── 4. 네트워크 경로 감지 유틸리티 ──────────────────────────
separator("4. 네트워크 경로 감지 유틸리티");

const testPaths = ["C:\\Users", "\\\\192.168.1.1\\share", "."];
for (const p of testPaths) {
  const result = FileWatcher.detectNetworkPath(p);
  log("detect", `${p} → ${result.isNetwork ? "네트워크" : "로컬"} (${result.reason})`);
}

// ─── 정리 ───────────────────────────────────────────────────
separator("테스트 완료!");
await fs.rm(ROOT, { recursive: true, force: true }).catch(() => {});
await fs.unlink(SNAP).catch(() => {});
