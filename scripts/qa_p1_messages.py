# -*- coding: utf-8 -*-
"""P1 消息触达中心浏览器巡检：登录 → 侧边栏「消息中心」→ 统计卡片与表格 → 群发弹窗 → 发送 → toast。

用法：BASE=http://127.0.0.1:3124 python scripts/qa_p1_messages.py
输出：qa/p1-messages.png、qa/p1-messages-modal.png、qa/p1-messages-sent.png
"""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:3124")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa")
os.makedirs(OUT, exist_ok=True)

problems = []


def check(label, cond, extra=""):
    cond = bool(cond)
    print(("PASS  " if cond else "FAIL  ") + label + ((" :: " + str(extra)) if extra else ""))
    if not cond:
        problems.append(label)


def info(label, extra=""):
    print("INFO  " + label + ((" :: " + str(extra)) if extra else ""))


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN")
    page = ctx.new_page()
    errors, bad = [], []
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    page.on(
        "response",
        lambda r: bad.append((r.status, r.request.method, r.url))
        if "/api/" in r.url and r.status >= 400
        else None,
    )

    print("BASE =", BASE)
    # 1. 登录（演示账号已预填）
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=20000)
    page.wait_for_load_state("networkidle")
    check("登录并进入工作台", "/dashboard" in page.url, page.url)

    # 2. 侧边栏导航
    nav_msg = page.get_by_role("link", name="消息中心")
    check("侧边栏出现「消息中心」入口", nav_msg.count() > 0)
    nav_tags = page.get_by_role("link", name="标签与批量")
    check("侧边栏出现「标签与批量」入口", nav_tags.count() > 0)

    # 3. 打开消息中心
    errors.clear()
    bad.clear()
    page.goto(BASE + "/messages", wait_until="networkidle")
    page.wait_for_timeout(1200)
    headings = page.locator("h1, h2").all_inner_texts()[:3]
    check("面包屑/标题含「消息中心」", any("消息中心" in h for h in headings), str(headings))
    cards = page.locator(".stat-card").count()
    check("统计卡片渲染（渠道 4 + 状态 4）", cards >= 8, f"stat-card={cards}")
    rows = page.locator("table tbody tr").count()
    check("投递记录表格渲染（>0 行）", rows > 0, f"rows={rows}")
    check("筛选条渲染", page.locator(".filters").count() > 0)
    check("渠道徽标渲染（站内/邮件/短信/企微）",
          page.locator("table tbody .badge").count() > 0,
          f"badge={page.locator('table tbody .badge').count()}")
    page.screenshot(path=os.path.join(OUT, "p1-messages.png"), full_page=False)
    print("   shot -> qa/p1-messages.png")

    # 4. 群发弹窗
    btn = page.get_by_role("button", name="群发消息")
    check("存在「群发消息」按钮", btn.count() > 0)
    btn.first.click()
    page.wait_for_timeout(900)
    modal = page.locator(".modal")
    check("群发弹窗已打开", modal.count() > 0)
    if modal.count() > 0:
        m = modal.first
        selects = m.locator("select")
        check("弹窗含 3 个下拉（渠道/分类/目标类型）", selects.count() >= 3, f"selects={selects.count()}")
        selects.nth(0).select_option("email")
        selects.nth(1).select_option("offer")
        m.get_by_placeholder("例如：面试邀约 — 后端工程师").fill("QA 浏览器巡检 · Offer 通知")
        m.locator("textarea").fill("这是 P1 消息中心浏览器巡检自动发送的邮件消息内容。")
        m.locator("input[type=checkbox]").first.check()
        m.get_by_placeholder("搜索姓名或说明").fill("")
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(OUT, "p1-messages-modal.png"), full_page=False)
        print("   shot -> qa/p1-messages-modal.png")

        m.get_by_role("button", name="发送").click()
        try:
            page.wait_for_selector(".toast", timeout=15000)
            toast_text = page.locator(".toast").first.inner_text()
        except Exception as exc:  # noqa: BLE001
            toast_text = f"<no toast: {exc}>"
        check("发送后出现成功 toast", "成功" in toast_text and "失败" in toast_text, toast_text)
        page.wait_for_timeout(1200)
        rows_after = page.locator("table tbody tr").count()
        check("发送后列表仍有记录", rows_after > 0, f"rows={rows_after}")
        page.screenshot(path=os.path.join(OUT, "p1-messages-sent.png"), full_page=False)
        print("   shot -> qa/p1-messages-sent.png")

    check("消息中心无 JS 运行时错误", len(errors) == 0, str(errors[:4]))
    check("消息中心无 /api/ 4xx/5xx", len(bad) == 0, str(bad[:4]))

    # 5. 标记已读
    errors.clear()
    bad.clear()
    read_btn = page.get_by_role("button", name="标记已读")
    if read_btn.count() > 0:
        read_btn.first.click()
        page.wait_for_timeout(1200)
        check("「标记已读」点击后无 JS 错误", len(errors) == 0, str(errors[:4]))
        check("「标记已读」请求无 4xx/5xx", len(bad) == 0, str(bad[:4]))
    else:
        info("当前列表无「标记已读」按钮（全部已读）")

    # 6. 标签与批量（另一 agent 负责，仅记录不作为本次失败项）
    errors.clear()
    bad.clear()
    page.goto(BASE + "/recruiting/tags", wait_until="networkidle")
    page.wait_for_timeout(1200)
    tags_head = page.locator("h1, h2").all_inner_texts()[:2]
    info("「标签与批量」页面标题", str(tags_head))
    if errors or bad:
        info("「标签与批量」页面存在错误（待复测，非本次范围）", str((errors + [str(b) for b in bad])[:4]))
    else:
        check("「标签与批量」页面无 JS/API 错误", True)

    print("\n==== SUMMARY ====")
    if problems:
        for x in problems:
            print(" -", x)
    else:
        print("消息中心巡检通过")
    browser.close()
    sys.exit(1 if problems else 0)
