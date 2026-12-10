# SVG Forge — 작업 안내 (Claude용)

이미지·글자를 레이저 커팅(LightBurn·RDWorks)·3D 프린팅·키캡(MX)용
**SVG / DXF / STL / 3MF** 로 바꾸는 **단일 HTML 도구**.
제작: uniquelife · 저장소 `boundaryx01-uniquelife/svg-forge-01` · 배포 `https://svg-forge-01.netlify.app`

## ⚠ 폴더 주의
- **작업 폴더는 `/home/claude/svg-forge-01` 하나뿐이다.**
- `/home/claude/svg-forge` 는 **다른(옛) 저장소**(`foruniquelife00/svg-forge`)다. 여기서 고치면 배포에 반영되지 않는다.

## 빌드
```bash
npm ci                           # 컨테이너가 바뀌면 node_modules 가 사라지니 먼저 실행
node build.mjs                   # dist/svg-forge.html      (Potrace 포함 · GPL)
node build.mjs --no-potrace      # dist/svg-forge-nogpl.html (Netlify 가 쓰는 쪽)
```
- `dist/` 는 gitignore 대상. 커밋하지 않는다.
- 배포는 **푸시하면 Netlify 가 자동**으로 한다(`netlify.toml`):
  `npm ci && node build.mjs --no-potrace && cp dist/svg-forge-nogpl.html site/index.html`
- Netlify MCP 연결은 **다른 계정**이라 이 프로젝트가 안 보인다. 배포 확인은 라이브 URL 을 직접 가져와서 한다.

## 테스트
```bash
node test/mold_check.mjs test/mold_solid.mjs   # (각각 따로 실행)
node test/patfill.mjs ; node test/press_check.mjs ; node test/kc_round.mjs
node test/dxf_check.mjs ; node test/shape_check.mjs ; node test/print_check.mjs
python3 test/watertight.py ; python3 test/sheet_join.py     # trimesh 필요
pip install --break-system-packages trimesh lib3mf
```
- Playwright·Chromium 은 사전 설치됨. `playwright install` 을 **다시 실행하지 말 것**.
- Node 쪽 Playwright: `require('/opt/node22/lib/node_modules/playwright')`. Python 쪽은 없으면 `pip install playwright networkx scipy` 후
  `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers` (브라우저 판 번호가 다르면 `chromium_headless_shell-<번호>` 심볼릭 링크)
- 12-10 수정 회귀 검사: `node test/fix_1210.cjs`
- 브라우저 실행 인자: `['--use-gl=swiftshader','--enable-unsafe-swiftshader']`
- 테스트 훅: `window.__svgforge`(상태) · `window.__edit(op)` · `window.__press()`
- **번들 안의 한국어는 `\uXXXX` 대문자 16진수로 escape** 된다 → 한글로 grep 하면 안 잡힌다. 동작 테스트로 확인할 것.
- 원래부터 깨져 있는 테스트(내 변경과 무관): `bevel_check` `bevel_clamp` `hole_mesh_check` `solid_check`(폰트 파일 없음), `colhole` `v3_check`(옛 경로·임시파일 없음).

## 코드 지도 (`src/`)
| 파일 | 역할 |
|---|---|
| `app.js` | UI 전체 · 상태 `S` · 2D 렌더 · 옵션 수집(`solidOpts` 등) |
| `template.html` | 화면 마크업·CSS (옵션 칸은 여기에 추가) |
| `edit.js` | 편집 조작 되돌리기 가능한 op 재생(`applyEdits`) |
| `layout.js` | 조각 배치(`groupsOf`·`applyLayout`·`spreadMoves`) |
| `mold.js` | 성형 틀·무늬 7종·결합 구멍·연결 핀/너트 |
| `solid.js` | **`loftSolid(slabs)` — 층을 쌓아 닫힌 솔리드 하나로 만드는 유일한 경로** |
| `keycap.js` | MX 키캡(스템·모서리 다듬기) |
| `mesh.js` | STL/3MF 출력 · 3MF 에 슬라이서 설정 싣기 · `meshCheck`/`openEdges` |
| `export.js` | SVG·DXF 출력(DXF 단위·색 번호) |
| `samples.js` | 내장 샘플 도형(여러 색 파트) |

### 꼭 알아야 할 것
- Clipper 는 `SC=1000`(mm→µm). **`pftEvenOdd` / `pftNonZero` 구분이 버그의 단골**이다.
- `simpleShapes()` 는 스스로 닿는 윤곽을 **+2µm 넓혀** 치유한다(좁히면 몸체가 쪼개진다).
- `openEdges()` 판정은 `v !== 2`. (`v % 2 === 1` 은 4개가 공유하는 모서리를 놓친다 — 실제로 놓쳤던 적 있음)
- 층 쌓기는 `loftSolid` 로만. 레이어별 솔리드를 따로 만들어 합치면 메시가 열린다.
- 3MF 의 파트별 프린트 설정은 **`<object>` 를 나눠야** 먹는다(`Metadata/model_settings.config`, Bambu·Orca 확장).

## 작업 방식 (사용자 요청)
- **작업 일지는 항상 노션에도 올린다** — `docs/WORKLOG.md`·`CHANGELOG.md` 갱신 + 노션 「Claude 작업 일지」 DB `353f5739-68c7-4872-8dd1-0918b0ad047a`
- 터미널 명령은 **PowerShell 문법**으로 알려준다(사용자 PC 는 Windows).
- 설명은 짧고 직접적으로. 상세·근거·표는 물어볼 때만.
- 웹 페이지를 새로 만들 때는 **디자인 3안을 먼저** 보여주고 고르게 한다. 밝은 쪽 선호.

## 남은 일
- `docs/WORKLOG.md` 의 **「남은 일 / 확인 필요」** 와 **「2026-10-23 · 아직 안 고친 것」** 표 참고.
- 사용자만 할 수 있는 실물 확인: Bambu Studio 에서 3MF 파트별 설정·플레이트 적용 여부 / 연결 핀·너트 공차(핀 Ø−0.15, 너트 안지름 −0.35) / 바닥까지 내린 키캡 스템이 스위치에 끼워지는지.
