"""
@parcel/watcher 벤치마크 결과 시각화
native subscribe vs brute-force polling 의 CPU/메모리/핸들 비교 그래프
"""

import csv
import os
import matplotlib
matplotlib.use("Agg")  # GUI 없이 파일 저장만
import matplotlib.pyplot as plt
matplotlib.rcParams["font.family"] = "Malgun Gothic"  # 한글 폰트 (Windows)
matplotlib.rcParams["axes.unicode_minus"] = False

RESULTS_DIR = os.path.join(os.path.dirname(__file__), "benchmark-results")


def load_csv(filename: str) -> dict[str, list[float]]:
    filepath = os.path.join(RESULTS_DIR, filename)
    data: dict[str, list[float]] = {
        "time": [], "cpu": [], "rss": [],
        "heapUsed": [], "heapTotal": [], "external": [],
        "handles": [],
    }
    with open(filepath, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            for key in data:
                data[key].append(float(row[key]))
    return data


def main():
    native = load_csv("native.csv")
    brute = load_csv("brute-force.csv")

    fig, axes = plt.subplots(2, 3, figsize=(18, 9))
    fig.suptitle(
        "@parcel/watcher: Native Subscribe vs Brute-force Polling (20,000 files)",
        fontsize=14, fontweight="bold",
    )

    # ── 1. CPU 사용률 ────────────────────────────────────────
    ax = axes[0][0]
    ax.plot(native["time"], native["cpu"], label="Native", alpha=0.8, linewidth=1)
    ax.plot(brute["time"], brute["cpu"], label="Brute-force", alpha=0.8, linewidth=1)
    ax.set_title("CPU 사용률 (%)")
    ax.set_xlabel("시간 (초)")
    ax.set_ylabel("CPU %")
    ax.legend()
    ax.grid(True, alpha=0.3)
    ax.set_ylim(bottom=0)

    # ── 2. RSS 메모리 ────────────────────────────────────────
    ax = axes[0][1]
    ax.plot(native["time"], native["rss"], label="Native", alpha=0.8, linewidth=1)
    ax.plot(brute["time"], brute["rss"], label="Brute-force", alpha=0.8, linewidth=1)
    ax.set_title("RSS 메모리 (MB)")
    ax.set_xlabel("시간 (초)")
    ax.set_ylabel("MB")
    ax.legend()
    ax.grid(True, alpha=0.3)

    # ── 3. OS 핸들 수 ────────────────────────────────────────
    ax = axes[0][2]
    ax.plot(native["time"], native["handles"], label="Native", alpha=0.8, linewidth=1)
    ax.plot(brute["time"], brute["handles"], label="Brute-force", alpha=0.8, linewidth=1)
    ax.set_title("OS Handle Count")
    ax.set_xlabel("시간 (초)")
    ax.set_ylabel("핸들 수")
    ax.legend()
    ax.grid(True, alpha=0.3)

    # ── 4. Heap Used ─────────────────────────────────────────
    ax = axes[1][0]
    ax.plot(native["time"], native["heapUsed"], label="Native", alpha=0.8, linewidth=1)
    ax.plot(brute["time"], brute["heapUsed"], label="Brute-force", alpha=0.8, linewidth=1)
    ax.set_title("V8 Heap Used (MB)")
    ax.set_xlabel("시간 (초)")
    ax.set_ylabel("MB")
    ax.legend()
    ax.grid(True, alpha=0.3)

    # ── 5. 핸들 수 변화량 (delta) ─────────────────────────────
    ax = axes[1][1]
    native_delta = [0] + [b - a for a, b in zip(native["handles"][:-1], native["handles"][1:])]
    brute_delta = [0] + [b - a for a, b in zip(brute["handles"][:-1], brute["handles"][1:])]
    ax.bar(native["time"], native_delta, width=0.4, label="Native", alpha=0.6)
    ax.bar([t + 0.2 for t in brute["time"]], brute_delta, width=0.4, label="Brute-force", alpha=0.6)
    ax.set_title("핸들 변화량 (delta)")
    ax.set_xlabel("시간 (초)")
    ax.set_ylabel("변화량")
    ax.legend()
    ax.grid(True, alpha=0.3)
    ax.axhline(y=0, color="black", linewidth=0.5)

    # ── 6. 평균/피크 비교 바 차트 ─────────────────────────────
    ax = axes[1][2]

    avg_native_cpu = sum(native["cpu"]) / len(native["cpu"])
    avg_brute_cpu = sum(brute["cpu"]) / len(brute["cpu"])
    peak_native_cpu = max(native["cpu"])
    peak_brute_cpu = max(brute["cpu"])
    avg_native_handles = sum(native["handles"]) / len(native["handles"])
    avg_brute_handles = sum(brute["handles"]) / len(brute["handles"])
    peak_native_handles = max(native["handles"])
    peak_brute_handles = max(brute["handles"])

    categories = ["평균 CPU(%)", "피크 CPU(%)", "평균 핸들", "피크 핸들"]
    native_vals = [avg_native_cpu, peak_native_cpu, avg_native_handles, peak_native_handles]
    brute_vals = [avg_brute_cpu, peak_brute_cpu, avg_brute_handles, peak_brute_handles]

    x = range(len(categories))
    width = 0.35
    bars1 = ax.bar([i - width / 2 for i in x], native_vals, width, label="Native", alpha=0.8)
    bars2 = ax.bar([i + width / 2 for i in x], brute_vals, width, label="Brute-force", alpha=0.8)
    ax.set_title("평균/피크 비교")
    ax.set_xticks(list(x))
    ax.set_xticklabels(categories, fontsize=9)
    ax.legend()
    ax.grid(True, alpha=0.3, axis="y")

    for bar in bars1:
        h = bar.get_height()
        ax.annotate(f"{h:.0f}", xy=(bar.get_x() + bar.get_width() / 2, h),
                    ha="center", va="bottom", fontsize=8)
    for bar in bars2:
        h = bar.get_height()
        ax.annotate(f"{h:.0f}", xy=(bar.get_x() + bar.get_width() / 2, h),
                    ha="center", va="bottom", fontsize=8)

    plt.tight_layout()
    output_path = os.path.join(RESULTS_DIR, "benchmark-chart.png")
    plt.savefig(output_path, dpi=150, bbox_inches="tight")
    print(f"그래프 저장됨: {output_path}")


if __name__ == "__main__":
    main()
