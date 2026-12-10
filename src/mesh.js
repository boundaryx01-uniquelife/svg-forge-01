import { VERSION } from './version.js';
// 입체 파트 → 3D 지오메트리, STL / 3MF 내보내기
import * as THREE from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildParts, beveledSolid } from './solid.js';
import { buildKeycap } from './keycap.js';
import { buildMold, buildPressMold, patternFor, pressDome, buildJoinParts } from './mold.js';

/** 파트(도형+높이) → 지오메트리 */
export function partGeometry(part) {
  if (part.geom) return part.geom;
  if (part.paths) {
    // 모서리 다듬기 없으면 아주 작은 크기 → 층이 하나로 합쳐져 그냥 기둥. (자체 삼각분할 + T자 이음 보정으로 항상 닫힌 메시)
    const pos = beveledSolid(part.paths, part.z0, part.z1, part.bevel || { type: 'chamfer', size: 0.001 });
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    return g;
  }
  const h = Math.max(0.01, part.z1 - part.z0);
  const geos = [];
  for (const s of part.shapes) {
    if (s.outer.length < 3) continue;
    const shape = new THREE.Shape(s.outer.map(([x, y]) => new THREE.Vector2(x, y)));
    for (const hl of s.holes) if (hl.length >= 3) shape.holes.push(new THREE.Path(hl.map(([x, y]) => new THREE.Vector2(x, y))));
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1, steps: 1 });
    if (part.z0) g.translate(0, 0, part.z0);
    geos.push(g);
  }
  if (!geos.length) return null;
  const g = geos.length === 1 ? geos[0] : mergeGeometries(geos);
  geos.forEach((x) => x !== g && x.dispose());
  return g;
}

/** 모델 + 3D 옵션 → [{name, color, geometry, z1, role}] */
export function buildPartGeometries(model, opts) {
  const md = opts.mold && opts.mold.on ? opts.mold : null;
  const { parts, info } = opts.keycap && opts.keycap.on ? buildKeycap(model, opts) : buildParts(model, opts);
  const out = [];
  if (!(md && md.out === 'mold')) {
    for (const p of parts) {
      const g = partGeometry(p);
      if (g) out.push({ name: p.name, color: p.color, geometry: g, z0: p.z0, z1: p.z1, role: p.role, shapes: p.shapes, layer: p.layer });
    }
  }
  if (md) {
    const src = md.sil || model; // 틀은 무늬가 아니라 원래 실루엣 기준
    const shiftX = md.out === 'both' ? model.width + Math.max(6, md.flange * 2) : 0;
    let r;
    if (md.kind === 'press') {
      // 두 짝을 나란히: 본체 오른쪽에 수틀, 그 오른쪽에 암틀
      const step = model.width + md.flange * 2 + 6;
      r = buildPressMold(src, { ...md, out: md.pair, gapX: step });
      if (shiftX) for (const p of r.parts) p.geom.translate(shiftX, 0, 0);
      if (r.info.bbox && shiftX) r.info.bbox = [r.info.bbox[0] + shiftX, r.info.bbox[1], r.info.bbox[2] + shiftX, r.info.bbox[3]];
    } else {
      const ribs = md.ribH > 0.01 ? patternFor(src, md.pattern || {}) : [];
      r = buildMold(src, { ...md, ribs, shiftX });
    }
    for (const p of r.parts) out.push({ name: p.name, color: p.color, geometry: p.geom, z0: p.z0, z1: p.z1, role: p.role });
    info.mold = r.info;
    // 두 장을 붙일 연결 부품 — 본체 오른쪽에 나란히
    for (const jp of buildJoinParts({ ...md, thickness: opts.thickness, joinX: (r.info.bbox ? r.info.bbox[2] : model.width) + 8, joinY: 0 }))
      out.push({ name: jp.name, color: jp.color, geometry: jp.geom, z0: jp.z0, z1: jp.z1, role: jp.role });
    if (r.info.bbox) { // 카메라·치수가 몰드까지 포함하도록 범위를 넓힘
      const b = info.bbox || [0, 0, model.width, model.height];
      const mb = r.info.bbox;
      info.bbox = [Math.min(b[0], mb[0]), Math.min(b[1], mb[1]), Math.max(b[2], mb[2]), Math.max(b[3], mb[3])];
      info.size = [info.bbox[2] - info.bbox[0], info.bbox[3] - info.bbox[1], Math.max((info.size || [0, 0, 0])[2] || 0, r.info.size[2])];
    }
  }
  if (!md && opts.mold && opts.mold.join && opts.mold.join.on) {
    // 틀 없이 결합 구멍만 켠 경우에도 끼울 핀·너트를 같이 만든다
    for (const jp of buildJoinParts({ ...opts.mold, thickness: opts.thickness, joinX: model.width + 8, joinY: 0 }))
      out.push({ name: jp.name, color: jp.color, geometry: jp.geom, z0: jp.z0, z1: jp.z1, role: jp.role });
  }
  out.info = info;
  return out;
}

/** 성형 미리보기(3D)용 장면 — 본체(무늬 그대로)·수틀·암틀을 제자리에 겹쳐 돌려준다 */
export function buildPressScene(model, opts) {
  const md = opts.mold;
  if (!md || !md.on || md.kind !== 'press') return null;
  const src = md.sil || model;
  const dome = pressDome(src, md);
  if (!dome) return null;
  const bodyParts = buildParts(model, { ...opts, mold: null });
  const body = [];
  for (const p of bodyParts.parts) {
    const g = partGeometry(p);
    if (g) body.push({ color: p.color, geometry: g });
  }
  const mk = (which) => {
    const r = buildPressMold(src, { ...md, out: which, gapX: 0 });
    const gs = r.parts.map((x) => x.geom).filter(Boolean);
    if (!gs.length) return null;
    return gs.length === 1 ? gs[0] : mergeGeometries(gs);
  };
  return { body, male: mk('maleOnly'), female: mk('femaleOnly'), dome };
}

/** 바이너리 STL Blob (단위 mm, 모든 파트를 한 파일로) */
export function buildStlBlob(model, opts) {
  const parts = buildPartGeometries(model, opts);
  if (!parts.length) return null;
  const check = partsCheck(parts);
  const merged = parts.length === 1 ? parts[0].geometry : mergeGeometries(parts.map((l) => l.geometry));
  // STL 은 파트를 한 덩어리로 합친다 → 맞닿은 파트는 면 4개가 모서리를 같이 써서, 파트가 각각 닫혀 있어도 합친 메시는 안 닫힌다
  check.merged = parts.length > 1 && check.open === 0 ? openEdges(merged) : check.open;
  const mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const dv = new STLExporter().parse(mesh, { binary: true });
  parts.forEach((l) => l.geometry.dispose());
  merged.dispose();
  const blob = new Blob([dv], { type: 'model/stl' });
  blob.check = check;
  return blob;
}

// ---------- 3MF ----------

const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const num = (v) => {
  const s = v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
};

/** 지오메트리 → 정점 공유 메시 {verts: Float32Array, tris: Uint32Array} */
function indexedMesh(geometry) {
  const g = geometry.clone();
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4);
  const pos = m.getAttribute('position').array;
  let idx = m.getIndex();
  idx = idx ? idx.array : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  // 면적 0 삼각형 제거
  const tris = [];
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    if (a === b || b === c || a === c) continue;
    tris.push(a, b, c);
  }
  g.dispose();
  m.dispose();
  return { verts: pos, tris: Uint32Array.from(tris) };
}

/** 3MF 문서 파일들 {경로: 문자열}. 파트마다 개별 객체 + 이를 묶은 조립 객체 1개 */
/** 틀 출력 설정 — 틀은 도구라 빠르고 튼튼하게. PETG 처럼 열에 견디는 재료를 권한다 */
const MOLD_SET = {
  layer_height: '0.28',
  wall_loops: '3',
  top_shell_layers: '5',
  bottom_shell_layers: '3',
  sparse_infill_pattern: 'grid',
  sparse_infill_density: '15%',
};
/** '닫힌 판' 으로 낼 때 — 껍질을 0 으로 둬야 인필 무늬가 그대로 보인다 (이게 핵심) */
const sheetSet = (infill, density) => ({
  top_shell_layers: '0',
  bottom_shell_layers: '0',
  wall_loops: '2',
  sparse_infill_pattern: infill || 'honeycomb',
  sparse_infill_density: (density || 30) + '%',
});
/** 파트 → 물건 묶음. 틀이 없으면 예전처럼 한 덩어리로 둔다 */
function groupParts(parts, objs, title, opts) {
  const sheet = opts && opts.sheet && opts.sheet.on ? sheetSet(opts.sheet.infill, opts.sheet.density) : null;
  const molds = parts.map((p, i) => (p.role === 'mold' ? i : -1)).filter((i) => i >= 0);
  if (!molds.length && !parts.some((p) => p.role === 'joint')) return [{ name: title, objs, set: sheet }];
  const out = [];
  const bodyIdx = parts.map((p, i) => (p.role === 'mold' || p.role === 'joint' ? -1 : i)).filter((i) => i >= 0);
  if (bodyIdx.length) out.push({ name: title, objs: bodyIdx.map((i) => objs[i]), set: sheet });
  // 틀은 이름이 같은 것끼리 (수틀·암틀·몰드)
  const by = new Map();
  for (const i of molds) {
    const k = parts[i].name || '틀';
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(objs[i]);
  }
  for (const [name, list] of by) out.push({ name, objs: list, set: MOLD_SET });
  const joint = parts.map((p, i) => (p.role === 'joint' ? objs[i] : null)).filter(Boolean);
  if (joint.length) out.push({ name: '연결 부품', objs: joint, set: null });
  return out;
}

/** 메시가 닫혀 있는지 — 모서리를 두 면이 나눠 쓰지 않으면 샌 것.
 *  내보낼 때 한 번 세어 보여 준다 (슬라이서가 "모델 복구" 를 띄울 파일인지 알 수 있게). */
export function openEdges(geometry) {
  const p = geometry.getAttribute('position').array;
  const n = p.length / 9;
  if (n > 400000) return -1;                       // 너무 크면 재지 않는다
  const E = new Map();
  const key = (i) => `${p[3 * i].toFixed(3)},${p[3 * i + 1].toFixed(3)},${p[3 * i + 2].toFixed(3)}`;
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 3; e++) {
      const a = key(3 * t + e), b = key(3 * t + ((e + 1) % 3));
      const k = a < b ? a + '|' + b : b + '|' + a;
      E.set(k, (E.get(k) || 0) + 1);
    }
  }
  let o = 0;
  for (const v of E.values()) if (v !== 2) o++;
  return o;
}
/** 이미 만든 파트들의 닫힘 상태 → { parts, open } (open < 0 이면 재지 않음) — 내보낼 때 만든 지오메트리를 그대로 잰다 */
function partsCheck(parts) {
  let open = 0;
  for (const p of parts) {
    const n = openEdges(p.geometry);
    if (n < 0) { open = -1; break; }
    open += n;
  }
  return { parts: parts.length, open };
}
/** 내보낼 파트들의 닫힘 상태 → { parts, open } (open < 0 이면 재지 않음) */
export function meshCheck(model, opts) {
  const parts = buildPartGeometries(model, opts);
  const r = partsCheck(parts);
  for (const p of parts) p.geometry.dispose();
  return r;
}

export function build3mfFiles(model, opts, title = 'SVG Forge') {
  const parts = buildPartGeometries(model, opts);
  if (!parts.length) return null;
  const colors = parts.map((p) => p.color.toUpperCase());
  // 같은 색 = 같은 필라멘트(압출기) 번호
  const extruderOf = new Map();
  for (const c of colors) if (!extruderOf.has(c)) extruderOf.set(c, extruderOf.size + 1);

  const check = partsCheck(parts);
  const objs = [];
  let body = '';
  parts.forEach((p, i) => {
    const id = i + 2;
    const { verts, tris } = indexedMesh(p.geometry);
    const vs = [];
    for (let k = 0; k < verts.length; k += 3) vs.push(`<vertex x="${num(verts[k])}" y="${num(verts[k + 1])}" z="${num(verts[k + 2])}"/>`);
    const ts = [];
    for (let k = 0; k < tris.length; k += 3) ts.push(`<triangle v1="${tris[k]}" v2="${tris[k + 1]}" v3="${tris[k + 2]}"/>`);
    body += `  <object id="${id}" type="model" name="${xmlEsc(p.name)}" pid="1" pindex="${i}">\n   <mesh>\n    <vertices>${vs.join('')}</vertices>\n    <triangles>${ts.join('')}</triangles>\n   </mesh>\n  </object>\n`;
    objs.push({ id, name: p.name, extruder: extruderOf.get(colors[i]) });
    p.geometry.dispose();
  });
  // 파트를 '물건' 단위로 묶는다 — 본체 한 덩어리, 틀은 짝마다 따로.
  // 슬라이서(Bambu Studio·OrcaSlicer)의 출력 설정은 물건 단위라,
  // 본체와 틀에 다른 설정을 실으려면 한 물건에 다 넣으면 안 된다.
  const groups = groupParts(parts, objs, title, opts);
  const mats = colors.map((c, i) => `<base name="${xmlEsc(parts[i].name)}" displaycolor="${c}FF"/>`).join('');
  let asmId = parts.length + 2;
  for (const g of groups) g.id = asmId++;
  const modelXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n' +
    ` <metadata name="Title">${xmlEsc(title)}</metadata>\n <metadata name="Application">SVG Forge ${VERSION} by uniquelife (made with Claude)</metadata>\n` +
    ' <resources>\n' +
    `  <basematerials id="1">${mats}</basematerials>\n` +
    body +
    groups.map((g) => `  <object id="${g.id}" type="model" name="${xmlEsc(g.name)}"><components>${g.objs.map((o) => `<component objectid="${o.id}"/>`).join('')}</components></object>\n`).join('') +
    ' </resources>\n' +
    ` <build>${groups.map((g) => `<item objectid="${g.id}"/>`).join('')}</build>\n` +
    '</model>\n';
  // Bambu Studio / OrcaSlicer: 물건별 출력 설정 + 파트별 필라멘트 번호 + 판 나누기.
  // 설정을 같이 실어 보내면 학생이 슬라이서에서 아무것도 안 건드려도 제대로 나온다.
  const cfg =
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    groups.map((g) =>
      `  <object id="${g.id}">\n    <metadata key="name" value="${xmlEsc(g.name)}"/>\n    <metadata key="extruder" value="1"/>\n` +
      Object.entries(g.set || {}).map(([k, v]) => `    <metadata key="${k}" value="${xmlEsc(String(v))}"/>\n`).join('') +
      g.objs.map((o) => `    <part id="${o.id}" subtype="normal_part">\n      <metadata key="name" value="${xmlEsc(o.name)}"/>\n      <metadata key="extruder" value="${o.extruder}"/>\n    </part>\n`).join('') +
      '  </object>\n').join('') +
    (groups.length > 1
      ? groups.map((g, i) =>
          `  <plate>\n    <metadata key="plater_id" value="${i + 1}"/>\n    <metadata key="plater_name" value="${xmlEsc(g.name)}"/>\n` +
          `    <model_instance>\n      <metadata key="object_id" value="${g.id}"/>\n      <metadata key="instance_id" value="0"/>\n    </model_instance>\n  </plate>\n`).join('')
      : '') +
    '</config>\n';
  const ct =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n' +
    ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n' +
    ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n' +
    ' <Default Extension="config" ContentType="text/xml"/>\n</Types>\n';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n' +
    ' <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n';
  return {
    files: { '[Content_Types].xml': ct, '_rels/.rels': rels, '3D/3dmodel.model': modelXml, 'Metadata/model_settings.config': cfg },
    filaments: [...extruderOf.entries()].map(([color, n]) => ({ n, color })),
    check,
  };
}

// ---------- ZIP (deflate, 브라우저 내장 압축) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function deflateRaw(data) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const res = new Response(new Blob([data]).stream().pipeThrough(cs));
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return null;
  }
}

export async function zipFiles(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nameB = enc.encode(name);
    const crc = crc32(data);
    const comp = await deflateRaw(data);
    const method = comp ? 8 : 0;
    const payload = comp || data;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 이름
    lh.setUint16(8, method, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, payload.length, true);
    lh.setUint32(22, data.length, true);
    lh.setUint16(26, nameB.length, true);
    chunks.push(new Uint8Array(lh.buffer), nameB, payload);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, method, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, payload.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, nameB.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameB);
    offset += 30 + nameB.length + payload.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'model/3mf' });
}

export async function build3mfBlob(model, opts, title) {
  const r = build3mfFiles(model, opts, title);
  if (!r) return null;
  const blob = await zipFiles(r.files);
  blob.filaments = r.filaments;
  blob.check = r.check;
  return blob;
}
