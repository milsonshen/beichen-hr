# -*- coding: utf-8 -*-
"""Visit every page as a real admin session and report console/runtime/API errors."""
import os, json
from playwright.sync_api import sync_playwright
BASE = os.environ.get("BASE", "http://127.0.0.1:3100")
ROUTES = ["/dashboard", "/org", "/employees", "/recruiting/requisitions", "/recruiting/candidates", "/recruiting/pipeline", "/recruiting/offers", "/onboarding", "/approvals", "/settings"]
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome", args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 950}, locale="zh-CN")
    page = ctx.new_page()
    errors, bad = [], []
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.on("console", lambda m: errors.append("CONSOLE " + m.text) if m.type == "error" else None)
    page.on("response", lambda r: bad.append((r.status, r.request.method, r.url, r.text()[:250] if "/api/" in r.url and r.status >= 400 else "")) if "/api/" in r.url and r.status >= 400 else None)
    page.goto(BASE + "/", wait_until="networkidle")
    page.locator("button[type=submit]").click()
    page.wait_for_url("**/dashboard", timeout=15000)
    page.wait_for_load_state("networkidle")
    for route in ROUTES:
        errors.clear(); bad.clear()
        page.goto(BASE + route, wait_until="networkidle")
        page.wait_for_timeout(900)
        h = page.locator("h1,h2").all_inner_texts()[:4]
        btns = page.locator("main button:visible, .page button:visible").all_inner_texts()[:18]
        print(route, "| headings", h, "| buttons", [x.replace("\n", " ").strip() for x in btns])
        if errors: print("  JS:", errors[:5])
        if bad: print("  HTTP:", bad[:5])
    browser.close()
