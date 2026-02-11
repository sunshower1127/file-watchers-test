import { execSync } from "node:child_process";

const pid = process.pid;
console.log("PID:", pid);

// 방법 1: PowerShell (파일로 PID 전달)
try {
  const cmd = `powershell -NoProfile -Command "(Get-Process -Id ${pid}).HandleCount"`;
  const out = execSync(cmd, { encoding: "utf8", shell: true });
  console.log("PowerShell HandleCount:", out.trim());
} catch (e) {
  console.log("PowerShell 실패:", e.message);
}

// 방법 2: Node.js 내부 API
console.log("_getActiveHandles:", process._getActiveHandles().length);
console.log("_getActiveRequests:", process._getActiveRequests().length);

// 방법 3: tasklist
try {
  const out = execSync(`tasklist /FI "PID eq ${pid}" /V /FO CSV`, { encoding: "utf8", shell: true });
  console.log("tasklist:\n", out);
} catch (e) {
  console.log("tasklist 실패:", e.message);
}
