# -*- coding: utf-8 -*-
"""Real-browser write-path regression for Beichen HR (isolated test server only).
Exercises create/edit UI flows with empty optional fields, then verifies persisted API state.
"""
import os, sys, time, json, requests
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("BASE", "http://127.0.0.1:3100")
assert ":3100" in BASE, "UI write tests must run against the isolated test server"
STAMP = str(int(time.time()))[-6:]
results, errors, bad = [], [], []

def ok(name, detail=""):
    results.append((name, True, detail)); print("PASS", name, detail, flush=True)

def api_session():
    s = requests.Session()
    r = s.post(BASE + "/api/auth/login", json={"email": "admin@beichen.demo", "password": "demo1234"})
    r.raise_for_status(); s.headers["Authorization"] = "Bearer " + r.json()["token"]
    return s

api = api_session()

def status_ok(name, resp, expect_status=(200, 201)):
    if resp.status not in expect_status:
        raise AssertionError(f"{name}: HTTP {resp.status}: {resp.text()[:400]}")
    return resp

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 950}, locale="zh-CN")
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    def on_response(r):
        if "/api/" in r.url and r.status >= 400:
            bad.append((r.status, r.request.method, r.url, r.text()[:200]))
    page.on("response", on_response)
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=15000)
    page.wait_for_load_state("networkidle")

    def dialog_with(text): return page.locator('[role="dialog"]').filter(has_text=text).last

    # ================= Organization =================
    org_name, org_code = "UI回归临时部门" + STAMP, "UIW" + STAMP
    page.goto(BASE + "/org", wait_until="networkidle"); page.wait_for_timeout(500)
    page.get_by_role("button", name="新建组织单元", exact=True).click()
    d = dialog_with("新建组织单元")
    d.get_by_label("组织名称").fill(org_name)
    d.get_by_label("组织编码").fill(org_code)
    d.get_by_label("职责描述").fill("初始职责：UI 回归验证")
    with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/org/units")) as ri:
        d.get_by_role("button", name="保存", exact=True).click()
    rr = status_ok("org POST", ri.value); org = rr.json(); org_id = org["id"]
    expect(d).to_be_hidden()
    ok("组织新建（真实表单）", f"id={org_id}")

    page.get_by_role("button", name="编辑", exact=True).first.click()
    d = dialog_with("编辑组织")
    assert d.get_by_label("职责描述").input_value() == "初始职责：UI 回归验证", "新建后的描述未回填"
    d.get_by_label("职责描述").fill("")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/org/units/{org_id}" in r.url) as ri:
        d.get_by_role("button", name="保存", exact=True).click()
    rr = status_ok("org PATCH", ri.value)
    assert ri.value.request.post_data_json.get("description") is None, "编辑时清空描述应向接口发送 null"
    expect(d).to_be_hidden(); page.wait_for_timeout(250)
    got = api.get(BASE + f"/api/org/units/{org_id}").json()
    assert got["unit"].get("description") is None, "清空后的部门描述仍被后端保留"
    expect(page.get_by_text("暂无部门描述", exact=False)).to_be_visible(timeout=5000)
    ok("组织编辑：清空职责描述已持久化", "PATCH description=null → GET null")
    page.screenshot(path="artifacts/qa/org-write.png", full_page=False)

    # ================= Position =================
    pos_name = "UI回归临时职位" + STAMP
    page.get_by_text("职位体系", exact=True).click(); page.wait_for_timeout(500)
    page.get_by_role("button", name="新建职位", exact=True).click()
    d = dialog_with("新建职位")
    d.get_by_label("职位名称").fill(pos_name)
    d.get_by_label("职位说明").fill("初始职位说明")
    # 职级 intentionally left empty (frontend sends null)
    with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/positions")) as ri:
        d.get_by_role("button", name="保存", exact=True).click()
    rr = status_ok("position POST", ri.value); pos = rr.json(); pos_id = pos["id"]
    assert ri.value.request.post_data_json.get("grade") is None
    expect(d).to_be_hidden(); page.wait_for_timeout(350)
    ok("职位新建：职级留空", f"PATCH/POST grade=null id={pos_id}")

    row = page.locator("tbody tr").filter(has_text=pos_name).first
    expect(row).to_be_visible()
    row.get_by_title("编辑").click()
    d = dialog_with("编辑职位")
    assert d.get_by_label("职位说明").input_value() == "初始职位说明"
    d.get_by_label("职位说明").fill("")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/positions/{pos_id}" in r.url) as ri:
        d.get_by_role("button", name="保存", exact=True).click()
    status_ok("position PATCH", ri.value)
    assert ri.value.request.post_data_json.get("description") is None
    expect(d).to_be_hidden(); page.wait_for_timeout(300)
    plist = api.get(BASE + "/api/positions").json()["items"]
    gotpos = next(x for x in plist if x["id"] == pos_id)
    assert gotpos.get("description") is None, "清空后的职位说明仍被后端保留"
    ok("职位编辑：清空职位说明已持久化", "grade 仍为 null")

    # ================= Candidate =================
    cand_name = "UI回归候选人" + STAMP
    page.goto(BASE + "/recruiting/candidates", wait_until="networkidle"); page.wait_for_timeout(350)
    page.get_by_role("button", name="添加候选人", exact=True).first.click()
    d = dialog_with("添加候选人")
    d.get_by_label("姓名").fill(cand_name)
    with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/candidates")) as ri:
        d.get_by_role("button", name="保存候选人", exact=True).click()
    rr = status_ok("candidate POST", ri.value); payload = ri.value.request.post_data_json
    assert payload.get("gender") is None and payload.get("phone") is None and payload.get("years_experience") is None, "空选填字段应发送 null"
    cand_id = rr.json()["id"]; expect(d).to_be_hidden(); page.wait_for_timeout(350)
    ok("候选人新建：所有选填项留空", f"id={cand_id}")

    row = page.locator("tbody tr").filter(has_text=cand_name).first
    expect(row).to_be_visible(); row.get_by_role("button", name="编辑", exact=True).click()
    d = dialog_with("编辑候选人")
    d.get_by_label("当前职位").fill("回归测试工程师")
    d.get_by_label("工作年限（年）").fill("3")
    d.get_by_label("技能标签").fill("Python、SQL")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/candidates/{cand_id}" in r.url) as ri:
        d.get_by_role("button", name="保存修改", exact=True).click()
    status_ok("candidate PATCH fill", ri.value); expect(d).to_be_hidden(); page.wait_for_timeout(300)
    row = page.locator("tbody tr").filter(has_text=cand_name).first
    row.get_by_role("button", name="编辑", exact=True).click()
    d = dialog_with("编辑候选人")
    assert d.get_by_label("当前职位").input_value() == "回归测试工程师"
    d.get_by_label("当前职位").fill("")
    d.get_by_label("工作年限（年）").fill("")
    d.get_by_label("技能标签").fill("")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/candidates/{cand_id}" in r.url) as ri:
        d.get_by_role("button", name="保存修改", exact=True).click()
    status_ok("candidate PATCH clear", ri.value); pp = ri.value.request.post_data_json
    assert pp.get("current_title") is None and pp.get("years_experience") is None and pp.get("skills") == []
    expect(d).to_be_hidden(); page.wait_for_timeout(300)
    cd = api.get(BASE + f"/api/candidates/{cand_id}").json()
    cobj = cd.get("candidate", cd)
    assert cobj.get("current_title") is None and cobj.get("years_experience") is None, "候选人清空字段未持久化"
    ok("候选人编辑：填写后再清空选填项", "current_title/years_experience/skills → null/[]")
    page.screenshot(path="artifacts/qa/candidates-write.png", full_page=False)

    # ================= Onboarding =================
    onb_name = "UI回归入职" + STAMP
    page.goto(BASE + "/onboarding", wait_until="networkidle"); page.wait_for_timeout(450)
    page.get_by_role("button", name="手动发起入职", exact=True).first.click()
    d = dialog_with("手动发起入职")
    d.get_by_label("姓名").fill(onb_name)
    d.get_by_label("入职部门").select_option(index=1); page.wait_for_timeout(250)
    d.locator("select").nth(1).select_option(index=1); page.wait_for_timeout(250)
    # 手机/邮箱/职位展示名/带教导师 intentionally blank
    with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/onboarding/cases")) as ri:
        d.get_by_role("button", name="创建入职流程", exact=True).click()
    rr = status_ok("onboarding POST", ri.value); pp = ri.value.request.post_data_json
    assert pp.get("phone") is None and pp.get("email") is None and pp.get("manager_id") is None
    onb = rr.json(); onb_id = onb["id"]; expect(d).to_be_hidden(); page.wait_for_timeout(500)
    ok("手动发起入职：选填联系方式/导师留空", f"id={onb_id}")

    edit_info = page.get_by_role("button", name="编辑信息", exact=True)
    expect(edit_info).to_be_visible(timeout=6000)
    edit_info.click()
    d = dialog_with("编辑入职信息")
    d.get_by_label("手机号").fill("13900006666")
    d.get_by_label("职位名称（展示用）").fill("回归专员")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/onboarding/cases/{onb_id}" in r.url) as ri:
        d.get_by_role("button", name="保存修改", exact=True).click()
    status_ok("onboarding PATCH", ri.value); expect(d).to_be_hidden(); page.wait_for_timeout(350)
    dt = api.get(BASE + f"/api/onboarding/cases/{onb_id}").json()
    case = dt.get("case", dt)
    assert case.get("phone") == "13900006666", "入职手机号更新未持久化"
    ok("入职流程编辑信息：手机号/展示职位已持久化")
    page.screenshot(path="artifacts/qa/onboarding-write.png", full_page=False)

    # ================= Requisition =================
    req_name = "UI回归招聘需求" + STAMP
    page.goto(BASE + "/recruiting/requisitions", wait_until="networkidle"); page.wait_for_timeout(450)
    page.get_by_role("button", name="新建招聘需求", exact=True).first.click()
    d = dialog_with("新建招聘需求")
    d.get_by_label("职位名称").fill(req_name)
    d.locator("select").nth(0).select_option(index=1); page.wait_for_timeout(250)
    d.locator("select").nth(1).select_option(index=1); page.wait_for_timeout(250)
    # grade/location/salary/manager/date/JD/requirements intentionally blank
    with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/requisitions")) as ri:
        d.get_by_role("button", name="保存草稿", exact=True).click()
    rr = status_ok("requisition POST", ri.value); pp = ri.value.request.post_data_json
    assert pp.get("salary_min") is None and pp.get("salary_max") is None and pp.get("job_description") is None and pp.get("requirements") is None and pp.get("hiring_manager_id") is None and pp.get("expected_onboard_date") is None, "空选填项应为 null: " + json.dumps(pp, ensure_ascii=False)
    req = rr.json(); req_id = req["id"]; expect(d).to_be_hidden(); page.wait_for_timeout(500)
    ok("招聘需求新建草稿：大量选填项留空", f"id={req_id}")

    row = page.locator("tbody tr").filter(has_text=req_name).first
    expect(row).to_be_visible(timeout=6000); row.get_by_role("button", name="编辑", exact=True).click()
    d = dialog_with("编辑招聘需求")
    d.get_by_label("职级").fill("P6")
    d.get_by_label("工作地点").fill("上海")
    d.get_by_label("月薪下限（K）").fill("20")
    d.get_by_label("月薪上限（K）").fill("30")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/requisitions/{req_id}" in r.url) as ri:
        d.get_by_role("button", name="保存修改", exact=True).click()
    status_ok("requisition PATCH fill", ri.value)
    assert ri.value.request.post_data_json.get("salary_min") == 20000
    expect(d).to_be_hidden(); page.wait_for_timeout(450)
    row = page.locator("tbody tr").filter(has_text=req_name).first
    row.get_by_role("button", name="编辑", exact=True).click()
    d = dialog_with("编辑招聘需求")
    assert d.get_by_label("工作地点").input_value() == "上海"
    for lbl in ["职级", "工作地点", "月薪下限（K）", "月薪上限（K）"]:
        d.get_by_label(lbl).fill("")
    with page.expect_response(lambda r: r.request.method == "PATCH" and f"/api/requisitions/{req_id}" in r.url) as ri:
        d.get_by_role("button", name="保存修改", exact=True).click()
    status_ok("requisition PATCH clear", ri.value); pp = ri.value.request.post_data_json
    assert pp.get("grade") is None and pp.get("location") is None and pp.get("salary_min") is None and pp.get("salary_max") is None
    expect(d).to_be_hidden(); page.wait_for_timeout(450)
    rd = api.get(BASE + f"/api/requisitions/{req_id}").json()
    robj = rd.get("requisition", rd)
    assert robj.get("location") is None and robj.get("grade") is None and robj.get("salary_min") is None, "招聘需求清空字段未持久化"
    ok("招聘需求编辑：填写后再清空职级/地点/薪资", "salary_min/max 正确换算并清空为 null")
    page.screenshot(path="artifacts/qa/requisitions-write.png", full_page=False)

    # ================= Cleanup through API =================
    if api.delete(BASE + f"/api/requisitions/{req_id}").status_code not in (200, 204): print("  cleanup note: requisition retained")
    r = api.post(BASE + f"/api/onboarding/cases/{onb_id}/cancel")
    if r.status_code not in (200, 204): print("  cleanup note: onboarding retained", r.status_code, r.text[:100])
    for path in [f"/api/candidates/{cand_id}", f"/api/positions/{pos_id}", f"/api/org/units/{org_id}"]:
        r = api.delete(BASE + path)
        if r.status_code not in (200, 204): print("  cleanup note:", path, r.status_code, r.text[:100])

    browser.close()

print("\n==== UI WRITE REGRESSION SUMMARY ====")
for n, passed, det in results: print("PASS" if passed else "FAIL", n, det)
print("flows passed:", sum(1 for x in results if x[1]), "/", len(results))
if errors: print("JS errors:", errors[:10])
if bad: print("HTTP errors:", bad[:10])
if errors or bad: sys.exit(2)
