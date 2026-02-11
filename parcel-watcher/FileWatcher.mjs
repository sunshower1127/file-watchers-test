/**
 * FileWatcher — @parcel/watcher 기반 프로덕션 파일 감시 클래스
 *
 * 기능:
 *   - 네트워크 경로 자동 감지 → native / polling 자동 선택
 *   - native 모드: OS 네이티브 watcher (ReadDirectoryChangesW, FSEvents, inotify)
 *   - polling 모드: brute-force 스냅샷 기반 주기적 스캔
 *   - 주기적 스냅샷 저장 (크래시 복구용)
 *   - 앱 시작 시 오프라인 변경 감지 (스냅샷 기반)
 *   - settle 감지: 파일 쓰기 완료 확인 후 이벤트 발행
 *   - 런타임 모드 전환 및 설정 변경
 *   - ignore 패턴 지원
 *
 * @example
 *   const watcher = new FileWatcher("C:\\docs", {
 *     ignore: ["**\/*.tmp", "node_modules"],
 *     snapshotPath: "./my-snapshot.dat",
 *   });
 *
 *   watcher.on("events", (events) => console.log(events));
 *   watcher.on("error", (err) => console.error(err));
 *   watcher.on("mode-change", (mode) => console.log("모드:", mode));
 *   watcher.on("ready", () => console.log("감시 시작"));
 *
 *   await watcher.start();
 */

import watcher from "@parcel/watcher";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { execSync } from "node:child_process";

// ─── 네트워크 경로 감지 ─────────────────────────────────────
function detectNetworkPath(dirPath) {
  const resolved = path.resolve(dirPath);

  // UNC 경로 (\\server\share)
  if (resolved.startsWith("\\\\")) {
    return { isNetwork: true, reason: "UNC path" };
  }

  // Windows: DriveType 체크
  if (process.platform === "win32") {
    try {
      const drive = resolved.slice(0, 2);
      const out = execSync(
        `powershell -NoProfile -Command "[System.IO.DriveInfo]::new('${drive}').DriveType"`,
        { encoding: "utf8", shell: true, timeout: 3000 }
      );
      const type = out.trim();
      if (type === "Network") {
        return { isNetwork: true, reason: `DriveType: ${type}` };
      }
      return { isNetwork: false, reason: `DriveType: ${type}` };
    } catch {
      return { isNetwork: false, reason: "DriveType check failed" };
    }
  }

  // macOS / Linux: mount 명령으로 FS 타입 확인
  try {
    const out = execSync(`df -T "${resolved}" 2>/dev/null || df "${resolved}"`, {
      encoding: "utf8",
      timeout: 3000,
    });
    const networkTypes = ["nfs", "cifs", "smb", "smbfs", "afpfs", "fuse"];
    const lower = out.toLowerCase();
    for (const t of networkTypes) {
      if (lower.includes(t)) {
        return { isNetwork: true, reason: `FS type contains: ${t}` };
      }
    }
    return { isNetwork: false, reason: "local filesystem" };
  } catch {
    return { isNetwork: false, reason: "FS check failed" };
  }
}

// ─── FileWatcher 클래스 ─────────────────────────────────────
export class FileWatcher extends EventEmitter {
  /**
   * @param {string} dir 감시할 디렉토리 경로
   * @param {object} [options]
   * @param {"auto"|"native"|"polling"} [options.mode="auto"] 감시 모드
   * @param {number} [options.pollingInterval=5000] polling 주기 (ms)
   * @param {number} [options.snapshotInterval=30000] 스냅샷 저장 주기 (ms)
   * @param {string} [options.snapshotPath] 스냅샷 파일 경로 (기본: dir 옆에 .watcher-snapshot)
   * @param {string[]} [options.ignore=[]] ignore 경로/글로브 패턴
   * @param {number} [options.settleTimeout=1500] settle 대기 시간 (ms)
   * @param {number} [options.settleCheckInterval=500] settle 체크 주기 (ms)
   */
  constructor(dir, options = {}) {
    super();
    this.dir = path.resolve(dir);
    this.mode = options.mode ?? "auto";
    this.pollingInterval = options.pollingInterval ?? 5000;
    this.snapshotInterval = options.snapshotInterval ?? 30000;
    this.snapshotPath =
      options.snapshotPath ?? path.join(this.dir, ".watcher-snapshot");
    this.ignore = options.ignore ?? [];
    this.settleTimeout = options.settleTimeout ?? 1500;
    this.settleCheckInterval = options.settleCheckInterval ?? 500;

    // 내부 상태
    this._activeMode = null; // 실제 동작 중인 모드
    this._subscription = null; // native 구독
    this._pollTimer = null; // polling 타이머
    this._snapshotTimer = null; // 스냅샷 저장 타이머
    this._running = false;
    this._settleMap = new Map(); // path → { mtime, timer }
    this._networkInfo = null;
  }

  // ─── 공개 API ───────────────────────────────────────────

  /** 감시 시작 */
  async start() {
    if (this._running) return;
    this._running = true;

    // 디렉토리 존재 확인
    try {
      await fs.access(this.dir);
    } catch {
      this._running = false;
      throw new Error(`디렉토리에 접근할 수 없습니다: ${this.dir}`);
    }

    // 모드 결정
    this._activeMode = this._resolveMode();
    this.emit("mode-change", this._activeMode, this._networkInfo);

    // 오프라인 변경 감지 (이전 스냅샷이 있으면)
    await this._recoverFromSnapshot();

    // 감시 시작
    if (this._activeMode === "native") {
      await this._startNative();
    } else {
      await this._startPolling();
    }

    // 주기적 스냅샷 저장 시작
    this._startSnapshotLoop();

    this.emit("ready", this._activeMode);
  }

  /** 감시 중지 */
  async stop() {
    if (!this._running) return;
    this._running = false;

    // 감시 중지
    if (this._subscription) {
      await this._subscription.unsubscribe();
      this._subscription = null;
    }
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._snapshotTimer) {
      clearInterval(this._snapshotTimer);
      this._snapshotTimer = null;
    }

    // settle 대기 중인 것들 정리
    for (const [, entry] of this._settleMap) {
      clearTimeout(entry.timer);
    }
    this._settleMap.clear();

    // 마지막 스냅샷 저장
    await this._saveSnapshot();
  }

  /** 런타임 모드 전환 */
  async switchMode(newMode) {
    if (!this._running) {
      this.mode = newMode;
      return;
    }

    // 현재 감시 중지 (스냅샷은 유지)
    if (this._subscription) {
      await this._subscription.unsubscribe();
      this._subscription = null;
    }
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }

    // 새 모드 결정
    this.mode = newMode;
    this._activeMode = this._resolveMode();
    this.emit("mode-change", this._activeMode, this._networkInfo);

    // 새 모드로 시작
    if (this._activeMode === "native") {
      await this._startNative();
    } else {
      await this._startPolling();
    }
  }

  /** polling 주기 변경 (런타임) */
  setPollingInterval(ms) {
    this.pollingInterval = ms;
    if (this._activeMode === "polling" && this._pollTimer) {
      clearInterval(this._pollTimer);
      this._startPollingLoop();
    }
  }

  /** 현재 상태 정보 */
  getStatus() {
    return {
      running: this._running,
      dir: this.dir,
      mode: this._activeMode,
      configuredMode: this.mode,
      networkInfo: this._networkInfo,
      pollingInterval: this.pollingInterval,
      snapshotPath: this.snapshotPath,
      pendingSettles: this._settleMap.size,
    };
  }

  /** 네트워크 경로 감지 (static 유틸리티) */
  static detectNetworkPath(dirPath) {
    return detectNetworkPath(dirPath);
  }

  // ─── 내부: 모드 결정 ────────────────────────────────────

  _resolveMode() {
    if (this.mode === "native") return "native";
    if (this.mode === "polling") return "polling";

    // auto: 네트워크 경로면 polling
    this._networkInfo = detectNetworkPath(this.dir);
    return this._networkInfo.isNetwork ? "polling" : "native";
  }

  // ─── 내부: Native 모드 ──────────────────────────────────

  async _startNative() {
    const opts = this.ignore.length > 0 ? { ignore: this.ignore } : undefined;

    this._subscription = await watcher.subscribe(
      this.dir,
      (err, events) => {
        if (err) {
          this.emit("error", err);
          return;
        }
        this._processEvents(events);
      },
      opts
    );
  }

  // ─── 내부: Polling 모드 ─────────────────────────────────

  async _startPolling() {
    const opts = {
      backend: "brute-force",
      ...(this.ignore.length > 0 ? { ignore: this.ignore } : {}),
    };

    // 초기 스냅샷이 없으면 생성
    try {
      await fs.access(this.snapshotPath);
    } catch {
      await watcher.writeSnapshot(this.dir, this.snapshotPath, opts);
    }

    this._startPollingLoop();
  }

  _startPollingLoop() {
    const opts = {
      backend: "brute-force",
      ...(this.ignore.length > 0 ? { ignore: this.ignore } : {}),
    };

    this._pollTimer = setInterval(async () => {
      if (!this._running) return;

      try {
        const events = await watcher.getEventsSince(
          this.dir,
          this.snapshotPath,
          opts
        );

        if (events.length > 0) {
          this._processEvents(events);
        }

        await watcher.writeSnapshot(this.dir, this.snapshotPath, opts);
      } catch (err) {
        this.emit("error", err);
      }
    }, this.pollingInterval);
  }

  // ─── 내부: 이벤트 처리 + Settle 감지 ───────────────────

  _processEvents(events) {
    for (const event of events) {
      if (event.type === "delete") {
        // 삭제 이벤트는 settle 불필요 → 즉시 발행
        this._cancelSettle(event.path);
        this.emit("events", [event]);
      } else {
        // create / update → settle 확인
        this._scheduleSettle(event);
      }
    }
  }

  _scheduleSettle(event) {
    // 이미 settle 대기 중이면 타이머 리셋
    this._cancelSettle(event.path);

    const check = async () => {
      try {
        const stat = await fs.stat(event.path);
        const entry = this._settleMap.get(event.path);
        if (!entry) return;

        if (stat.mtimeMs === entry.lastMtime && stat.size === entry.lastSize) {
          // mtime + size 안정 → settled
          this._settleMap.delete(event.path);
          this.emit("events", [event]);
        } else {
          // 아직 변경 중 → 다시 대기
          entry.lastMtime = stat.mtimeMs;
          entry.lastSize = stat.size;
          entry.timer = setTimeout(check, this.settleCheckInterval);
        }
      } catch {
        // 파일이 사라짐 (atomic save 중간 상태)
        // 조금 더 기다려보고, 그래도 없으면 delete로 전환
        const entry = this._settleMap.get(event.path);
        if (!entry) return;

        entry.retries = (entry.retries || 0) + 1;
        if (entry.retries > 3) {
          this._settleMap.delete(event.path);
          this.emit("events", [{ path: event.path, type: "delete" }]);
        } else {
          entry.timer = setTimeout(check, this.settleCheckInterval);
        }
      }
    };

    // 첫 mtime 기록
    fs.stat(event.path)
      .then((stat) => {
        this._settleMap.set(event.path, {
          lastMtime: stat.mtimeMs,
          lastSize: stat.size,
          retries: 0,
          timer: setTimeout(check, this.settleCheckInterval),
        });
      })
      .catch(() => {
        // stat 실패 → 그냥 즉시 발행
        this.emit("events", [event]);
      });
  }

  _cancelSettle(filePath) {
    const entry = this._settleMap.get(filePath);
    if (entry) {
      clearTimeout(entry.timer);
      this._settleMap.delete(filePath);
    }
  }

  // ─── 내부: 스냅샷 관리 ─────────────────────────────────

  async _saveSnapshot() {
    try {
      const opts = {
        backend: "brute-force",
        ...(this.ignore.length > 0 ? { ignore: this.ignore } : {}),
      };
      await watcher.writeSnapshot(this.dir, this.snapshotPath, opts);
    } catch (err) {
      this.emit("error", new Error(`스냅샷 저장 실패: ${err.message}`));
    }
  }

  _startSnapshotLoop() {
    this._snapshotTimer = setInterval(() => {
      this._saveSnapshot();
    }, this.snapshotInterval);
  }

  /** 앱 시작 시 오프라인 변경 복구 */
  async _recoverFromSnapshot() {
    try {
      await fs.access(this.snapshotPath);
    } catch {
      // 스냅샷 없음 (첫 실행) → 초기 스냅샷 생성
      await this._saveSnapshot();
      return;
    }

    try {
      const opts = {
        backend: "brute-force",
        ...(this.ignore.length > 0 ? { ignore: this.ignore } : {}),
      };
      const events = await watcher.getEventsSince(
        this.dir,
        this.snapshotPath,
        opts
      );

      if (events.length > 0) {
        this.emit("offline-events", events);
      }

      // 스냅샷 갱신
      await this._saveSnapshot();
    } catch (err) {
      this.emit(
        "error",
        new Error(`오프라인 변경 감지 실패: ${err.message}`)
      );
      // 실패해도 새 스냅샷으로 갱신
      await this._saveSnapshot();
    }
  }
}

export default FileWatcher;
