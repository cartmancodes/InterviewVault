// The geo-cells sandbox. A square town on the floor, cut into square cells: a cell holding
// places is a bar as tall as its count, an empty one is flat. Every cell the search reads sits
// on an accent pad, with its bar in the accent on top. The search point is a pin and the radius
// a circle on the floor; once the picture settles, rings mark the places inside the radius the
// search missed. Controls change only the model. Every frame the picture reads the model and
// moves toward it.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { counted } from '../model.js';
import { create, describe, tallyRows, LIMITS } from './geo-cells.model.js';

const HOME = { yaw: -0.5, pitch: 0.95 };   // steep, so the bars in front hide little of the floor round the point
const RADIUS = 4;           // the stage frames this radius (whole, so the floor grid is centred)
const SIDE = 5.6;           // the map's side on the floor: its corners stay on the stage at the steepest tilt
const TALL = 1.6;           // full height: the fullest cell stands this high
const FLAT = 0.03;          // an empty cell is a flat tile
const FILL = 0.62;          // a bar's share of its cell, across and deep
const TOP = TALL + 0.3;     // the pin's head sits above the tallest bar
const CENTER = [0, 0.3, 0]; // the middle of the map, raised toward the middle of the bars
const RATE = 12;            // easing per second
const DIGIT = 7, PAD = 8;   // a value label is about this many pixels per digit, plus its padding
const LABELLED = 8;         // value labels only while a side has at most this many cells
const ARC = 96;             // pieces of the radius circle
const MOST = (LIMITS.side / LIMITS.cellStops.at(-1)) ** 2;
// Marker sizes: [CSS pixels, world units], whichever is larger, so a phone still shows them.
const NEEDLE = [2.5, 0.018], HEAD = [16, 0.12], RING = [4.5, 0.035], LINE = [2, 0.014], RIM = [5, 0.035];

const named = s => `${LIMITS.places} places on a ${LIMITS.side} km square, cut into ${counted(s.perSide() ** 2, 'cell')} of ${s.cell} km. Each bar's height is the places in its cell, on a scale where full height is ${counted(Math.max(...s.counts()), 'place')}. The cells the search reads are yellow, the search point is a pin and its radius a circle on the floor. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid', home: HOME, center: CENTER });
  const own = kit.own, perUnit = stage.perUnit, add = object => (stage.scene.add(object), object);
  const m = new THREE.Matrix4(), v = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), up = new THREE.Vector3();
  const ink = new THREE.Color(BLUEPRINT.line), accent = new THREE.Color(ACCENT);
  const floor = q => (q / LIMITS.side - 0.5) * SIDE;   // a distance from the map's corner, on the floor
  const places = load.places();
  let px = perUnit() || 1;
  const size = ([pixels, units]) => Math.max(pixels / px, units);
  // Instanced, so each kind of mark is one draw. A mark drawn on top shows through the bars.
  const many = (shape, n, material, order = 0) => {
    const mesh = add(own(new THREE.InstancedMesh(own(shape), own(material), n)));
    mesh.frustumCulled = false;   // its instances change with the model
    mesh.renderOrder = order;
    return mesh;
  };
  const flat = color => new THREE.MeshBasicMaterial({ color });
  const onTop = color => new THREE.MeshBasicMaterial({ color, depthTest: false });

  // ---- the town: a pale square, the cells' lines on it, and an accent pad under each cell read ----
  const ground = stage.pad({ opacity: 0.06 });
  for (const part of [ground.fill, ground.edge]) { part.position.set(0, 0.012, 0); part.scale.set(SIDE, 1, SIDE); }
  const lines = own(new THREE.BufferGeometry());
  lines.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((Math.sqrt(MOST) + 1) * 12), 3));
  add(new THREE.LineSegments(lines, own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line, transparent: true, opacity: 0.25 }))));
  const padFill = own(flat(ACCENT));
  const pads = Array.from({ length: 9 }, () => { const pad = stage.pad({ opacity: 1 }); pad.fill.material = padFill; return pad; });

  // ---- the cells: one instanced box per cell of the finest cut. The top keeps the colour,
  // the sides are shaded, so a bar reads as a solid. ----
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const normal = box.attributes.normal.array, shade = new Float32Array(normal.length);
  for (let k = 0; k < normal.length; k += 3) shade.fill(normal[k + 1] > 0.5 ? 1 : Math.abs(normal[k + 2]) > 0.5 ? 0.8 : 0.64, k, k + 3);
  box.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const bars = many(box, MOST, new THREE.MeshBasicMaterial({ vertexColors: true }));
  const slots = Array.from({ length: MOST }, (_, i) => ({ i, x: 0, z: 0, h: 0, label: null }));

  // ---- the search: a pin at the point, the radius as a circle on the floor, and a ring round each
  // place it missed. The circle and the rings are a dark band with a pale line inside, so they show
  // on the bars and on the floor alike. ----
  const needle = new THREE.CylinderGeometry(1, 1, 1, 8);
  needle.translate(0, 0.5, 0);
  const head = new THREE.ConeGeometry(1, 1, 16);
  head.rotateX(Math.PI).translate(0, 0.5, 0);   // the tip at the bottom, pointing down at the point
  // The stalk is drawn on top, so it runs from the head down to the point through any bar.
  const pin = [many(needle, 1, onTop(ACCENT), 3), many(head, 1, flat(ACCENT))];
  const piece = () => new THREE.BoxGeometry(1, 1, 1);
  const circle = [many(piece(), ARC, onTop(BLUEPRINT.stage), 1), many(piece(), ARC, onTop(BLUEPRINT.line), 2)];
  const hoop = tube => new THREE.TorusGeometry(1, tube, 6, 24).rotateX(Math.PI / 2);
  const rings = [many(hoop(0.4), LIMITS.places, onTop(BLUEPRINT.stage), 1), many(hoop(0.15), LIMITS.places, onTop(BLUEPRINT.line), 2)];

  // ---- the scale: a post as tall as full height, named with its number. It stands at the map's
  // leftmost corner as the reader sees it, so it never stands at the back where its name would
  // leave the stage, and the name runs inward from it. ----
  const facing = () => { right.set(eye.z, 0, -eye.x).normalize(); up.crossVectors(eye, right); };
  const post = own(new THREE.BufferGeometry());
  post.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, TALL, 0], 3));
  const pole = add(new THREE.LineSegments(post, own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }))));
  const corners = [-1, 1].flatMap(a => [-1, 1].map(b => new THREE.Vector3(a * SIDE / 2, 0, b * SIDE / 2)));
  pole.frustumCulled = false;   // it must be drawn every frame: it also finds the reader's direction
  pole.onBeforeRender = (renderer, scene, camera) => {   // three.js reads the matrix after this
    camera.getWorldDirection(eye).negate();
    facing();
    pole.position.copy(corners.reduce((a, b) => (b.dot(right) < a.dot(right) ? b : a)));
    pole.updateMatrixWorld();
  };
  const lift = () => 11 / px / Math.max(0.3, Math.sqrt(1 - eye.y ** 2));   // a label sits this far above what it names
  const scaleAt = at => at.copy(pole.position).setY(TALL + lift()).addScaledVector(right, (scale.el.offsetWidth / 2 + 2) / px);
  const scale = stage.label('', 'sandbox-plate geo-scale', () => scaleAt(v));
  // The pin's name sits just above its head, or, where that would cover the scale's name, above
  // that too, so it never covers the head. Where there is no room above, it sits beside the head,
  // on the side toward the middle of the stage.
  const now = { r: 0, x: 0, z: 0 }, goal = { r: 0, x: 0, z: 0 }, scaleSpot = new THREE.Vector3(), d = new THREE.Vector3();
  const middle = new THREE.Vector3(...CENTER);
  const tag = stage.label('search point', 'sandbox-plate geo-tag', () => {
    facing();
    const h = tag.el.offsetHeight, gap = (h + scale.el.offsetHeight) / 2 + 3;
    v.set(now.x, TOP + size(HEAD), now.z).addScaledVector(up, (h / 2 + 3) / px);
    const sideways = d.subVectors(v, scaleAt(scaleSpot)).dot(right) * px, high = d.dot(up) * px;
    if (Math.abs(sideways) < (tag.el.offsetWidth + scale.el.offsetWidth) / 2 + 3 && Math.abs(high) < gap) v.addScaledVector(up, (gap - high) / px);
    if (d.subVectors(v, middle).dot(up) * px + h / 2 + 2 > RADIUS * px) {
      v.set(now.x, TOP + size(HEAD) / 2, now.z);
      const side = d.subVectors(v, middle).dot(right) > 0 ? -1 : 1;
      v.addScaledVector(right, side * (tag.el.offsetWidth / 2 + size(HEAD) * 0.45 * px + 4) / px);
    }
    return v;
  });

  // ---- view state, chased toward the model every frame ----
  let seen = -1, n = 0, counts = [], read = new Set(), missed = [], full = 1, showValues = null, busy = true, snap = true;
  const ease = stage.easing(RATE), toward = ease.to;
  const across = () => SIDE / n * FILL;
  const above = s => v.set(s.x, s.h + lift(), s.z - across() / 2);

  // A cell's count is shown on its bar while the widest count fits between neighbours, and never
  // at the finer cuts.
  const fits = () => n <= LABELLED && SIDE / n * 0.85 * px >= String(full).length * DIGIT + PAD;
  function relabel() {
    showValues = fits();
    for (const s of slots) {
      const on = showValues && s.i < n * n && counts[s.i] > 0;
      if (on && !s.label) s.label = stage.label('', 'sandbox-plate geo-value', () => above(s));
      else if (!on && s.label) { s.label.remove(); s.label = null; }
      if (s.label) s.label.el.textContent = String(counts[s.i]);
    }
  }

  // Does the line from p toward the reader pass through bar b? (The slab test for a box.)
  let near = 0, far = Infinity;
  const slab = (from, step, lo, hi) => {
    if (Math.abs(step) < 1e-9) return from >= lo && from <= hi;
    const t1 = (lo - from) / step, t2 = (hi - from) / step;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
    return near <= far;
  };
  const blocks = (b, p, w) => {
    near = 0; far = Infinity;
    return slab(p.x, eye.x, b.x - w, b.x + w) && slab(p.y, eye.y, 0, b.h) && slab(p.z, eye.z, b.z - w, b.z + w);
  };
  // A count is hidden where a nearer bar stands in front of it, or where it would cover a label
  // that wins: the scale, the pin's head and its name, then the cells read, then the cells nearer
  // the reader. Reads where the last frame put them.
  function declutter() {
    const values = slots.filter(s => s.label);
    if (!values.length) return;
    const pinned = tag.el.getBoundingClientRect(), w = across() / 2;
    const kept = [scale.el.getBoundingClientRect(), { left: pinned.left, right: pinned.right, top: pinned.top, bottom: pinned.bottom + size(HEAD) * px * 1.2 }];
    const depth = s => s.x * eye.x + s.z * eye.z;
    values.sort((a, b) => read.has(b.i) - read.has(a.i) || depth(b) - depth(a));
    for (const s of values) {
      const box = s.label.el.getBoundingClientRect(), p = above(s);
      const covered = slots.some(b => b.i < n * n && b !== s && b.h > p.y && blocks(b, p, w))
        || kept.some(k => box.left < k.right && k.left < box.right && box.top < k.bottom && k.top < box.bottom);
      s.label.el.classList.toggle('is-hidden', covered);
      if (!covered) kept.push(box);
    }
  }

  function rebuild() {
    seen = load.version;
    if (load.perSide() !== n) {   // a new cut: its cells grow from the floor where they stand
      n = load.perSide();
      const ends = lines.attributes.position;
      for (let k = 0; k <= n; k++) {
        const q = -SIDE / 2 + k * SIDE / n;
        ends.setXYZ(4 * k, q, 0.04, -SIDE / 2); ends.setXYZ(4 * k + 1, q, 0.04, SIDE / 2);
        ends.setXYZ(4 * k + 2, -SIDE / 2, 0.04, q); ends.setXYZ(4 * k + 3, SIDE / 2, 0.04, q);
      }
      ends.needsUpdate = true;
      lines.setDrawRange(0, 4 * (n + 1));
      for (const s of slots) Object.assign(s, { h: 0, x: floor(((s.i % n) + 0.5) * load.cell), z: floor((Math.floor(s.i / n) + 0.5) * load.cell) });
      bars.count = n * n;
    }
    counts = load.counts();
    full = Math.max(...counts);
    const cells = load.read();
    read = new Set(cells);
    missed = load.search().missedIds.map(id => places[id]);
    const p = load.point();
    Object.assign(goal, { r: load.radius / LIMITS.side * SIDE, x: floor(p.x), z: floor(p.y) });
    pads.forEach((pad, k) => {
      const s = slots[cells[k]];
      for (const part of [pad.fill, pad.edge]) {
        part.visible = !!s;
        if (s) { part.position.set(s.x, 0.022, s.z); part.scale.set(SIDE / n, 1, SIDE / n); }
      }
    });
    for (let i = 0; i < n * n; i++) bars.setColorAt(i, read.has(i) ? accent : ink);
    bars.instanceColor.needsUpdate = true;
    scale.el.textContent = `full height: ${counted(full, 'place')}`;
    relabel();
  }

  stage.onFrame(dt => {
    declutter();
    const fresh = seen !== load.version, resized = px !== perUnit();
    px = perUnit();
    if (fresh) rebuild();
    else if (fits() !== showValues) relabel();   // the stage was resized
    if (!fresh && !busy && !resized) return false;   // only the view may have turned
    ease.begin(snap || stage.reducedMotion);
    const w = across();
    for (let i = 0; i < n * n; i++) {
      const s = slots[i];
      s.h = toward(s.h, counts[i] ? counts[i] / full * TALL : FLAT, dt);
      bars.setMatrixAt(i, m.makeScale(w, Math.max(s.h, 1e-4), w).setPosition(s.x, 0, s.z));
    }
    for (const k of ['r', 'x', 'z']) now[k] = toward(now[k], goal[k], dt);
    const thin = size(NEEDLE), big = size(HEAD);
    pin[0].setMatrixAt(0, m.makeScale(thin, TOP, thin).setPosition(now.x, 0, now.z));
    pin[1].setMatrixAt(0, m.makeScale(big * 0.45, big, big * 0.45).setPosition(now.x, TOP, now.z));
    const length = 2 * Math.PI * now.r / ARC * 1.1;
    circle.forEach((mesh, j) => {
      for (let k = 0; k < ARC; k++) {
        const a = k / ARC * 2 * Math.PI;
        m.makeRotationY(-a).scale(v.set(size(j ? LINE : RIM), 0.002, length));
        mesh.setMatrixAt(k, m.setPosition(now.x + now.r * Math.cos(a), 0.05, now.z + now.r * Math.sin(a)));
      }
    });
    busy = ease.moving;
    const r = size(RING);
    for (const mesh of rings) {
      mesh.count = busy ? 0 : missed.length;   // once the picture has settled
      missed.forEach((q, k) => mesh.setMatrixAt(k, m.makeScale(r, r, r).setPosition(floor(q.x), 0.06, floor(q.y))));
    }
    for (const mesh of [bars, ...pin, ...circle, ...rings]) mesh.instanceMatrix.needsUpdate = true;
    snap = false;
    return true;   // one more frame after the last move, so the labels are sorted where they ended
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const move = controls.button('Move the search point', { action: 'move', primary: true });
  const reset = controls.button('Reset', { action: 'reset' });
  const km = n => `${n} km`, cells = n => `${n} km cells`;
  const cell = controls.stops({ name: 'cell', label: 'Precision (cell size)', stops: LIMITS.cellStops, value: load.cell, valueText: cells, format: cells });
  const radius = controls.stops({ name: 'radius', label: 'Search radius', stops: LIMITS.radiusStops, value: load.radius, valueText: km, format: km });
  const neighbours = controls.toggle({ name: 'neighbours', label: 'Read the 8 neighbouring cells', checked: load.neighbours });
  const tally = controls.tally();
  const status = controls.status();
  controls.note(`A made-up town of ${LIMITS.places} places, ${LIMITS.side} km across: most are in the centre and the rest are spread thin. The grid is square so it can be seen; real geohash cells are rectangles whose size depends on latitude.`);

  function change(act) {
    act();
    tally.set(tallyRows(load));
    status.set(describe(load));
    stage.el.setAttribute('aria-label', named(load));
    stage.invalidate();
  }
  move.addEventListener('click', () => change(() => load.moveSpot()));
  reset.addEventListener('click', () => change(() => {
    load.reset();
    cell.set(load.cell); radius.set(load.radius); neighbours.set(load.neighbours);
  }));
  cell.onChange(n => change(() => load.setCell(n)));
  radius.onChange(n => change(() => load.setRadius(n)));
  neighbours.onChange(on => change(() => load.setNeighbours(on)));
  change(() => {});

  return {
    dispose() { stage.dispose(); },
  };
}
