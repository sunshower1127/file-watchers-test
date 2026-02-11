import watcher from "@parcel/watcher";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve("./snap-test");
const SNAP = path.resolve("./test.snap");

// 테스트 디렉토리 준비
await fs.rm(ROOT, { recursive: true, force: true });
await fs.mkdir(ROOT, { recursive: true });
await fs.writeFile(path.join(ROOT, "a.txt"), "hello");
await fs.writeFile(path.join(ROOT, "b.txt"), "world");

// 스냅샷 생성
const result = await watcher.writeSnapshot(ROOT, SNAP);
console.log("writeSnapshot 반환값:", result);

// 스냅샷 파일 분석
const stat = await fs.stat(SNAP);
console.log("\n파일 크기:", stat.size, "bytes");

const buf = await fs.readFile(SNAP);
console.log("Raw hex (첫 100바이트):");
console.log(buf.subarray(0, 100).toString("hex").match(/.{2}/g).join(" "));

console.log("\nUTF-8 시도:");
console.log(buf.toString("utf8").substring(0, 200));

console.log("\n바이너리인지 텍스트인지:");
let nonPrintable = 0;
for (const byte of buf.subarray(0, Math.min(200, buf.length))) {
  if (byte < 32 && byte !== 10 && byte !== 13 && byte !== 9) nonPrintable++;
}
console.log(nonPrintable > 10 ? "→ 바이너리 파일" : "→ 텍스트 파일");

// brute-force 스냅샷도 만들어서 비교
const SNAP_BF = path.resolve("./test-bf.snap");
await watcher.writeSnapshot(ROOT, SNAP_BF, { backend: "brute-force" });
const bufBF = await fs.readFile(SNAP_BF);
console.log("\n=== brute-force 스냅샷 ===");
console.log("파일 크기:", bufBF.length, "bytes");
console.log("Raw hex (첫 100바이트):");
console.log(bufBF.subarray(0, 100).toString("hex").match(/.{2}/g).join(" "));
console.log("UTF-8:", bufBF.toString("utf8").substring(0, 300));

// 정리
await fs.rm(ROOT, { recursive: true, force: true });
await fs.unlink(SNAP).catch(() => {});
await fs.unlink(SNAP_BF).catch(() => {});
