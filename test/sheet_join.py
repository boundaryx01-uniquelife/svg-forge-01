# 무늬 내는 법(구멍/닫힌 판) · 결합 구멍 · 3MF 에 실리는 슬라이서 설정
from playwright.sync_api import sync_playwright
import time, os, sys, json, zipfile, re

OUT = os.environ.get('SJ_OUT', '/tmp/sj_out'); os.makedirs(OUT, exist_ok=True)
bad = 0
def check(l, c, e=''):
    global bad
    if not c: bad += 1
    print(f"{'OK ' if c else '✗  '} {l}{'  ' + e if e else ''}")

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1500, 'height': 900}, locale='ko-KR')
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('file:///home/claude/svg-forge-01/dist/svg-forge.html'); time.sleep(2.5)
    chips = pg.eval_on_selector_all('#sampleRow .samp', 'e=>e.map(x=>x.querySelector("span").textContent)')
    pg.eval_on_selector_all('#sampleRow .samp', f'e=>e[{chips.index("유령")}].click()'); time.sleep(3)
    pg.select_option('#preset', 'mold'); time.sleep(4); pg.click('#tab2d'); time.sleep(1.5)

    pg.select_option('#mpKind', 'honey'); time.sleep(3)
    hole_n = pg.evaluate("()=>__svgforge.model.ringCount")
    check('벌집 무늬가 구멍으로 뚫림', hole_n > 50, f'조각 {hole_n}')
    check('구멍 모드에는 미리보기 무늬가 없음', not pg.evaluate("()=>!!__svgforge.patHint"))

    pg.select_option('#mpHow', 'sheet'); time.sleep(3.5)
    sheet_n = pg.evaluate("()=>__svgforge.model.ringCount")
    check('닫힌 판은 실루엣 그대로', sheet_n < 10, f'조각 {sheet_n}')
    check('무늬는 화면에만 (내보내지 않음)', pg.eval_on_selector_all('#view2d svg path.pathint', 'e=>e.length') == 1)
    check('채움 밀도 칸이 보임', pg.is_visible('#mpDens'))
    check('안내에 인필 이름', 'honeycomb' in pg.inner_text('#mpInfo'), pg.inner_text('#mpInfo')[:60])
    pg.select_option('#mpKind', 'spokes'); time.sleep(3)
    check('짝 없는 무늬는 벌집으로 나간다고 알림', '벌집으로' in pg.inner_text('#mpInfo'))
    pg.select_option('#mpKind', 'honey'); time.sleep(3)

    pg.check('#mpJoin'); time.sleep(3.5)
    jn = pg.evaluate("()=>__svgforge.model.ringCount")
    check('결합 구멍이 뚫림', jn > sheet_n, f'{sheet_n} → {jn}')
    pg.fill('#mpJoinN', '8'); pg.dispatch_event('#mpJoinN', 'change'); time.sleep(3)
    check('구멍 수를 바꾸면 따라감', pg.evaluate("()=>__svgforge.model.ringCount") > jn, f'{jn} → ' + str(pg.evaluate("()=>__svgforge.model.ringCount")))

    pg.check('#mdOn'); time.sleep(4); pg.select_option('#mdKind', 'press'); time.sleep(5)
    check('틀 안내에 재료', 'PETG' in pg.inner_text('#mdInfo'))
    with pg.expect_download() as d:
        pg.click('#btn3mf')
    f = os.path.join(OUT, 'sheet_join.3mf'); d.value.save_as(f); time.sleep(1.5)
    msg = pg.inner_text('#msg')
    check('저장 안내에 닫힌 메시', '닫힌 메시' in msg, msg[:90])
    b.close()

cfg = zipfile.ZipFile(f).read('Metadata/model_settings.config').decode()
objs = re.findall(r'<object id="\d+">\s*<metadata key="name" value="([^"]*)"', cfg)
plates = re.findall(r'plater_name" value="([^"]*)"', cfg)
print(' 물건:', objs); print(' 판  :', plates)
check('본체·수틀·암틀·연결 부품이 따로', len(objs) == 4 and '연결 부품' in objs, str(objs))
check('판도 그만큼', len(plates) == len(objs))
body = re.search(r'<object id="\d+">\s*<metadata key="name" value="유령"/>(.*?)</object>', cfg, re.S).group(1)
check('닫힌 판 본체에 껍질 0', 'key="top_shell_layers" value="0"' in body and 'key="bottom_shell_layers" value="0"' in body)
check('닫힌 판 본체에 벌집 인필', 'value="honeycomb"' in body, str(re.findall(r'sparse_infill_\w+" value="([^"]*)"', body)))
mold = [blk for nm, blk in re.findall(r'<object id="\d+">\s*<metadata key="name" value="([^"]*)"/>(.*?)</object>', cfg, re.S) if '수틀' in nm][0]
check('틀에 전용 설정', 'key="layer_height" value="0.28"' in mold and 'value="grid"' in mold)
check('콘솔 오류 없음', not errs, str(errs[:2]))
print('\n실패 %d건' % bad if bad else '\n전부 통과')
sys.exit(1 if bad else 0)
