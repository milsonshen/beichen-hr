# -*- coding: utf-8 -*-
"""P1 招聘看板写操作链路：安排面试 → 填写面试评估 → 评估落库。

在隔离实例上跑（BASE 指向临时数据目录），不对交付库写入。
用法：BASE=http://127.0.0.1:3100 python scripts/qa_p1_interview_flow.py
"""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:3100")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa")
os.makedirs(OUT, exist_ok=True)

results = []
errors = []


def ok(name, detail=""):
    results.append((name, True, detail))
    print("PASS", name, detail, flush=True)


def fail(name, detail=""):
    results.append((name, False, detail))
    print("FAIL", name, detail, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN")
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)

    # 登录
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=15000)

    # 招聘看板
    page.goto(BASE + "/recruiting/pipeline", wait_until="networkidle")
    page.wait_for_timeout(1200)

    cols = page.locator(".kb-col")
    assert cols.count() >= 5, "看板列数不足"
    # 面试安排可从「筛选中」「面试中」两列发起（安排面试后应聘会自动进入面试阶段）
    cards = cols.nth(1).locator(".kb-card")
    if cards.count() == 0:
        cards = cols.nth(2).locator(".kb-card")
    if cards.count() == 0:
        fail("招聘看板：筛选中列没有候选人", f"cols={cols.count()}")
    else:
        who = cards.first.locator(".kb-card-name").inner_text().strip()
        cards.first.click()
        page.wait_for_timeout(1000)
        drawer = page.locator(".drawer, [role=dialog]")
        if drawer.count() == 0:
            fail("打开候选人详情抽屉", who)
        else:
            ok("打开候选人详情抽屉", who)

            # ---------- 安排面试 ----------
            btn = page.get_by_role("button", name="安排面试")
            if btn.count() == 0:
                btn = page.get_by_role("button", name="安排下一轮面试")
            if btn.count() == 0:
                fail("进入安排面试弹窗", who)
            else:
                btn.first.click()
                page.wait_for_timeout(700)
                modal = page.locator(".modal, [role=dialog]")
                if modal.count() == 0:
                    fail("安排面试弹窗未打开", who)
                else:
                    ok("进入安排面试弹窗", who)
                    page.locator(".modal input[type=datetime-local]").first.fill("2026-12-22T10:00")
                    boxes = page.locator(".modal input[type=checkbox]")
                    if boxes.count() == 0:
                        fail("选择面试官", "面试官列表为空")
                    else:
                        boxes.first.check()
                        ok("选择面试官", "已勾选 1 位")
                    page.locator(".modal textarea").first.fill("QA 回归：请重点考察系统设计能力")
                    page.get_by_role("button", name="确认安排").click()
                    page.wait_for_timeout(1500)
                    toast = page.locator(".toast, [class*=toast]").all_inner_texts()
                    joined = " ".join(toast)
                    if "面试已安排" in joined or page.locator("text=一面 · 专业面").count() > 0:
                        ok("提交面试安排：面试已安排并通知面试官", joined.strip()[:60])
                    else:
                        fail("提交面试安排", joined.strip()[:80])
                    page.screenshot(path=os.path.join(OUT, "p1-interview-arranged.png"))

                    # ---------- 填写面试评估 ----------
                    tab = page.locator("button.tab", has_text="面试与评估")
                    if tab.count() > 0:
                        tab.first.click()
                        page.wait_for_timeout(900)
                        ok("切换到「面试与评估」页签", "")
                    else:
                        fail("切换到「面试与评估」页签", "未找到页签按钮")
                    eval_btn = page.get_by_role("button", name="填写面试评估")
                    if eval_btn.count() == 0:
                        eval_btn = page.get_by_role("button", name="补充 / 更新评估")
                    if eval_btn.count() == 0:
                        fail("打开面试评估弹窗", "未找到评估按钮")
                    else:
                        eval_btn.first.click()
                        page.wait_for_timeout(700)
                        if page.locator(".modal").count() == 0:
                            fail("面试评估弹窗未打开", "")
                        else:
                            ok("打开面试评估弹窗", "")
                            # 打 4 星
                            page.locator(".modal button[title='4 分']").first.click()
                            page.wait_for_timeout(200)
                            sel = page.locator(".modal select").first
                            sel.select_option(index=1)
                            tas = page.locator(".modal textarea")
                            tas.first.fill("QA 回归：系统设计思路清晰")
                            if tas.count() > 1:
                                tas.nth(1).fill("QA 回归：需关注分布式一致性经验")
                            page.get_by_role("button", name="提交评估").click()
                            page.wait_for_timeout(1500)
                            joined = " ".join(page.locator(".toast, [class*=toast]").all_inner_texts())
                            if "评估已提交" in joined:
                                ok("提交面试评估：评估已提交", joined.strip()[:60])
                            else:
                                fail("提交面试评估", joined.strip()[:80])
                            page.screenshot(path=os.path.join(OUT, "p1-interview-evaluated.png"))

                            # 评估是否出现在面试条目下
                            body = page.locator(".drawer, [role=dialog]").first.inner_text()
                            if "QA 回归：系统设计思路清晰" in body:
                                ok("评估内容回显在面试记录中", "抽屉内可见")
                            else:
                                fail("评估内容回显", "抽屉内未见评估文本")

    print("\n==== SUMMARY ====")
    for n, passed, det in results:
        print("PASS" if passed else "FAIL", n, det)
    print("flows passed:", sum(1 for x in results if x[1]), "/", len(results))
    if errors:
        print("JS errors:", errors[:10])
    browser.close()
    sys.exit(0 if all(x[1] for x in results) and results else 1)
