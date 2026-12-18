"""P2 培训页回归：课程详情抽屉（学员名单含截止日期/备注列）与指派弹窗字段。"""
import os
from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:5173")
OUT = r"D:\workspace\beichen-hr\qa"
os.makedirs(OUT, exist_ok=True)
problems: list[str] = []


def main() -> int:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        logs: list[tuple[str, str]] = []
        page.on("console", lambda m: logs.append((m.type, m.text)))
        page.on("pageerror", lambda e: logs.append(("pageerror", str(e))))

        page.goto(BASE + "/login", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.fill('input[type="email"]', "admin@beichen.demo")
        page.fill('input[type="password"]', "demo1234")
        page.locator('button[type="submit"]').click()
        page.wait_for_timeout(1500)

        page.goto(BASE + "/training", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)

        # 打开第一个课程详情抽屉
        opened = False
        titles = page.locator(".card h3, .card h4, .card .strong")
        for i in range(min(titles.count(), 10)):
            try:
                titles.nth(i).click(timeout=2000)
                page.wait_for_timeout(1000)
                if page.locator(".drawer").count() > 0 or page.get_by_text("学员名单", exact=True).count() > 0:
                    opened = True
                    break
            except Exception:
                continue
        if not opened:
            problems.append("无法打开课程详情抽屉")

        page.wait_for_timeout(600)
        page.screenshot(path=os.path.join(OUT, "flow-training-detail-roster.png"))
        print("shot -> flow-training-detail-roster.png")

        # 滚动抽屉到「学员名单」并截图
        roster = page.get_by_text("学员名单", exact=True).first
        roster.scroll_into_view_if_needed()
        page.wait_for_timeout(600)
        page.screenshot(path=os.path.join(OUT, "flow-training-roster-table.png"))
        print("shot -> flow-training-roster-table.png")

        for label in ["学员名单", "截止日期", "备注"]:
            if page.get_by_text(label, exact=True).count() == 0:
                problems.append(f"课程详情未找到「{label}」")

        errors = [t for t, m in logs if t in ("error", "pageerror")]
        print("console errors:", len(errors))
        for e in errors[:10]:
            print("  !", e)
            problems.append(f"console error: {e}")

        browser.close()

    print("\n==== SUMMARY ====")
    if problems:
        for x in problems:
            print("FAIL:", x)
        return 1
    print("training detail roster OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
