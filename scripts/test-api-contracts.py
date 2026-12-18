# -*- coding: utf-8 -*-
"""API contract checks using the exact payload shapes emitted by the frontend.
Runs only against the isolated test server; never point BASE at the demo database.
"""
import os, time, json, requests
BASE = os.environ.get("BASE", "http://127.0.0.1:3100")
assert ":3100" in BASE or os.environ.get("ALLOW_NON_ISOLATED") == "1", "test script is restricted to the isolated server"
STAMP = str(int(time.time()))[-6:]
s = requests.Session()
r = s.post(BASE + "/api/auth/login", json={"email": "admin@beichen.demo", "password": "demo1234"}); r.raise_for_status()
TOKEN = r.json()["token"]
H = {"Authorization": "Bearer " + TOKEN}
checks = []
def call(method, path, body=None, expect=(200, 201)):
    r = s.request(method, BASE + path, headers=H, json=body)
    try: data = r.json()
    except Exception: data = r.text
    ok = r.status_code in expect
    checks.append((ok, method, path, r.status_code, None if ok else data, body))
    print(("PASS" if ok else "FAIL"), method, path, r.status_code, "" if ok else json.dumps(data, ensure_ascii=False)[:350])
    return data if ok else None

# ---- org / position ----
parent_unit = next(u for u in s.get(BASE + "/api/org/tree", headers=H).json()["units"] if u.get("type") == "department" and u.get("status") == "active")
unit = call("POST", "/api/org/units", {"name": "接口回归临时单元" + STAMP, "type": "department", "parent_id": parent_unit["id"], "leader_id": None, "sort_order": 0, "code": "UIR" + STAMP})
if unit:
    call("PATCH", "/api/org/units/" + unit["id"], {"name": unit["name"], "type": "department", "parent_id": parent_unit["id"], "leader_id": None, "sort_order": 0, "description": "初始职责说明", "status": "active"})
    call("PATCH", "/api/org/units/" + unit["id"], {"name": unit["name"], "type": "department", "parent_id": parent_unit["id"], "leader_id": None, "sort_order": 0, "description": None, "status": "active"})
    d = call("GET", "/api/org/units/" + unit["id"])
    if d: print("  org description cleared:", d["unit"].get("description") is None)
pos = call("POST", "/api/positions", {"name": "接口回归临时职位" + STAMP, "family": "general", "grade": None, "rank": 0, "description": "初始职位说明"})
if pos:
    call("PATCH", "/api/positions/" + pos["id"], {"name": pos["name"], "family": "int", "grade": None, "rank": 0, "description": None, "status": "active"})
    if unit: call("DELETE", "/api/org/units/" + unit["id"])
    call("DELETE", "/api/positions/" + pos["id"])

# ---- reference data ----
emps = s.get(BASE + "/api/employees?pageSize=500", headers=H).json()["items"]
mgr = next(e for e in emps if e.get("user_id") and e["status"] != "terminated")
org = next(u for u in s.get(BASE + "/api/org/tree", headers=H).json()["units"] if u.get("status") == "active")
pos = s.get(BASE + "/api/positions", headers=H).json()["items"][0]

# ---- user create with empty optional title/phone (frontend sends null) ----
email = f"ui.tmp.{STAMP}@example.com"
roles = s.get(BASE + "/api/roles", headers=H).json()
role_items = roles if isinstance(roles, list) else roles.get("items", [])
worker_role = next((x for x in role_items if x.get("code") not in ("super_admin", "admin")), role_items[0])
user = call("POST", "/api/users", {"name": "接口回归临时账号", "email": email, "title": None, "phone": None, "roleIds": [worker_role["id"]], "employeeId": None, "status": "active"})
if user:
    call("PATCH", "/api/users/" + user["id"], {"name": user["name"], "email": email, "title": "临时专员", "phone": "13800009999", "roleIds": [worker_role["id"]], "employeeId": None, "status": "disabled"})

# ---- approval definition create/edit/toggle/delete ----
wf = call("POST", "/api/workflow-definitions", {"name": "接口回归临时流程" + STAMP, "description": None, "steps": [{"key": "step1", "name": "用人经理审批", "approver": {"type": "manager"}}], "is_active": True, "code": "ui_" + STAMP, "entity_type": "requisition"})
if wf:
    call("PATCH", "/api/workflow-definitions/" + wf["id"], {"name": wf["name"], "description": "临时说明", "steps": wf["steps"], "is_active": True})
    call("PATCH", "/api/workflow-definitions/" + wf["id"], {"is_active": False})
    call("DELETE", "/api/workflow-definitions/" + wf["id"])

# ---- onboarding manual case + edit + tasks ----
ob = call("POST", "/api/onboarding/cases", {"name": "接口回归入职" + STAMP, "phone": None, "email": None, "job_title": None, "planned_hire_date": "2027-01-15", "org_unit_id": org["id"], "position_id": pos["id"], "manager_id": None})
if ob:
    call("PATCH", "/api/onboarding/cases/" + ob["id"], {"name": ob["name"], "phone": "13900008888", "email": None, "job_title": "回归专员", "planned_hire_date": "2027-01-16", "org_unit_id": org["id"], "position_id": pos["id"], "manager_id": None})
    task = call("POST", f"/api/onboarding/cases/{ob['id']}/tasks", {"title": "回归临时任务", "category": "admin", "assignee_role": "hr", "due_date": None})
    if task:
        call("PATCH", "/api/onboarding/tasks/" + task["id"], {"status": "done"})
        call("DELETE", "/api/onboarding/tasks/" + task["id"])
    call("POST", f"/api/onboarding/cases/{ob['id']}/cancel")

# ---- candidate create/update/delete with all optional fields blank or null ----
cand = call("POST", "/api/candidates", {"name": "接口回归候选人" + STAMP, "gender": None, "email": None, "phone": None, "current_company": None, "current_title": None, "years_experience": None, "education": None, "school": None, "major": None, "source": "other", "expected_salary": None, "current_salary": None, "location": None, "skills": [], "tags": [], "resume_summary": None, "custom": {}})
if cand:
    call("PATCH", "/api/candidates/" + cand["id"], {"name": cand["name"], "gender": "female", "email": "ui.tmp.cand@example.com", "phone": "13900007777", "current_company": None, "current_title": "测试工程师", "years_experience": 3, "education": "本科", "school": None, "major": None, "source": "other", "expected_salary": 20000, "current_salary": None, "location": "上海", "skills": ["Python"], "tags": ["回归"], "resume_summary": None, "custom": {}})
    call("PATCH", "/api/candidates/" + cand["id"], {"name": cand["name"], "gender": None, "email": None, "phone": None, "current_company": None, "current_title": None, "years_experience": None, "education": None, "school": None, "major": None, "source": "other", "expected_salary": None, "current_salary": None, "location": None, "skills": [], "tags": [], "resume_summary": None, "custom": {}})

# ---- requisition with blanks, update then delete ----
req = call("POST", "/api/requisitions", {"title": "接口回归需求" + STAMP, "org_unit_id": org["id"], "position_id": pos["id"], "grade": None, "headcount": 1, "employment_type": "full_time", "location": None, "salary_min": None, "salary_max": None, "priority": "normal", "reason": "new_headcount", "hiring_manager_id": None, "expected_onboard_date": None, "job_description": None, "requirements": None})
if req:
    call("PATCH", "/api/requisitions/" + req["id"], {"title": req["title"], "org_unit_id": org["id"], "position_id": pos["id"], "grade": "P5", "headcount": 2, "employment_type": "full_time", "location": "上海", "salary_min": 20000, "salary_max": 30000, "priority": "high", "reason": "new_headcount", "hiring_manager_id": mgr["id"], "expected_onboard_date": "2027-02-01", "job_description": "回归测试职责", "requirements": None})
    call("PATCH", "/api/requisitions/" + req["id"], {"title": req["title"], "org_unit_id": org["id"], "position_id": pos["id"], "grade": None, "headcount": 1, "employment_type": "full_time", "location": None, "salary_min": None, "salary_max": None, "priority": "normal", "reason": "new_headcount", "hiring_manager_id": None, "expected_onboard_date": None, "job_description": None, "requirements": None})
    call("DELETE", "/api/requisitions/" + req["id"])

# ---- employee create (empty optional fields omitted by UI) then edit ----
emp = call("POST", "/api/employees", {"name": "接口回归员工" + STAMP, "hire_date": "2026-01-05", "org_unit_id": org["id"], "position_id": pos["id"], "employment_type": "full_time", "status": "probation", "custom": {}})
if emp:
    call("GET", "/api/employees/" + emp["id"])
    call("PATCH", "/api/employees/" + emp["id"], {"name": emp["name"], "custom": {}, "gender": None, "phone": None, "email": None, "education": None, "school": None, "major": None, "work_location": None, "grade": None, "emergency_contact": None, "emergency_phone": None})

print("\n==== SUMMARY ====")
fails = [c for c in checks if not c[0]]
print("passed", len(checks) - len(fails), "failed", len(fails))
for f in fails:
    print("FAIL", f[1], f[2], f[3], json.dumps(f[4], ensure_ascii=False)[:500])
