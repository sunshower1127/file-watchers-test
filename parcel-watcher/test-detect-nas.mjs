/**
 * 경로가 네트워크 파일시스템(NAS)인지 감지하는 방법 테스트
 */

import { execSync } from "node:child_process";
import path from "node:path";

// ─── 방법 1: UNC 경로 패턴 매칭 ────────────────────────────
function isUNCPath(p) {
  const resolved = path.resolve(p);
  return resolved.startsWith("\\\\");
}

// ─── 방법 2: Windows GetDriveType via PowerShell ────────────
function getDriveType(p) {
  try {
    const resolved = path.resolve(p);
    const drive = resolved.slice(0, 2); // "C:" 등
    const out = execSync(
      `powershell -NoProfile -Command "[System.IO.DriveInfo]::new('${drive}').DriveType"`,
      { encoding: "utf8", shell: true, timeout: 3000 }
    );
    return out.trim();
    // Fixed, Removable, Network, CDRom, Ram, Unknown, NoRootDirectory
  } catch (e) {
    return "Error: " + e.message;
  }
}

// ─── 방법 3: WMI로 매핑 드라이브 목록 조회 ──────────────────
function getNetworkDrives() {
  try {
    const out = execSync(
      `powershell -NoProfile -Command "Get-PSDrive -PSProvider FileSystem | Where-Object { $_.DisplayRoot -ne $null } | Select-Object Name, DisplayRoot | ConvertTo-Json"`,
      { encoding: "utf8", shell: true, timeout: 5000 }
    );
    return JSON.parse(out || "[]");
  } catch {
    return [];
  }
}

// ─── 방법 4: fsutil으로 볼륨 정보 (관리자 필요할 수 있음) ────
function getFsType(p) {
  try {
    const resolved = path.resolve(p);
    const drive = resolved.slice(0, 2);
    const out = execSync(
      `powershell -NoProfile -Command "[System.IO.DriveInfo]::new('${drive}') | Select-Object DriveType, DriveFormat, IsReady, TotalSize | ConvertTo-Json"`,
      { encoding: "utf8", shell: true, timeout: 3000 }
    );
    return JSON.parse(out);
  } catch (e) {
    return { error: e.message };
  }
}

// ─── 종합 판별 함수 ─────────────────────────────────────────
function isNetworkPath(p) {
  const resolved = path.resolve(p);

  // 1. UNC 경로 체크 (\\server\share)
  if (resolved.startsWith("\\\\")) return { isNetwork: true, reason: "UNC path" };

  // 2. 드라이브 타입 체크
  const driveType = getDriveType(resolved);
  if (driveType === "Network") return { isNetwork: true, reason: `Drive type: ${driveType}` };

  return { isNetwork: false, reason: `Drive type: ${driveType}` };
}

// ─── 테스트 ─────────────────────────────────────────────────
console.log("=== 네트워크 경로 감지 테스트 ===\n");

const testPaths = [
  "C:\\Users",
  "D:\\",
  "\\\\192.168.1.1\\share",
  "\\\\nas-server\\documents",
  ".",
];

for (const p of testPaths) {
  console.log(`경로: ${p}`);
  console.log(`  UNC 패턴: ${isUNCPath(p)}`);

  // 실제 존재하는 드라이브만 DriveType 체크
  if (!p.startsWith("\\\\")) {
    const driveType = getDriveType(p);
    console.log(`  DriveType: ${driveType}`);
    const fsInfo = getFsType(p);
    console.log(`  FS 정보:`, JSON.stringify(fsInfo));
  }

  const result = isNetworkPath(p);
  console.log(`  → 네트워크?: ${result.isNetwork} (${result.reason})`);
  console.log();
}

console.log("=== 현재 매핑된 네트워크 드라이브 ===");
const netDrives = getNetworkDrives();
console.log(JSON.stringify(netDrives, null, 2));
