# -*- coding: utf-8 -*-
"""P1 标签与批量工作台 · 浏览器巡检（Playwright）。

用法：
    BASE=http://127.0.0.1:3000 python scripts/qa_p1_tags.py

巡检链路：
    登录 → 侧栏「标签与批量」→ /recruiting/tags → 新建标签
    → 用存量标签（大厂背景）里的候选人打上新标签
    → 点新标签加载候选人表格 → 勾选行 → 批量打标签
    → 批量投递到需求（该候选人已在该需求中 → 触发失败明细弹窗）
    → 断言 0 console error / 0 pageerror / 0 个 /api/ 4xx-5xx / 无横向溢出
    → 截图 qa/p1-tags.png → 删除巡检标签还原数据

约定：
    1) 控制台强制 UTF-8 输出，避免 Windows GBK 控制台打印中文/¥ 时抛 UnicodeEncodeError。
    2) 巡检只新增一个临时标签「QA巡检标签」，结束时删除（删除会同步从候选人 tags 中摘除），
       不改动其它业务数据；批量投递刻意选候选人「已在其中」的需求，避免新建 application 记录。
    3) favicon 等静态资源 404 造成的 console error 单独归类为「已知噪声」，不计入失败，
       但会在结论里打印出来交给上层判断。
"""
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://127.0.0.1:3000').rstrip('/')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'qa')
os.makedirs(OUT, exist_ok=True)

EMAIL = os.environ.get('QA_EMAIL', 'admin@beichen.demo')
PASSWORD = os.environ.get('QA_PASSWORD', 'demo1234')
TAG = os.environ.get('QA_TAG', 'QA巡检标签')
SEED_TAG = os.environ.get('QA_SEED_TAG', '大厂背景')
SHOT = os.path.join(OUT, 'p1-tags.png')

problems = []
total_checks = 0
console_errors = []
page_errors = []
bad_responses = []


def check(cond, ok, bad):
    global total_checks
    total_checks += 1
    print(('  PASS  ' if cond else '  FAIL  ') + (ok if cond else bad))
    if not cond:
        problems.append(bad)
    return cond


def api(method, path, body=None, token=None):
    """直接打 API（用于准备数据 / 还原数据），返回 (status, json)。"""
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    data = json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None
    try:
        with urllib.request.urlopen(req, data, timeout=20) as r:
            raw = r.read().decode('utf-8')
            return r.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8', 'replace')
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {'raw': raw}
        return e.code, parsed


def wait_toast(page, keyword, timeout=9000):
    """等待 toast 出现并返回其文本。"""
    text = ''
    try:
        page.wait_for_selector('.toast', timeout=timeout)
    except Exception:
        return text
    for _ in range(25):
        text = ' | '.join(t.strip() for t in page.locator('.toast').all_inner_texts())
        if keyword in text:
            return text
        page.wait_for_timeout(200)
    return text


def wait_rows(page, timeout=12000):
    try:
        page.wait_for_selector('table.table tbody tr', timeout=timeout)
    except Exception:
        pass
    return page.locator('table.table tbody tr').count()


def click_tag(page, name):
    """点击左栏标签库里的某个标签。"""
    page.locator('.list-card').get_by_text(name, exact=True).first.click()


def main():
    print('== 环境 ==')
    print('   BASE      =', BASE)
    print('   巡检标签  =', TAG)
    print('   存量标签  =', SEED_TAG)

    st, login = api('POST', '/api/auth/login', {'email': EMAIL, 'password': PASSWORD})
    if st != 200:
        print('   API 登录失败:', st, login)
        sys.exit(2)
    token = login['token']
    print('   API 登录 OK ->', (login.get('user') or {}).get('name'))

    # 清理上一次巡检遗留的同名标签（不存在就跳过，避免制造 404 噪声）
    st, tl = api('GET', '/api/candidate-tags', token=token)
    for t in tl.get('items', []):
        if t.get('name') == TAG:
            api('DELETE', '/api/candidate-tags/' + t['id'], token=token)
            print('   清理历史巡检标签 ->', t['id'])

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, channel='chrome', args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
        page = ctx.new_page()
        page.on('pageerror', lambda e: page_errors.append('PAGEERROR ' + str(e)))
        page.on('console', lambda m: console_errors.append('CONSOLE ' + m.text) if m.type == 'error' else None)
        page.on(
            'response',
            lambda r: bad_responses.append((r.status, r.request.method, r.url)) if '/api/' in r.url and r.status >= 400 else None,
        )

        # ---------------------------------------------------------- 1. 登录
        print('\n== 1. 登录 ==')
        page.goto(BASE + '/', wait_until='networkidle')
        page.get_by_placeholder('name@company.com').fill(EMAIL)
        page.get_by_placeholder('请输入密码').fill(PASSWORD)
        page.locator('button[type=submit]').click()
        page.wait_for_url('**/dashboard', timeout=20000)
        page.wait_for_load_state('networkidle')
        check(page.url.endswith('/dashboard'), '登录成功 -> ' + page.url, '登录后未跳转到 /dashboard，实际=' + page.url)

        # ---------------------------------------------------------- 2. 侧栏进入标签页
        print('\n== 2. 侧栏「标签与批量」→ /recruiting/tags ==')
        side = page.locator('a[title="标签与批量"]')
        check(side.count() > 0, '侧栏存在「标签与批量」入口', '侧栏未找到「标签与批量」入口')
        side.first.click()
        page.wait_for_url('**/recruiting/tags', timeout=15000)
        page.wait_for_load_state('networkidle')
        page.wait_for_selector('h1', timeout=10000)
        h1 = page.locator('h1').first.inner_text().strip()
        check(page.url.rstrip('/').endswith('/recruiting/tags'), '路由跳转正确 -> ' + page.url, '路由错误 -> ' + page.url)
        check(h1 == '标签与批量', 'H1 = ' + h1, 'H1 文案异常 -> ' + h1)

        # ---------------------------------------------------------- 3. 新建标签
        print('\n== 3. 新建标签 ==')
        page.locator('.page-actions button', has_text='新建标签').first.click()
        modal = page.locator('.modal')
        modal.wait_for(state='visible', timeout=8000)
        check(modal.locator('h3').first.inner_text().strip() == '新建标签', '「新建标签」弹窗打开', '「新建标签」弹窗未打开')
        modal.locator('label.field', has_text='标签名称').locator('input').fill(TAG)
        modal.locator('label.field', has_text='分类').locator('select').select_option('skill')
        modal.locator('button[aria-label="选择颜色 #0891b2"]').click()
        modal.locator('textarea').fill('QA 浏览器巡检临时标签，巡检结束后自动删除')
        page.get_by_role('button', name='创建标签').click()
        toast = wait_toast(page, '已创建')
        check('已创建' in toast, '新建成功 toast：' + toast, '新建标签失败 toast=' + toast)
        page.wait_for_timeout(600)
        left = page.locator('.list-card').inner_text()
        check(TAG in left, '标签库已出现「%s」' % TAG, '标签库未出现「%s」' % TAG)

        # ---------------------------------------------------------- 4. 用存量标签的候选人打上新标签
        print('\n== 4. 存量标签「%s」→ 勾选候选人 → 批量打新标签 ==' % SEED_TAG)
        click_tag(page, SEED_TAG)
        n = wait_rows(page)
        check(n > 0, '「%s」下候选人表格加载 %d 行' % (SEED_TAG, n), '「%s」下没有候选人表格' % SEED_TAG)
        row0 = page.locator('table.table tbody tr').first
        first_name = row0.locator('.cell-main').first.inner_text().strip()
        row0.locator('input[type=checkbox]').check()
        page.wait_for_timeout(300)
        bulk_text = page.locator('.bulk-bar').inner_text()
        check('已选 1 人' in bulk_text, '批量条显示「已选 1 人」', '批量条未显示已选人数 -> ' + bulk_text.replace('\n', ' '))
        page.locator('.bulk-bar select').nth(0).select_option(TAG)
        page.get_by_role('button', name='批量打标签').click()
        toast = wait_toast(page, '成功')
        check('成功 1 条' in toast, '批量打标签 toast：' + toast, '批量打标签失败 toast=' + toast)

        # ---------------------------------------------------------- 5. 点新标签加载候选人表格
        print('\n== 5. 点击新标签 → 候选人表格 ==')
        click_tag(page, TAG)
        n = wait_rows(page)
        check(n >= 1, '「%s」下候选人表格加载 %d 行' % (TAG, n), '「%s」下没有候选人表格' % TAG)
        chips = page.locator('table.table tbody tr').first.locator('.tag', has_text=TAG).count()
        check(chips >= 1, '目标候选人标签列包含「%s」' % TAG, '目标候选人标签列缺少「%s」' % TAG)

        # ---------------------------------------------------------- 6. 勾选行 + 批量打标签（幂等）
        print('\n== 6. 勾选行 → 批量打标签（重复打标签应幂等成功） ==')
        row0 = page.locator('table.table tbody tr').first
        row0.locator('input[type=checkbox]').check()
        page.wait_for_timeout(300)
        bulk_text = page.locator('.bulk-bar').inner_text()
        check('已选 1 人' in bulk_text, '批量条显示「已选 1 人」', '批量条未显示已选人数 -> ' + bulk_text.replace('\n', ' '))
        page.locator('.bulk-bar select').nth(0).select_option(TAG)
        page.get_by_role('button', name='批量打标签').click()
        toast = wait_toast(page, '成功')
        check('成功 1 条' in toast and '失败 0 条' in toast, '批量打标签 toast：' + toast, '批量打标签 toast 异常 -> ' + toast)

        # ---------------------------------------------------------- 7. 批量投递到需求 → 失败明细弹窗
        print('\n== 7. 批量投递到需求（该候选人已在该需求中 → 失败明细弹窗） ==')
        st, cands = api('GET', '/api/candidates?q=' + urllib.parse.quote(first_name), token=token)
        cand = (cands.get('items') or [{}])[0]
        cid = cand.get('id')
        st, detail = api('GET', '/api/candidates/' + str(cid), token=token)
        apps = detail.get('applications') or []
        st, rq = api('GET', '/api/requisitions?pageSize=100', token=token)
        req_items = rq.get('items') or []
        req_ids = [r.get('id') for r in req_items]
        target = next((a.get('requisition_id') for a in apps if a.get('requisition_id') in req_ids), None)
        if target is None:
            # 兜底：候选人还没有任何应聘记录，先用常规接口录一条，再验证批量投递的重复校验
            if req_ids:
                target = req_ids[0]
                api('POST', '/api/applications', {'candidate_id': cid, 'requisition_id': target, 'source': 'qa'}, token=token)
                print('   兜底：为候选人补录了一条应聘记录 %s' % target)
        check(target is not None, '已定位目标招聘需求 %s（候选人 %s 已在其中）' % (target, first_name), '未找到可用于触发重复投递的招聘需求')

        req_select = page.locator('.bulk-bar select').nth(2)
        opts = req_select.locator('option').all_inner_texts()
        check(len(opts) > 1, '需求下拉共 %d 个选项' % len(opts), '需求下拉为空')
        req_select.select_option(value=target)
        # 上一次批量操作会清空勾选，投递前重新勾选候选人
        row0 = page.locator('table.table tbody tr').first
        if not row0.locator('input[type=checkbox]').is_checked():
            row0.locator('input[type=checkbox]').check()
            page.wait_for_timeout(300)
        check('已选 1 人' in page.locator('.bulk-bar').inner_text(), '投递前已勾选 1 位候选人', '投递前未勾选候选人')
        page.get_by_role('button', name='批量投递').click()
        page.wait_for_timeout(1200)
        fail_modal = page.locator('.modal').filter(has_text='批量操作失败明细')
        if fail_modal.count() == 0:
            toast = wait_toast(page, '成功', timeout=4000)
            print('   （未弹出失败明细，toast=' + toast + '）')
        ok_modal = fail_modal.count() > 0
        body_text = fail_modal.first.inner_text() if ok_modal else ''
        check(ok_modal, '失败明细弹窗出现：' + body_text.replace('\n', ' | ')[:120], '失败明细弹窗未出现')
        check('已在该需求中' in body_text, '失败原因含「已在该需求中」', '失败原因不含「已在该需求中」 -> ' + body_text.replace('\n', ' | ')[:120])
        if ok_modal:
            # 证据截图：保留「批量操作失败明细」弹窗打开的状态
            page.screenshot(path=SHOT, full_page=False)
            print('   截图（失败明细弹窗打开态）-> qa/p1-tags.png')
            page.get_by_role('button', name='知道了').click()
            page.wait_for_timeout(400)
            check(page.locator('.modal').filter(has_text='批量操作失败明细').count() == 0, '失败明细弹窗可关闭', '失败明细弹窗无法关闭')

        # ---------------------------------------------------------- 8. 布局与错误断言
        print('\n== 8. 布局 / 错误断言 ==')
        sw = page.evaluate('document.documentElement.scrollWidth')
        iw = page.evaluate('window.innerWidth')
        main_sl = page.evaluate("(document.querySelector('.main') || {}).scrollLeft || 0")
        check(sw <= iw + 1, '无横向溢出：scrollWidth=%d innerWidth=%d .main.scrollLeft=%d' % (sw, iw, main_sl),
              '存在横向溢出：scrollWidth=%d innerWidth=%d .main.scrollLeft=%d' % (sw, iw, main_sl))

        if not ok_modal:
            page.screenshot(path=SHOT, full_page=False)
            print('   截图 -> qa/p1-tags.png')

        # ---------------------------------------------------------- 9. 删除巡检标签（还原数据）
        print('\n== 9. 删除巡检标签（还原数据） ==')
        item = page.locator('.list-card').get_by_text(TAG, exact=True).first.locator('xpath=../..')
        item.locator('button[title="删除"]').click()
        page.wait_for_selector('.modal', timeout=8000)
        page.get_by_role('button', name='删除标签').last.click()
        toast = wait_toast(page, '已删除')
        check('已删除' in toast, '删除标签 toast：' + toast, '删除标签失败 toast=' + toast)
        page.wait_for_timeout(800)
        st, after = api('GET', '/api/candidate-tags', token=token)
        names = [t.get('name') for t in after.get('items', [])]
        check(TAG not in names, '巡检标签已从标签库移除（当前 %d 个标签）' % len(names), '巡检标签仍存在于标签库')

        browser.close()

    # ---------------------------------------------------------------- 错误汇总
    print('\n== 10. 错误汇总 ==')
    favicon_noise = [e for e in console_errors if 'favicon' in e.lower()]
    real_console = [e for e in console_errors if e not in favicon_noise]
    print('   console error : %d 条（其中 favicon/静态资源噪声 %d 条）' % (len(console_errors), len(favicon_noise)))
    for e in console_errors[:8]:
        print('     -', e[:200])
    print('   page error    : %d 条' % len(page_errors))
    for e in page_errors[:8]:
        print('     -', e[:200])
    print('   /api/ 4xx-5xx : %d 条' % len(bad_responses))
    for b in bad_responses[:8]:
        print('     -', b)
    check(len(real_console) == 0, '0 个有效 console error', '%d 个 console error -> %s' % (len(real_console), real_console[:3]))
    check(len(page_errors) == 0, '0 个 page error', '%d 个 page error -> %s' % (len(page_errors), page_errors[:3]))
    check(len(bad_responses) == 0, '0 个 /api/ 4xx-5xx', '%d 个 /api/ 错误 -> %s' % (len(bad_responses), bad_responses[:3]))

    print('\n==== SUMMARY ====')
    print('   断言 %d 条，失败 %d 条' % (total_checks, len(problems)))
    for p in problems:
        print(' -', p)
    if favicon_noise:
        print('   [已知噪声] favicon/静态资源 console error %d 条：%s' % (len(favicon_noise), favicon_noise[:2]))
    print('P1 tags QA', 'PASS' if not problems else 'FAIL')
    return 1 if problems else 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        print('QA 脚本异常:', exc)
        sys.exit(3)
