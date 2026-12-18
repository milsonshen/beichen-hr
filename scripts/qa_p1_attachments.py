# -*- coding: utf-8 -*-
"""W1 简历附件功能浏览器巡检（隔离实例）。

用法：BASE=http://127.0.0.1:3121 python scripts/qa_p1_attachments.py
流程：登录 -> 招聘/候选人库 -> 打开候选人抽屉 -> 上传 .txt 简历 -> 列表出现附件 -> 解析 -> toast 成功
输出：qa/p1-attachments.png；控制台打印断言结果，失败时 exit 1。
"""
import os
import sys
import tempfile

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:3121")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa")
os.makedirs(OUT, exist_ok=True)

RESUME = """李四简历
邮箱：lisi@example.com
手机：13912345678
工作年限：8 年
学历：硕士
技能：Go、React、TypeScript、PostgreSQL、Redis、Kafka、Docker、Kubernetes、微服务、分布式、前端
"""

problems = []
asserts = []


def ok(name, cond, extra=""):
    asserts.append((name, bool(cond)))
    print(("PASS  " if cond else "FAIL  ") + name + (" :: " + str(extra) if extra else ""))


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, locale="zh-CN")
    page = ctx.new_page()
    errors, bad = [], []
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    page.on(
        "response",
        lambda r: bad.append((r.status, r.request.method, r.url)) if "/api/" in r.url and r.status >= 400 else None,
    )

    # 1) 登录
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=15000)
    page.wait_for_load_state("networkidle")
    ok("登录成功", "/dashboard" in page.url, page.url)

    # 2) 招聘 -> 候选人库
    page.goto(BASE + "/recruiting/candidates", wait_until="networkidle")
    page.wait_for_timeout(1200)
    heading = " ".join(page.locator("h1, h2").all_inner_texts()[:2])
    ok("候选人库页面加载", "候选人" in heading, heading)

    # 3) 打开第一个候选人抽屉
    rows = page.locator("table tbody tr")
    ok("候选人列表有数据", rows.count() > 0, "rows=%d" % rows.count())
    rows.first.locator("td").first.click()
    page.wait_for_timeout(1500)
    ok("详情抽屉打开", page.locator(".drawer, [role=dialog]").count() > 0)

    # 4) 定位简历附件区块
    attach_section = page.locator("section", has=page.locator("text=简历附件")).last
    if attach_section.count() == 0:
        attach_section = page.locator("text=简历附件").first
    attach_section.scroll_into_view_if_needed()
    page.wait_for_timeout(600)

    # 5) 上传 .txt 简历
    tmp = os.path.join(tempfile.gettempdir(), "qa-resume-lisi.txt")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(RESUME)
    file_input = attach_section.locator("input[type=file]").first
    if file_input.count() == 0:
        file_input = page.locator("input[type=file]").first
    ok("附件上传控件存在", file_input.count() > 0)
    file_input.set_input_files(tmp)
    page.wait_for_timeout(400)
    upload_btn = attach_section.get_by_role("button", name="上传附件").first
    if upload_btn.count() == 0:
        upload_btn = page.get_by_role("button", name="上传附件").first
    upload_btn.click()
    page.wait_for_timeout(1800)
    body_text = page.locator("body").inner_text()
    ok("上传后列表出现附件", "qa-resume-lisi.txt" in body_text)
    ok("上传成功 toast", "附件已上传" in body_text, "")

    # 6) 解析
    parse_btn = attach_section.get_by_role("button", name="解析").first
    if parse_btn.count() == 0:
        parse_btn = page.get_by_role("button", name="解析").first
    ok("解析按钮存在", parse_btn.count() > 0)
    parse_btn.click()
    page.wait_for_timeout(1800)
    body_text = page.locator("body").inner_text()
    ok("解析成功 toast", "解析完成" in body_text, "")
    ok("解析摘要已回填到候选人", ("lisi@example.com" in body_text) and ("13912345678" in body_text))

    page.screenshot(path=os.path.join(OUT, "p1-attachments.png"), full_page=False)
    print("   shot -> qa/p1-attachments.png")

    ok("0 个 console error", len(errors) == 0, errors[:3])
    ok("0 个 /api/ 4xx/5xx", len(bad) == 0, bad[:3])

    browser.close()

passed = sum(1 for _, c in asserts if c)
print("\n断言结果：%d 通过 / %d 失败" % (passed, len(asserts) - passed))
for name, c in asserts:
    if not c:
        print(" - FAILED:", name)
sys.exit(0 if passed == len(asserts) else 1)
