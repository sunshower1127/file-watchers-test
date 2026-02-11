/**
 * @parcel/watcher 벤치마크
 * native subscribe vs brute-force polling 의 CPU/메모리 비교
 *
 * 1단계: 더미 파일 20,000개 생성
 * 2단계: native subscribe 모드로 30초간 측정
 * 3단계: brute-force polling 모드로 30초간 측정 (5초 간격)
 * 4단계: CSV로 결과 출력
 */

import watcher from "@parcel/watcher";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";

// ─── 설정 ───────────────────────────────────────────────────
const FILE_COUNT = 20_000;
const MEASURE_DURATION_SEC = 30;
const POLLING_INTERVAL_MS = 5_000;
const SAMPLE_INTERVAL_MS = 500; // CPU/메모리 샘플링 주기
const ROOT = path.resolve("./benchmark-playground");
const SNAPSHOT_PATH = path.resolve("./benchmark-snapshot.txt");
const OUTPUT_DIR = path.resolve("./benchmark-results");

// ─── 유틸리티 ───────────────────────────────────────────────
function getCpuPercent(startUsage, startTime) {
  const elapsed = process.hrtime.bigint() - startTime;
  const elapsedMs = Number(elapsed) / 1e6;
  const currentUsage = process.cpuUsage(startUsage);
  const totalCpuMs = (currentUsage.user + currentUsage.system) / 1000;
  return (totalCpuMs / elapsedMs) * 100;
}

function getHandleCount() {
  try {
    const pid = process.pid;
    const out = execSync(
      `powershell -NoProfile -Command "(Get-Process -Id ${pid}).HandleCount"`,
      { encoding: "utf8", shell: true, timeout: 3000 }
    );
    return parseInt(out.trim()) || 0;
  } catch {
    return -1;
  }
}

function getMemoryMB() {
  const mem = process.memoryUsage();
  return {
    rss: mem.rss / 1024 / 1024,
    heapUsed: mem.heapUsed / 1024 / 1024,
    heapTotal: mem.heapTotal / 1024 / 1024,
    external: mem.external / 1024 / 1024,
  };
}

async function createDummyFiles() {
  console.log(`더미 파일 ${FILE_COUNT.toLocaleString()}개 생성 중...`);
  await fs.rm(ROOT, { recursive: true, force: true });

  // 100개 디렉토리에 200개씩 분배
  const dirCount = 100;
  const filesPerDir = FILE_COUNT / dirCount;

  for (let d = 0; d < dirCount; d++) {
    const dirPath = path.join(ROOT, `dir-${String(d).padStart(3, "0")}`);
    await fs.mkdir(dirPath, { recursive: true });
    for (let f = 0; f < filesPerDir; f++) {
      const filePath = path.join(
        dirPath,
        `file-${String(f).padStart(4, "0")}.txt`
      );
      await fs.writeFile(filePath, `dummy content ${d}-${f}`);
    }
    if ((d + 1) % 10 === 0) {
      console.log(`  ${((d + 1) / dirCount * 100).toFixed(0)}% (${(d + 1) * filesPerDir}개)`);
    }
  }
  console.log(`완료: ${FILE_COUNT.toLocaleString()}개 파일 생성됨\n`);
}

// ─── 측정 루프 ──────────────────────────────────────────────
async function measureLoop(label, durationSec) {
  const samples = [];
  const startTime = process.hrtime.bigint();
  const cpuStart = process.cpuUsage();
  const endTime = startTime + BigInt(durationSec) * 1_000_000_000n;

  let prevCpuUsage = process.cpuUsage();
  let prevTime = process.hrtime.bigint();

  while (process.hrtime.bigint() < endTime) {
    await sleep(SAMPLE_INTERVAL_MS);

    const now = process.hrtime.bigint();
    const elapsedSec = Number(now - startTime) / 1e9;

    // 구간 CPU 사용률 (이전 샘플 대비)
    const cpuDelta = process.cpuUsage(prevCpuUsage);
    const timeDeltaMs = Number(now - prevTime) / 1e6;
    const cpuPercent = ((cpuDelta.user + cpuDelta.system) / 1000 / timeDeltaMs) * 100;

    const mem = getMemoryMB();
    const handles = getHandleCount();

    samples.push({
      time: elapsedSec.toFixed(2),
      cpu: cpuPercent.toFixed(2),
      rss: mem.rss.toFixed(2),
      heapUsed: mem.heapUsed.toFixed(2),
      heapTotal: mem.heapTotal.toFixed(2),
      external: mem.external.toFixed(2),
      handles: handles,
    });

    prevCpuUsage = process.cpuUsage();
    prevTime = process.hrtime.bigint();
  }

  return samples;
}

// ─── 파일 변경 시뮬레이션 ────────────────────────────────────
async function simulateChanges(durationSec) {
  // 2초마다 랜덤 파일 5개 수정
  const endTime = Date.now() + durationSec * 1000;
  let changeCount = 0;

  while (Date.now() < endTime) {
    await sleep(2000);
    for (let i = 0; i < 5; i++) {
      const d = Math.floor(Math.random() * 100);
      const f = Math.floor(Math.random() * 200);
      const filePath = path.join(
        ROOT,
        `dir-${String(d).padStart(3, "0")}`,
        `file-${String(f).padStart(4, "0")}.txt`
      );
      await fs.writeFile(filePath, `modified at ${Date.now()}`).catch(() => {});
      changeCount++;
    }
  }
  return changeCount;
}

// ─── 1. Native Subscribe 벤치마크 ───────────────────────────
async function benchNative() {
  console.log("═".repeat(50));
  console.log("  [1/2] Native Subscribe 모드 측정");
  console.log("═".repeat(50));

  let eventCount = 0;
  const subscription = await watcher.subscribe(ROOT, (err, events) => {
    if (err) return;
    eventCount += events.length;
  });

  console.log(`  ${MEASURE_DURATION_SEC}초간 측정 시작 (샘플링 ${SAMPLE_INTERVAL_MS}ms)...`);

  // 측정과 파일 변경을 동시에
  const [samples] = await Promise.all([
    measureLoop("native", MEASURE_DURATION_SEC),
    simulateChanges(MEASURE_DURATION_SEC),
  ]);

  await subscription.unsubscribe();
  console.log(`  감지된 이벤트: ${eventCount}개\n`);

  return samples;
}

// ─── 2. Brute-force Polling 벤치마크 ────────────────────────
async function benchBruteForce() {
  console.log("═".repeat(50));
  console.log("  [2/2] Brute-force Polling 모드 측정");
  console.log("═".repeat(50));

  // 초기 스냅샷
  await watcher.writeSnapshot(ROOT, SNAPSHOT_PATH, {
    backend: "brute-force",
  });

  let eventCount = 0;
  let pollCount = 0;

  // polling 루프 시작
  const pollInterval = setInterval(async () => {
    try {
      const events = await watcher.getEventsSince(ROOT, SNAPSHOT_PATH, {
        backend: "brute-force",
      });
      eventCount += events.length;
      pollCount++;
      await watcher.writeSnapshot(ROOT, SNAPSHOT_PATH, {
        backend: "brute-force",
      });
    } catch (e) {
      // ignore
    }
  }, POLLING_INTERVAL_MS);

  console.log(`  ${MEASURE_DURATION_SEC}초간 측정 시작 (polling ${POLLING_INTERVAL_MS}ms, 샘플링 ${SAMPLE_INTERVAL_MS}ms)...`);

  const [samples] = await Promise.all([
    measureLoop("brute-force", MEASURE_DURATION_SEC),
    simulateChanges(MEASURE_DURATION_SEC),
  ]);

  clearInterval(pollInterval);
  console.log(`  polling 횟수: ${pollCount}, 감지된 이벤트: ${eventCount}개\n`);

  // 정리
  await fs.unlink(SNAPSHOT_PATH).catch(() => {});

  return samples;
}

// ─── CSV 저장 ───────────────────────────────────────────────
function saveCsv(filename, samples) {
  const header = "time,cpu,rss,heapUsed,heapTotal,external,handles";
  const rows = samples.map(
    (s) => `${s.time},${s.cpu},${s.rss},${s.heapUsed},${s.heapTotal},${s.external},${s.handles}`
  );
  const csv = [header, ...rows].join("\n");
  writeFileSync(path.join(OUTPUT_DIR, filename), csv);
}

// ─── 메인 ───────────────────────────────────────────────────
async function main() {
  console.log("\n@parcel/watcher 벤치마크");
  console.log(`파일 수: ${FILE_COUNT.toLocaleString()}`);
  console.log(`측정 시간: ${MEASURE_DURATION_SEC}초 × 2\n`);

  // 준비
  mkdirSync(OUTPUT_DIR, { recursive: true });
  await createDummyFiles();

  // GC가 있으면 실행
  if (global.gc) global.gc();
  await sleep(2000);

  // 벤치마크 실행
  const nativeSamples = await benchNative();

  // 모드 전환 전 잠시 대기
  if (global.gc) global.gc();
  await sleep(3000);

  const bruteForceSamples = await benchBruteForce();

  // 결과 저장
  saveCsv("native.csv", nativeSamples);
  saveCsv("brute-force.csv", bruteForceSamples);

  console.log("═".repeat(50));
  console.log(`  결과 저장됨: ${OUTPUT_DIR}`);
  console.log("  → native.csv, brute-force.csv");
  console.log("═".repeat(50));

  // 정리
  await fs.rm(ROOT, { recursive: true, force: true }).catch(() => {});
}

main().catch(console.error);
