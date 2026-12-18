# -*- coding: utf-8 -*-
"""P1 招聘/入职域打磨巡检：逐页截图 + 打开主要弹窗 + 收集 console/API 错误。

用法：BASE=http://127.0.0.1:3000 python scripts/qa_p1_polish.py
输出：qa/p1-<page>.png / qa/p1-<page>-modal.png，控制台打印每页的标题、按钮、错误。
"""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:3000")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa")
os.makedirs(OUT, exist_ok=True)

ROUTES = [
    ("requisitions", "/recruiting/requisitions", ["新建招聘需求", "新建需求", "新增需求", "创建需求"]),
    ("candidates", "/recruiting/candidates", ["新增候选人", "新建候选人", "添加候选人"]),
    ("pipeline", "/recruiting/pipeline", []),
    ("offers", "/recruiting/offers", ["新建 Offer", "新增 Offer", "创建 Offer"]),
    ("onboarding", "/onboarding", ["新建入职", "发起入职", "新增入职"]),
    ("approvals", "/approvals", []),
]


def click_first(page, labels):
    for label in labels:
        loc = page.get_by_role("button", name=label)
        if loc.count() == 0:
            continue
        try:
            loc.first.click(timeout=2500)
            page.wait_for_timeout(900)
            if page.locator(".modal, .drawer, [role=dialog]").count() > 0:
                return label
        except Exception:
            continue
    return None


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN")
    page = ctx.new_page()
    errors, bad = [], []
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    page.on(
        "response",
        lambda r: bad.append((r.status, r.request.method, r.url, r.text()[:200]))
        if "/api/" in r.url and r.status >= 400
        else None,
    )

    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=15000)
    page.wait_for_load_state("networkidle")

    problems = []
    for name, route, modal_labels in ROUTES:
        errors.clear()
        bad.clear()
        page.goto(BASE + route, wait_until="networkidle")
        page.wait_for_timeout(1000)
        heading = page.locator("h1, h2").all_inner_texts()[:3]
        buttons = [b.replace("\n", " ").strip() for b in page.locator("main button:visible, .page button:visible").all_inner_texts()[:16]]
        rows = page.locator("table tbody tr").count()
        cards = page.locator(".card, .stat, .panel").count()
        empties = page.locator("text=/暂无|没有数据|空状态|no data/i").all_inner_texts()[:3]
        print(f"\n== {name} {route}")
        print("   headings:", heading)
        print("   buttons:", buttons)
        print(f"   table rows={rows} cards={cards} empty-hints={empties}")
        if errors:
            problems.append(f"{name}: JS 错误 {errors[:3]}")
            print("   JS:", errors[:5])
        if bad:
            problems.append(f"{name}: HTTP 错误 {bad[:3]}")
            print("   HTTP:", bad[:5])
        page.screenshot(path=os.path.join(OUT, f"p1-{name}.png"), full_page=False)
        print("   shot -> qa/p1-%s.png" % name)

        if modal_labels:
            label = click_first(page, modal_labels)
            if label:
                page.screenshot(path=os.path.join(OUT, f"p1-{name}-modal.png"))
                print(f"   modal '{label}' opened -> qa/p1-{name}-modal.png")
            else:
                problems.append(f"{name}: 未能打开主弹窗 {modal_labels}")
                print("   modal FAILED:", modal_labels)

    print("\n==== SUMMARY ====")
    if problems:
        for x in problems:
            print(" -", x)
    else:
        print("P1 polish pass OK")
    browser.close()
    sys.exit(1 if problems else 0)
