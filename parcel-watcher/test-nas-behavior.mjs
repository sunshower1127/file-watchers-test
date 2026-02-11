/**
 * NAS 경로에 subscribe하면 어떤 일이 벌어지는지 시뮬레이션
 * (실제 NAS 없이도 동작 확인 가능한 부분만 테스트)
 *
 * 확인할 것:
 * 1. subscribe()가 에러를 던지는가?
 * 2. 콜백의 err 파라미터로 에러가 오는가?
 * 3. 아무 일도 안 일어나는가? (이벤트 무시)
 */

import watcher from "@parcel/watcher";
import path from "node:path";

// Windows에서 네이티브 백엔드 선택 로직 확인
console.log("=== @parcel/watcher NAS 동작 분석 ===\n");

// 1. 존재하지 않는 네트워크 경로로 subscribe 시도
console.log("[테스트 1] 존재하지 않는 UNC 경로 subscribe");
try {
  const sub = await watcher.subscribe(
    "\\\\nonexistent-nas\\share\\folder",
    (err, events) => {
      if (err) console.log("  콜백 에러:", err.message);
      else console.log("  이벤트:", events.length);
    }
  );
  console.log("  → subscribe 성공 (에러 없음!)");
  await sub.unsubscribe();
} catch (err) {
  console.log("  → subscribe 에러:", err.message);
}

// 2. 존재하지 않는 매핑 드라이브
console.log("\n[테스트 2] 존재하지 않는 매핑 드라이브 subscribe");
try {
  const sub = await watcher.subscribe(
    "Z:\\nonexistent-mapped-drive",
    (err, events) => {
      if (err) console.log("  콜백 에러:", err.message);
      else console.log("  이벤트:", events.length);
    }
  );
  console.log("  → subscribe 성공 (에러 없음!)");
  await sub.unsubscribe();
} catch (err) {
  console.log("  → subscribe 에러:", err.message);
}

// 3. brute-force로 같은 경로 시도
console.log("\n[테스트 3] 존재하지 않는 경로에 brute-force getEventsSince");
try {
  await watcher.getEventsSince(
    "\\\\nonexistent-nas\\share",
    "./test-snap.txt",
    { backend: "brute-force" }
  );
  console.log("  → getEventsSince 성공");
} catch (err) {
  console.log("  → getEventsSince 에러:", err.message);
}

console.log("\n=== 결론 ===");
console.log("subscribe()는 경로가 존재하지 않으면 에러를 던짐.");
console.log("실제 NAS 경로가 마운트/접근 가능하면 subscribe는 성공하지만,");
console.log("ReadDirectoryChangesW가 원격 변경을 감지 못할 수 있음 (silent miss).");
