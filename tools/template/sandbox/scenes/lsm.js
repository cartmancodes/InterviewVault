// The lsm sandbox. A log-structured merge tree on a grid floor. At the front stands the memtable:
// a block as tall as the keys it holds, inside an outline as tall as the keys it flushes at. Behind
// it, one row per level on a pale pad, level 0 nearest, and each file a block in its row as tall as
// its keys, oldest on the left; a row with more files than fit thins its blocks. The places the
// last read checked are the accent. A flush or a merge moves the file it makes from where its keys
// were to its place in the row, then stops. Controls change only the model. Every frame the picture
// reads the model and moves toward it.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { counted } from '../model.js';
import { create, describe, tallyRows, LIMITS } from './lsm.model.js';

export const HOME = { yaw: -0.35, pitch: 0.85 };
export const RADIUS = 4;           // the stage frames this radius
export const CENTER = [0, 0.45, 0];  // the middle of the rows, raised toward the middle of the blocks
export const ROW = 5.4;            // a level's files share this length...
export const STEP = 0.8;           // ...and are never further apart than this
export const FILL = 0.7;           // a block's share of its slot, across
export const DEEP = 0.38;          // a block's depth
export const LANE = 0.55;          // a level's pad is this deep...
export const END = 0.15;           // ...and this much longer than the row at each end
export const RIM = 0.06;           // the memtable's outline stands this far outside its block
export const FRONT = 1.8;          // the memtable stands here, at x 0
export const rowZ = level => 0.7 - level * 0.85;   // level 0 nearest the memtable
export const TALL = 1.6;           // full height: the fullest file, or a full memtable, stands this high
export const PAD = 0.1;            // a level pad's opacity
const RATE = 10;                   // easing per second
const GAP = 4;                     // pixels between a label and what it names
const MEM = 'memtable';
const MOST = LIMITS.maxWrites / LIMITS.memtableStops[0];   // the most files there can be: one per flush

const heights = s => Math.max(s.memtable, ...s.levels().flat().map(f => f.keys));
function named(s) {
  const levels = s.levels(), held = s.memtableKeys().length;
  const rows = levels.map((files, l) => `${l ? files.length : counted(files.length, 'file')} on level ${l}`);
  const behind = rows.length ? `one row of files per level, level 0 nearest, newest on the right: ${rows.length > 1 ? `${rows.slice(0, -1).join(', ')} and ${rows.at(-1)}` : rows[0]}` : 'no files yet';
  return `An LSM tree. At the front, the memtable: ${held ? `a block as tall as the ${counted(held, 'key')} it holds` : 'empty'}, inside an outline as tall as the ${s.memtable} keys it flushes at. Behind it, ${behind}. Each block's height is the keys it holds, on a scale where full height is ${counted(heights(s), 'key')}. The places the last read checked are yellow. The controls and totals below describe it.`;
}

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid', home: HOME, center: CENTER });
  const own = kit.own, add = object => (stage.scene.add(object), object);
  const m = new THREE.Matrix4(), q = new THREE.Vector3();
  const ink = new THREE.Color(BLUEPRINT.line), accent = new THREE.Color(ACCENT);

  // ---- the blocks: one instanced box, the memtable's first. The top keeps the colour, the sides
  // are shaded, so a block reads as a solid and thin neighbours stay apart. ----
  const box = own(new THREE.BoxGeometry(1, 1, 1));
  box.translate(0, 0.5, 0);
  const normal = box.attributes.normal.array, shade = new Float32Array(normal.length);
  for (let k = 0; k < normal.length; k += 3) shade.fill(normal[k + 1] > 0.5 ? 1 : Math.abs(normal[k + 2]) > 0.5 ? 0.8 : 0.45, k, k + 3);
  box.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const bars = add(own(new THREE.InstancedMesh(box, own(new THREE.MeshBasicMaterial({ vertexColors: true })), MOST + 1)));
  bars.frustumCulled = false;   // its instances change with the model
  let cam = null;
  bars.onBeforeRender = (renderer, scene, camera) => { cam = camera; };   // for placing the labels
  const outline = add(kit.outline(box));
  const rows = [];   // a pale pad per level, made when the level first holds a file
  const pole = own(new THREE.BufferGeometry());
  pole.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, TALL, 0], 3));
  const post = add(new THREE.LineSegments(pole, own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }))));
  post.visible = false;   // like the scale's name, until declutter finds the name room

  // ---- view state, chased toward the model every frame ----
  const mem = { id: MEM, level: -1, x: 0, z: FRONT, w: STEP * FILL, h: 0, gx: 0, gz: FRONT, gw: STEP * FILL, gh: 0 };
  let blocks = new Map(), rim = 0, rimGoal = 0, levels = 0, seen = -1, busy = true, snap = true, w = 1, h = 1;
  const ease = stage.easing(RATE), toward = ease.to;

  function rebuild() {
    seen = load.version;
    const tree = load.levels(), kind = load.last?.kind, full = heights(load);
    const checked = new Set((load.lastRead()?.checked ?? []).map(p => p.id ?? MEM));
    const was = blocks, kept = new Set(tree.flat().map(f => f.id));
    // Where the keys of a file new to this write were: in the memtable, for a file on level 0, else
    // in the files merged away from the level above it.
    const from = l => [...was.values()].filter(b => b.level === l - 1 && !kept.has(b.id));
    const mean = (list, k) => list.reduce((t, b) => t + b[k], 0) / list.length;
    blocks = new Map();
    Object.assign(mem, { gh: load.memtableKeys().length / full * TALL, accent: checked.has(MEM) });
    rimGoal = load.memtable / full * TALL;
    tree.forEach((files, l) => {
      const step = Math.min(STEP, ROW / files.length), merged = l ? from(l) : [];
      files.forEach((f, i) => {
        const goal = { gx: -ROW / 2 + step * (i + 0.5), gz: rowZ(l), gw: step * FILL, gh: f.keys / full * TALL };
        let b = was.get(f.id);
        if (!b && kind !== 'write') b = { x: goal.gx, z: goal.gz, w: goal.gw, h: 0 };   // a new layout grows in place
        else if (!b) b = merged.length ? { x: mean(merged, 'x'), z: mean(merged, 'z'), w: mean(merged, 'w'), h: goal.gh } : { x: mem.x, z: mem.z, w: mem.w, h: goal.gh };
        blocks.set(f.id, Object.assign(b, goal, { id: f.id, level: l, accent: checked.has(f.id) }));
      });
    });
    levels = tree.length;
    for (let l = 0; l < levels; l++) {
      if (!rows[l]) {
        const pad = stage.pad({ opacity: PAD });
        for (const part of [pad.fill, pad.edge]) { part.position.set(0, 0.012, rowZ(l)); part.scale.set(ROW + 2 * END, 1, LANE); }
        rows[l] = { pad, name: name(`Level ${l}`) };
      }
    }
    rows.forEach((row, l) => { row.pad.fill.visible = row.pad.edge.visible = l < levels; });
    scale.el.textContent = `full height: ${counted(full, 'key')}`;
  }

  // ---- labels: each is placed afresh every frame from the drawing and its own size, beside what
  // it names and never on a block, the outline or another label. One with no room is dropped. ----
  const spots = new Map();
  function name(text, className = 'lsm-name') {
    const at = new THREE.Vector3(), label = stage.label(text, `sandbox-plate ${className}`, () => at);
    label.el.classList.add('is-hidden');
    spots.set(label, at);
    return label;
  }
  const scale = name('', 'lsm-scale'), memName = name('Memtable');
  const onPage = (x, y, z) => (q.set(x, y, z).project(cam), [(q.x + 1) / 2 * w, (1 - q.y) / 2 * h]);
  const around = list => ({ left: Math.min(...list.map(p => p[0])), right: Math.max(...list.map(p => p[0])), top: Math.min(...list.map(p => p[1])), bottom: Math.max(...list.map(p => p[1])) });
  const boxOf = (x, z, across, deep, tall) => around([-1, 1].flatMap(a => [-1, 1].flatMap(b => [0, tall].map(y => onPage(x + a * across / 2, y, z + b * deep / 2)))));
  const meets = (a, k) => a.left < k.right && k.left < a.right && a.top < k.bottom && k.top < a.bottom;
  function declutter() {
    if (!cam) return;
    cam.updateMatrixWorld();   // the view as this frame draws it
    w = stage.el.clientWidth; h = stage.el.clientHeight;
    const marks = [boxOf(mem.x, mem.z, mem.w + 2 * RIM, DEEP + 2 * RIM, rim)];
    for (const b of blocks.values()) if (b.h > 0.01) marks.push(boxOf(b.x, b.z, b.w, DEEP, b.h));
    const kept = [];
    const place = (label, tries, chosen) => {
      const el = label.el, ew = el.offsetWidth / 2, eh = el.offsetHeight / 2;
      const spot = tries(ew, eh).find(([x, y]) => {
        const r = { left: x - ew, right: x + ew, top: y - eh, bottom: y + eh };
        if (r.left < 2 || r.top < 2 || r.right > w - 2 || r.bottom > h - 2 || [...marks, ...kept].some(o => meets(r, o))) return false;
        return kept.push(r);
      });
      el.classList.toggle('is-hidden', !spot);
      if (spot) { spots.get(label).set(spot[0] / w * 2 - 1, 1 - spot[1] / h * 2, 0).unproject(cam); chosen?.(spot); }
    };
    // The scale first: a post as tall as full height at a corner of the rows, named just above its
    // top. The corners are tried from the reader's left, the name running inward, centred, then
    // outward. The post stands only with its name, and the other names keep off it.
    const back = rowZ(Math.max(levels, 1) - 1) - LANE / 2, edge = ROW / 2 + END, front = FRONT + DEEP / 2 + RIM;
    const posts = [[-edge, back], [edge, back], [-edge, front], [edge, front]].map(([x, z]) => [x, z, ...onPage(x, TALL, z)]).sort((a, b) => a[2] - b[2]);
    let stood = null;
    place(scale, (ew, eh) => posts.flatMap(p => {
      const inward = p[2] < w / 2 ? 1 : -1;
      return [inward, 0, -inward].map(k => Object.assign([p[2] + k * (ew + 2), p[3] - eh - 3], { p }));
    }), spot => { stood = spot.p; });
    post.visible = !!stood;
    if (stood) {
      post.position.set(stood[0], 0, stood[1]);
      marks.push(boxOf(stood[0], stood[1], 0, 0, TALL));
    }
    // The memtable's name, level with the middle of its outline on either side, or in front of it.
    const [outer] = marks, middle = (outer.top + outer.bottom) / 2;
    place(memName, (ew, eh) => [[outer.left - ew - GAP, middle], [outer.right + ew + GAP, middle], [(outer.left + outer.right) / 2, outer.bottom + eh + GAP]]);
    // Each level's name, level with its pad just past one end, the end on the reader's left first.
    rows.forEach((row, l) => {
      if (l >= levels) return row.name.el.classList.add('is-hidden');
      const ends = [-1, 1].map(s => around([-1, 1].map(b => onPage(s * (ROW / 2 + END), 0, rowZ(l) + b * LANE / 2)))).sort((a, b) => a.left - b.left);
      place(row.name, ew => ends.map((e, k) => [k ? e.right + ew + GAP : e.left - ew - GAP, (e.top + e.bottom) / 2]));
    });
  }

  stage.onFrame(dt => {
    const fresh = seen !== load.version;
    if (fresh) rebuild();
    let more = false;
    if (fresh || busy) {
      ease.begin(snap || stage.reducedMotion);
      let k = 0;
      for (const b of [mem, ...blocks.values()]) {
        b.x = toward(b.x, b.gx, dt); b.z = toward(b.z, b.gz, dt); b.w = toward(b.w, b.gw, dt, 0.0005); b.h = toward(b.h, b.gh, dt);
        bars.setMatrixAt(k, m.makeScale(Math.max(b.w, 1e-4), Math.max(b.h, 1e-4), DEEP).setPosition(b.x, 0, b.z));
        bars.setColorAt(k++, b.accent ? accent : ink);
      }
      bars.count = k;
      bars.instanceMatrix.needsUpdate = true;
      bars.instanceColor.needsUpdate = true;
      rim = toward(rim, rimGoal, dt);
      outline.scale.set(mem.w + 2 * RIM, Math.max(rim, 1e-4), DEEP + 2 * RIM);
      outline.position.set(mem.x, 0, mem.z);
      busy = ease.moving;
      snap = false;
      more = true;   // one more frame after the last move, so the labels are placed where it ended
    }
    declutter();
    return more;
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const write = controls.button(`Write ${LIMITS.batch} keys`, { action: 'write', primary: true });
  const read = controls.button('Read a key', { action: 'read' });
  const reset = controls.button('Reset', { action: 'reset' });
  const keys = n => `${n} keys`;
  const size = controls.stops({ name: 'memtable', label: 'Memtable size', stops: LIMITS.memtableStops, value: load.memtable, valueText: keys, format: keys });
  const compaction = controls.toggle({ name: 'compaction', label: 'Compaction', checked: load.compaction });
  const tally = controls.tally();
  const status = controls.status();
  controls.note(`Writes pick from ${LIMITS.keys} made-up keys, so some overwrite others. Real engines keep a write-ahead log and use Bloom filters to skip most files; neither is drawn.`);

  function change(act) {
    act();
    tally.set(tallyRows(load));
    status.set(describe(load));
    controls.limit(write, load.writes >= LIMITS.maxWrites, reset);
    controls.limit(read, !load.writes, reset);
    stage.el.setAttribute('aria-label', named(load));
    stage.invalidate();
  }
  write.addEventListener('click', () => change(() => load.write()));
  read.addEventListener('click', () => change(() => load.read()));
  reset.addEventListener('click', () => change(() => {
    load.reset();
    size.set(load.memtable); compaction.set(load.compaction);
  }));
  size.onChange(n => change(() => load.setMemtable(n)));
  compaction.onChange(on => change(() => load.setCompaction(on)));
  change(() => {});

  return {
    dispose() { stage.dispose(); },
  };
}
