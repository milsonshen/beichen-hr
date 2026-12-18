"""QA sweep for the P2 pages: login, visit each route, scroll the inner container, capture console errors + screenshots."""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:5173")
OUT = r"D:\workspace\beichen-hr\qa"
os.makedirs(OUT, exist_ok=True)

ROUTES = [
    ("dashboard", "/dashboard"),
    ("my", "/my"),
    ("attendance", "/attendance"),
    ("payroll", "/payroll"),
    ("performance", "/performance"),
    ("training", "/training"),
]

IGNORED = ("favicon", "Download the React DevTools", "[vite] connect")


def scroll_shots(page, name: str) -> int:
    """Screenshot the viewport at several scroll offsets of main.page-scroll."""
    info = page.evaluate(
        """() => {
            const el = document.querySelector('main.page-scroll');
            if (!el) return { scrollHeight: 0, clientHeight: 0 };
            return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
        }"""
    )
    pages = max(1, -(-info["scrollHeight"] // max(1, info["clientHeight"])))
    for i in range(min(pages, 4)):
        page.evaluate(
            """(y) => { const el = document.querySelector('main.page-scroll'); if (el) el.scrollTop = y; }""",
            i * info["clientHeight"],
        )
        page.wait_for_timeout(400)
        suffix = "" if pages == 1 else f"-{i + 1}"
        page.screenshot(path=os.path.join(OUT, f"{name}{suffix}.png"))
    page.evaluate("""() => { const el = document.querySelector('main.page-scroll'); if (el) el.scrollTop = 0; }""")
    return pages


def main() -> int:
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        logs = []
        page.on("console", lambda m: logs.append((m.type, m.text)))
        page.on("pageerror", lambda e: logs.append(("pageerror", str(e))))

        page.goto(BASE + "/login", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.locator('button[type="submit"]').click()
        page.wait_for_timeout(1500)
        page.wait_for_load_state("networkidle")
        print("after login url:", page.url)

        for name, route in ROUTES:
            logs.clear()
            page.goto(BASE + route, wait_until="domcontentloaded")
            try:
                page.wait_for_load_state("networkidle", timeout=15000)
            except Exception as exc:  # noqa: BLE001
                problems.append(f"[{name}] networkidle timeout: {exc}")
            page.wait_for_timeout(1000)
            head = ""
            try:
                head = page.locator(".page-head h1, h1").first.inner_text().strip()
            except Exception:  # noqa: BLE001
                head = "<no h1>"
            body_len = len(page.locator("body").inner_text())
            errs = [
                (t, m) for (t, m) in logs
                if (t in ("error", "pageerror")) and not any(k in m for k in IGNORED)
            ]
            n = scroll_shots(page, name)
            print(f"\n=== {route} ===")
            print("  h1:", head.replace("\n", " ")[:80])
            print("  body chars:", body_len, "| viewport shots:", n)
            for t, m in errs:
                print("  ERR:", t, m[:300])
            if errs:
                problems.append(f"[{route}] {len(errs)} console error(s)")
            if body_len < 200:
                problems.append(f"[{route}] suspiciously empty body ({body_len} chars)")

        page.goto(BASE + "/dashboard", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        for label in ["我的工作台", "考勤中心", "薪酬管理", "绩效管理", "培训中心"]:
            cnt = page.get_by_text(label, exact=True).count()
            print(f"nav '{label}': {cnt}")
            if cnt == 0:
                problems.append(f"nav label missing: {label}")

        browser.close()

    print("\n==== SUMMARY ====")
    if problems:
        for pr in problems:
            print(" -", pr)
        return 1
    print("all pages loaded without console errors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
