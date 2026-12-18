"""Interactive QA: tabs, modals, detail drawers and role-based nav for the P2 pages."""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("QA_BASE", "http://127.0.0.1:5173")
OUT = r"D:\workspace\beichen-hr\qa"
os.makedirs(OUT, exist_ok=True)

problems: list[str] = []


def shot(page, name: str) -> None:
    page.wait_for_timeout(700)
    page.screenshot(path=os.path.join(OUT, f"flow-{name}.png"))
    print(f"  shot -> flow-{name}.png")


def click_text(page, text: str, index: int = 0) -> bool:
    loc = page.get_by_text(text, exact=True)
    if loc.count() <= index:
        print(f"  !! text not found: {text}")
        problems.append(f"text not found: {text}")
        return False
    loc.nth(index).click()
    return True


def login(page, email: str) -> None:
    page.goto(BASE + "/login", wait_until="domcontentloaded")
    page.wait_for_load_state("networkidle")
    page.fill('input[type="email"]', email)
    page.fill('input[type="password"]', "demo1234")
    page.locator('button[type="submit"]').click()
    page.wait_for_timeout(1500)
    page.wait_for_load_state("networkidle")


def main() -> int:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        logs: list[tuple[str, str]] = []
        page.on("console", lambda m: logs.append((m.type, m.text)))
        page.on("pageerror", lambda e: logs.append(("pageerror", str(e))))

        # ---------- admin: attendance flows ----------
        login(page, "admin@beichen.demo")
        print("\n[attendance] tabs")
        page.goto(BASE + "/attendance", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        click_text(page, "排班日历")
        shot(page, "attendance-schedule")
        # click a schedule cell (a small button inside the grid)
        cells = page.locator("table td button")
        if cells.count():
            cells.nth(0).click()
            shot(page, "attendance-cell-modal")
            page.keyboard.press("Escape")
        else:
            print("  !! no schedule cell buttons")
            problems.append("attendance schedule grid has no clickable cells")
        click_text(page, "请假与审批")
        shot(page, "attendance-leaves")
        click_text(page, "团队考勤")
        shot(page, "attendance-team")

        # ---------- performance flows ----------
        print("\n[performance] flows")
        page.goto(BASE + "/performance", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        click_text(page, "新建目标")
        shot(page, "performance-new-objective")
        page.keyboard.press("Escape")
        page.wait_for_timeout(400)
        click_text(page, "更新进度")
        shot(page, "performance-update-progress")
        page.keyboard.press("Escape")

        # ---------- training flows ----------
        print("\n[training] flows")
        page.goto(BASE + "/training", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        shot(page, "training-list")
        courses = page.locator(".card-panel, .course-card").filter(has_text="课程")
        if page.get_by_text("查看详情").count():
            page.get_by_text("查看详情").first.click()
            shot(page, "training-detail")
        else:
            print("  (no 查看详情 button; clicking first course title)")
            titles = page.locator("h3, .course-title, .panel-title")
            if titles.count():
                titles.first.click()
                shot(page, "training-detail")

        # ---------- payroll flows ----------
        print("\n[payroll] flows")
        page.goto(BASE + "/payroll", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        click_text(page, "我的工资条")
        shot(page, "payroll-my-payslip")
        page.goto(BASE + "/payroll", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(600)
        if page.get_by_text("核算本月薪资").count():
            page.get_by_text("核算本月薪资").first.click()
            shot(page, "payroll-calc-modal")
            page.keyboard.press("Escape")
        else:
            problems.append("payroll: 核算本月薪资 button missing")

        # ---------- employee role ----------
        print("\n[employee role]")
        page.evaluate("() => localStorage.clear()")
        login(page, "employee@beichen.demo")
        page.goto(BASE + "/dashboard", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        for label in ["我的工作台", "考勤中心", "薪酬管理", "绩效管理", "培训中心"]:
            cnt = page.get_by_text(label, exact=True).count()
            print(f"  nav '{label}': {cnt}")
            if cnt == 0:
                problems.append(f"employee role: nav missing {label}")
        for hidden in ["团队考勤", "招聘需求", "入职管理"]:
            cnt = page.get_by_text(hidden, exact=True).count()
            if cnt:
                print(f"  employee still sees '{hidden}' ({cnt})")
        shot(page, "employee-dashboard")
        page.goto(BASE + "/attendance", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        shot(page, "employee-attendance")
        page.goto(BASE + "/my", wait_until="domcontentloaded")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        shot(page, "employee-mywork")

        errs = [(t, m) for (t, m) in logs if t in ("error", "pageerror") and "favicon" not in m]
        if errs:
            print("\n!! console errors:")
            for t, m in errs[:15]:
                print("   ", t, m[:200])
            problems.append(f"{len(errs)} console error(s)")
        browser.close()

    print("\n==== SUMMARY ====")
    if problems:
        for pr in problems:
            print(" -", pr)
        return 1
    print("interaction flows OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
