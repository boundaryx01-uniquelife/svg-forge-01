// 2026-12-10 점검 버그 수정 회귀 검사 (node test/fix_1210.cjs) — 결과물은 /tmp/verify 에
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const APP = 'file:///home/claude/svg-forge-01/dist/svg-forge-nogpl.html';
const ok = (c, m, x = '') => console.log((c ? 'OK  ' : 'FAIL') + ' ' + m + ' ' + x);
async function idle(pg, t = 60000) {
  await pg.waitForTimeout(300);
  await pg.waitForFunction(() => !/처리 중|Processing/.test(document.querySelector('#status').innerText), null, { timeout: t });
  await pg.waitForTimeout(300);
}
async function setv(pg, id, v) { await pg.evaluate(([id, v]) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]); }
async function dl(pg, sel) { const [d] = await Promise.all([pg.waitForEvent('download', { timeout: 120000 }), pg.click(sel)]); const p = '/tmp/verify/' + d.suggestedFilename(); await d.saveAs(p); return p; }
fs.mkdirSync('/tmp/verify', { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const fresh = async () => { const pg = await b.newPage({ viewport: { width: 1366, height: 900 } }); const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); await pg.goto(APP); await pg.waitForTimeout(2000); pg.errs = errs; return pg; };
  // A2/A8 keycap + sample
  let pg = await fresh();
  await setv(pg, 'preset', 'keycap'); await idle(pg);
  await pg.click('.samp >> nth=0'); await idle(pg); await pg.waitForTimeout(800); await idle(pg);
  let st = await pg.evaluate(() => ({ w: __svgforge.model.width, h: __svgforge.model.height, wv: document.getElementById('width').value, msg: document.getElementById('msg').innerText }));
  ok(st.w < 12 && st.h < 12, 'A2 키캡+샘플 크기', JSON.stringify(st).slice(0, 200));
  // leaf tall sample: find sample with tallest aspect
  const n = await pg.$$eval('.samp', (x) => x.length);
  let worst = 0;
  for (let i = 0; i < n; i++) { await pg.click(`.samp >> nth=${i}`); await idle(pg); await pg.waitForTimeout(600); await idle(pg); const r = await pg.evaluate(() => [__svgforge.model.width, __svgforge.model.height, /잘립니다|cut off/.test(document.getElementById('kcInfo').innerText)]); if (r[2]) worst++; }
  ok(worst === 0, 'A8 모든 샘플이 윗면 안에', 'cut=' + worst);
  await setv(pg, 'preset', 'print3d'); await idle(pg);
  ok(parseFloat(await pg.inputValue('#width')) > 20, '키캡 끄면 너비 복원', await pg.inputValue('#width'));
  // A4 emoji
  await pg.click('#modeText'); await setv(pg, 'text', 'HELLO'); await idle(pg);
  await setv(pg, 'text', '😀'); await pg.waitForTimeout(1500); await idle(pg);
  st = await pg.evaluate(() => ({ m: !!__svgforge.model, dis: document.getElementById('btnStl').disabled, s: document.getElementById('status').innerText }));
  ok(!st.m && st.dis, 'A4 이모지면 저장 불가·옛 모델 없음', JSON.stringify(st));
  ok(pg.errs.length === 0, '페이지 오류 없음', pg.errs.join('|'));
  await pg.close();
  // A16 mode switch
  pg = await fresh();
  await pg.setInputFiles('#file', __dirname + '/fixtures/text.svg'); await idle(pg);
  const r0 = await pg.evaluate(() => __svgforge.model.ringCount);
  await pg.evaluate(() => __edit({ t: 'del', c: __svgforge.model.layers[0].color, i: 0 })); await idle(pg);
  const r1 = await pg.evaluate(() => __svgforge.model.ringCount);
  await pg.click('#modeText'); await idle(pg); await pg.click('#modeImage'); await idle(pg);
  const r2 = await pg.evaluate(() => [__svgforge.model.ringCount, __svgforge.edits.length]);
  ok(r2[0] === r1 && r2[1] === 1, 'A16 이미지→글자→이미지 편집 유지', `${r0}->${r1}->${r2}`);
  // A15 race
  pg.setInputFiles('#file', __dirname + '/fixtures/huge20000.png'); await pg.waitForTimeout(700);
  await pg.setInputFiles('#file', __dirname + '/fixtures/black.png'); await pg.waitForTimeout(8000); await idle(pg);
  ok(/black/.test(await pg.evaluate(() => __svgforge.img.name)), 'A15 마지막 파일이 이김', await pg.evaluate(() => __svgforge.img.name));
  // A17 ext image
  await pg.setInputFiles('#file', __dirname + '/fixtures/ext.svg'); await idle(pg);
  ok(/바깥 파일|outside files/.test(await pg.innerText('#msg')), 'A17 외부 이미지 안내', (await pg.innerText('#msg')).slice(0, 80));
  await pg.close();
  // A7 join only + A6 stl note + A20
  pg = await fresh();
  await setv(pg, 'preset', 'mold'); await idle(pg);
  await setv(pg, 'mpJoin', true); await idle(pg);
  await setv(pg, 'mdOn', false); await idle(pg);
  let f = await dl(pg, '#btn3mf'); await idle(pg);
  const z = require('child_process').execSync(`python3 -c "import zipfile,re;z=zipfile.ZipFile('${f}');print(re.findall(r'name=\\"([^\\"]+)\\"',z.read('3D/3dmodel.model').decode()))"`).toString();
  ok(/연결 핀/.test(z), 'A7 틀 없이 결합 구멍만 켜도 핀·너트', z.trim());
  await setv(pg, 'mpHow', 'sheet'); await idle(pg);
  f = await dl(pg, '#btnStl'); await pg.waitForTimeout(500);
  ok(/3MF로 저장하세요|save as 3MF/.test(await pg.innerText('#msg')), 'A20 닫힌 판 STL 경고');
  ok(!(await pg.evaluate(() => document.getElementById('btnStl').classList.contains('rec'))), 'A20 닫힌 판이면 STL 추천 안 함');

  await pg.close();
  pg = await fresh();
  await setv(pg, 'preset', 'keyring'); await idle(pg);
  await pg.click('.samp >> nth=3'); await idle(pg);
  f = await dl(pg, '#btnStl'); await pg.waitForTimeout(500);
  const m = await pg.innerText('#msg');
  ok(!/✅/.test(m) || /3MF를 쓰세요|Use 3MF/.test(m), 'A6 키링 STL 정직한 안내', m.slice(0, 120));
  // A19 mold samples warning
  await setv(pg, 'preset', 'mold'); await idle(pg);
  let warnN = 0;
  for (let i = 0; i < n; i++) { await pg.click(`.samp >> nth=${i}`); await idle(pg); if (/작은 구멍|small hole/i.test(await pg.innerText('#msg'))) warnN++; }
  ok(warnN === 0, 'A19 몰드 샘플 작은 구멍 경고 없음', 'n=' + warnN);
  // A5 big grid
  await setv(pg, 'mpKind', 'grid'); await idle(pg);
  const t0 = Date.now(); await setv(pg, 'width', '1000'); await idle(pg, 120000);
  ok(Date.now() - t0 < 20000, 'A5 1000mm 격자', ((Date.now() - t0) / 1000).toFixed(1) + 's ' + (await pg.innerText('#msg')).slice(0, 100));
  ok(pg.errs.length === 0, '페이지 오류 없음', pg.errs.join('|'));
  // A1 프로젝트 파일의 색 값으로 스크립트가 실행되면 안 된다
  pg = await fresh();
  await pg.setInputFiles('#projFile', __dirname + '/fixtures/evil.svgforge'); await pg.waitForTimeout(4000);
  ok(!(await pg.evaluate(() => window.__pwned)), 'A1 악성 프로젝트 색 값 차단');
  await b.close();
})();
