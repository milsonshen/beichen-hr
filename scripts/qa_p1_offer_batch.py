# -*- coding: utf-8 -*-
"""P1 · Offer 模板管理 + 批量发放 浏览器回归（Playwright）。

用法：BASE=http://127.0.0.1:3123 python scripts/qa_p1_offer_batch.py
巡检链路：登录 → 招聘 → Offer 管理 → 新建 Offer 模板 → 批量发放（选需求 / 勾候选人 / 套模板 / 立即发放）→ 结果弹窗。
输出：qa/p1-offer-batch.png；断言 0 条 console error、0 个 /api/ 4xx/5xx。
"""
import os
import re
import sys
import time

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:3000")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa")
os.makedirs(OUT, exist_ok=True)
SHOT = os.path.join(OUT, "p1-offer-batch.png")

TPL_NAME = "QA浏览器巡检Offer模板-" + time.strftime("%H%M%S")
TPL_TITLE = "QA 高级前端工程师"
TPL_GRADE = "P7"
TPL_MONTHLY = "35000"

problems = []


def bad(msg):
    problems.append(msg)
    print("  [FAIL] " + msg)


def good(msg):
    print("  [OK]   " + msg)


def field(modal, label, kind="input"):
    """按 Field 标签定位控件（Field 渲染为 label.field > span.field-label + 控件）。"""
    loc = modal.locator('.field:has-text("%s")' % label).first
    return loc.locator(kind).first


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 960}, locale="zh-CN")
    page = ctx.new_page()
    errors, bad_http = [], []
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    page.on(
        "response",
        lambda r: bad_http.append((r.status, r.request.method, r.url))
        if "/api/" in r.url and r.status >= 400
        else None,
    )

    # ---------- 1. 登录 ----------
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=20000)
    page.wait_for_load_state("networkidle")
    print("\n== 登录成功 ==")

    # ---------- 2. 进入 Offer 管理 ----------
    page.goto(BASE + "/recruiting/offers", wait_until="networkidle")
    page.wait_for_timeout(900)
    toolbar = [b.replace("\n", " ").strip() for b in page.locator("main button:visible, .page button:visible").all_inner_texts()[:20]]
    print("   工具栏按钮:", toolbar)
    if not page.get_by_role("button", name="Offer 模板").count():
        bad("工具栏缺少「Offer 模板」按钮")
    if not page.get_by_role("button", name="批量发放").count():
        bad("工具栏缺少「批量发放」按钮")

    # ---------- 3. 新建 Offer 模板 ----------
    page.get_by_role("button", name="Offer 模板").first.click()
    page.wait_for_timeout(700)
    modal = page.locator(".modal").first
    if modal.count() == 0:
        bad("「Offer 模板」弹窗未打开")
        browser.close()
        sys.exit(1)
    modal.get_by_role("button", name="新建模板").click()
    page.wait_for_timeout(300)
    field(modal, "模板名称").fill(TPL_NAME)
    field(modal, "职位名称").fill(TPL_TITLE)
    field(modal, "职级").fill(TPL_GRADE)
    field(modal, "月薪").fill(TPL_MONTHLY)
    modal.get_by_role("button", name="创建模板").click()
    page.wait_for_timeout(1200)
    if modal.locator("text=%s" % TPL_NAME).count():
        good("Offer 模板创建成功并出现在模板列表：%s" % TPL_NAME)
    else:
        bad("Offer 模板创建后未出现在模板列表")
    page.screenshot(path=os.path.join(OUT, "p1-offer-template.png"))
    print("   shot -> qa/p1-offer-template.png")
    modal.locator(".modal-foot").get_by_role("button", name="关闭").click()
    page.wait_for_timeout(500)

    # ---------- 4. 批量发放 ----------
    page.get_by_role("button", name="批量发放").first.click()
    page.wait_for_timeout(700)
    modal = page.locator(".modal").first
    req_select = field(modal, "招聘需求", "select")
    req_options = req_select.locator("option")
    n_opt = req_options.count()
    print("   可选招聘需求数:", n_opt - 1)

    done = False
    for idx in range(1, n_opt):
        label = req_options.nth(idx).inner_text().strip()
        req_select.select_option(index=idx)
        page.wait_for_timeout(1500)
        rows = modal.locator("table tbody tr")
        n_rows = rows.count()
        if n_rows == 0:
            print("   跳过需求（无候选人）:", label)
            continue
        print("   选择需求:", label, "| 候选人行数:", n_rows)
        modal.get_by_role("button", name="全选").click()
        page.wait_for_timeout(400)
        # 步骤 1 → 2
        modal.get_by_role("button", name="下一步").click()
        page.wait_for_timeout(600)
        # 步骤 2：套用刚建的模板
        tpl_select = field(modal, "Offer 模板", "select")
        opts = tpl_select.locator("option")
        for i in range(opts.count()):
            if opts.nth(i).inner_text().strip().startswith(TPL_NAME):
                tpl_select.select_option(index=i)
                break
        page.wait_for_timeout(400)
        # 步骤 2 → 3
        modal.get_by_role("button", name="下一步").click()
        page.wait_for_timeout(600)
        # 步骤 3：勾选「创建后立即发放」
        modal.locator('label:has-text("创建后立即发放") input[type=checkbox]').first.check()
        page.wait_for_timeout(200)
        preview = modal.locator(".note-box").first.inner_text().replace("\n", " ").strip()
        print("   预览:", preview[:120])
        # 步骤 3 → 4
        modal.get_by_role("button", name="确认并发出").click()
        page.wait_for_timeout(2200)
        result_text = ""
        for sel in ('.note-box.green', '.note-box.amber'):
            if modal.locator(sel).count():
                result_text = modal.locator(sel).first.inner_text().replace("\n", " ").strip()
                break
        print("   结果:", result_text[:160])
        m = re.search(r"成功\s*(\d+)\s*条.*失败\s*(\d+)\s*条", result_text)
        if not m:
            bad("结果弹窗未显示成功/失败数量：%s" % result_text[:80])
            continue
        ok_n, fail_n = int(m.group(1)), int(m.group(2))
        if ok_n >= 1:
            good("批量发放结果弹窗显示成功 %d 条 / 失败 %d 条" % (ok_n, fail_n))
        else:
            bad("批量发放成功数为 0（需求：%s）" % label)
            continue
        page.screenshot(path=SHOT)
        print("   shot -> qa/p1-offer-batch.png")
        done = True
        break

    if not done:
        bad("未能完成一次成功的批量发放")

    # ---------- 5. 清理：删除巡检模板 ----------
    if modal.count() and modal.get_by_role("button", name="完成").count():
        modal.get_by_role("button", name="完成").click()
        page.wait_for_timeout(500)
    if page.get_by_role("button", name="Offer 模板").count():
        page.get_by_role("button", name="Offer 模板").first.click()
        page.wait_for_timeout(800)
        modal = page.locator(".modal").first
        if modal.locator("text=%s" % TPL_NAME).count():
            modal.locator("text=%s" % TPL_NAME).first.click()
            page.wait_for_timeout(400)
            modal.get_by_role("button", name="删除模板").click()
            page.wait_for_timeout(500)
            cmodal = page.locator(".modal").last
            cmodal.get_by_role("button", name="确认删除").click()
            page.wait_for_timeout(1200)
            left = page.locator(".modal").first.locator("text=%s" % TPL_NAME).count()
            if left == 0:
                good("巡检模板已删除")
            else:
                bad("巡检模板删除后仍存在于列表")
        else:
            bad("模板列表中未找到巡检模板，无法清理")
        page.screenshot(path=os.path.join(OUT, "p1-offer-template-after.png"))

    # ---------- 6. 错误断言 ----------
    print("\n== 控制台 / 网络 ==")
    print("   console errors:", len(errors), errors[:3])
    print("   api 4xx/5xx:", len(bad_http), bad_http[:3])
    if errors:
        bad("存在 console error：%s" % errors[:3])
    if bad_http:
        bad("存在 /api/ 4xx/5xx：%s" % bad_http[:3])

    print("\n==== SUMMARY ====")
    if problems:
        for x in problems:
            print(" -", x)
    else:
        print("Offer 模板 + 批量发放 浏览器回归通过")
    browser.close()
    sys.exit(1 if problems else 0)
