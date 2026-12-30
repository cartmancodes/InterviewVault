// The geo-cells sandbox. A square town on the floor, cut into square cells: a cell holding
// places is a bar as tall as its count, an empty one is flat. Every cell the search reads sits
// on an accent pad, with its bar in the accent on top, and carries its count. A cell holding a
// place inside the radius the search missed keeps its pale bar, outlined in the accent, and says
// how many it missed. The search point is a pale pin with a dark edge, so it shows over the
// accent, the bars and the floor alike, and the radius is a circle on the floor. Controls change
// only the model. Every frame the picture reads the model and moves toward it.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { counted } from '../model.js';
import { create, describe, tallyRows, LIMITS } from './geo-cells.model.js';

export const HOME = { yaw: -0.5, pitch: 0.95 };   // steep, so the bars in front hide little of the floor round the point
export const RADIUS = 4;           // the stage frames this radius (whole, so the floor grid is centred)
export const SIDE = 5.6;           // the map's side on the floor: its corners stay on the stage at the steepest tilt
export const TALL = 1.6;           // full height: the fullest cell stands this high
const FLAT = 0.03;          // an empty cell is a flat tile
export const FILL = 0.62;          // a bar's share of its cell, across and deep
export const TOP = TALL + 0.3;     // the pin's head sits above the tallest bar
export const CENTER = [0, 0.3, 0]; // the middle of the map, raised toward the middle of the bars
const RATE = 12;            // easing per second
const LABELLED = 8;         // labels on the cells only while a side has at most this many cells
const ARC = 96;             // pieces of the radius circle
const MOST = (LIMITS.side / LIMITS.cellStops.at(-1)) ** 2;
// The most cells that can hold missed places: a missed place is inside the radius, so its cell is
// one that the square round the largest circle meets at the finest cut.
export const MISSABLE = (Math.ceil(2 * LIMITS.radiusStops.at(-1) / LIMITS.cellStops.at(-1)) + 1) ** 2;
// Marker sizes: [CSS pixels, world units], whichever is larger, so a phone still shows them.
// EDGE is the pin's dark edge, FOOT the gap its stalk leaves above the point, so the cell under
// the point still shows when it is only a few pixels across, and OUTLINE the accent edges round a
// bar holding missed places.
export const HEAD = [12, 0.09];
const NEEDLE = [2, 0.014], EDGE = [1.5, 0.01], FOOT = [10, 0.06], OUTLINE = [2.5, 0.02], LINE = [1.5, 0.012], RIM = [3.5, 0.025];

const named = s => `${LIMITS.places} places on a ${LIMITS.side} km square, cut into ${counted(s.perSide() ** 2, 'cell')} of ${s.cell} km. Each bar's height is the places in its cell, on a scale where full height is ${counted(Math.max(...s.counts()), 'place')}. The cells the search reads are yellow, and a cell holding places it missed is outlined in yellow. The search point is a pin and its radius a circle on the floor. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid', home: HOME, center: CENTER });
  const own = kit.own, perUnit = stage.perUnit, add = object => (stage.scene.add(object), object);
  const m = new THREE.Matrix4(), v = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), up = new THREE.Vector3();
  const ink = new THREE.Color(BLUEPRINT.line), accent = new THREE.Color(ACCENT);
  const floor = q => (q / LIMITS.side - 0.5) * SIDE;   // a distance from the map's corner, on the floor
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
  const slots = Array.from({ length: MOST }, (_, i) => ({ i, x: 0, z: 0, h: 0, spot: 0, label: null }));

  // ---- the cells holding missed places: the twelve edges of each one's bar, as accent beams ----
  const piece = () => new THREE.BoxGeometry(1, 1, 1);
  const edges = many(piece(), 12 * MISSABLE, flat(ACCENT));

  // ---- the search: a pin at the point and the radius as a circle on the floor. Both are drawn on
  // top, pale inside a dark edge, so they show over the accent, the pale bars and the floor alike:
  // the stalk runs from the head down through any bar to just above the point. ----
  const needle = new THREE.CylinderGeometry(1, 1, 1, 8);
  needle.translate(0, 0.5, 0);
  const head = new THREE.ConeGeometry(1, 1, 16);
  head.rotateX(Math.PI).translate(0, 0.5, 0);   // the tip at the bottom, pointing down at the point
  const pin = [needle, needle, head, head].map((shape, k) => many(shape, 1, onTop(k % 2 ? BLUEPRINT.line : BLUEPRINT.stage), 3 + k));
  const circle = [many(piece(), ARC, onTop(BLUEPRINT.stage), 1), many(piece(), ARC, onTop(BLUEPRINT.line), 2)];

  // ---- the scale: a post as tall as full height, named with its number. It stands at the map's
  // leftmost corner as the reader sees it, so it never stands at the back where its name would
  // leave the stage, and the name runs inward from it. ----
  const facing = () => { right.set(eye.z, 0, -eye.x).normalize(); up.crossVectors(eye, right); };
  const post = own(new THREE.BufferGeometry());
  post.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, TALL, 0], 3));
  const pole = add(new THREE.LineSegments(post, own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }))));
  const corners = [-1, 1].flatMap(a => [-1, 1].map(b => new THREE.Vector3(a * SIDE / 2, 0, b * SIDE / 2)));
  pole.frustumCulled = false;   // it must be drawn every frame: it also finds the reader's direction
  let cam = null;
  const drawnFrom = new THREE.Vector3();   // where the camera stood for the last frame drawn
  pole.onBeforeRender = (renderer, scene, camera) => {   // three.js reads the matrix after this
    cam = camera;
    drawnFrom.copy(camera.position);
    camera.getWorldDirection(eye).negate();
    facing();
    pole.position.copy(corners.reduce((a, b) => (b.dot(right) < a.dot(right) ? b : a)));
    pole.updateMatrixWorld();
  };
  const lift = () => 11 / px / Math.max(0.3, Math.sqrt(1 - eye.y ** 2));   // the scale's name sits this far above its post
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
  let seen = -1, n = 0, counts = [], read = new Set(), missed = new Map(), full = 1, busy = true, snap = true;
  const ease = stage.easing(RATE), toward = ease.to;
  const across = () => SIDE / n * FILL;
  // A bar's top seen from the reader: half its width and half its height on the page, in pixels.
  const halfTop = () => [right, up].map(axis => across() / 2 * (Math.abs(axis.x) + Math.abs(axis.z)) * px);
  // A cell's label sits just clear of its bar's top: above it, else beside it on the left or the
  // right, level with the top's middle or with its lowest corner. It never lies on the top or the
  // bar, so it never covers the bar's outline.
  const BESIDE = [[0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]];
  const place = (s, k, at = v) => {
    const [hx, hy] = halfTop(), el = s.label.el, [a, b] = BESIDE[k];
    const dx = a * (hx + el.offsetWidth / 2 + 3), dy = b > 0 ? hy + el.offsetHeight / 2 + 3 : b * hy;
    return at.set(s.x, s.h, s.z).addScaledVector(right, dx / px).addScaledVector(up, dy / px);
  };
  const above = s => place(s, s.spot);

  // A cell the search read carries its count, and a cell holding missed places says how many, at
  // the coarser cuts only. Any other cell's height and the scale say enough. A label that would be
  // covered is hidden by declutter.
  const textOf = i => (n > LABELLED || i >= n * n ? '' : read.has(i) ? (counts[i] ? String(counts[i]) : '') : missed.has(i) ? `${missed.get(i)} missed` : '');
  function relabel() {
    for (const s of slots) {
      const text = textOf(s.i), kind = read.has(s.i) ? 'value' : 'missed';
      if (s.label && (!text || s.kind !== kind)) { s.label.remove(); s.label = null; }
      if (text && !s.label) { s.label = stage.label('', `sandbox-plate geo-${kind}`, () => above(s)); s.kind = kind; }
      if (s.label) s.label.el.textContent = text;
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
  // Where a point of the scene is on the page, as the last frame drew it.
  const q = new THREE.Vector3(), p = new THREE.Vector3(), mark = new THREE.Vector3();
  let page = null;
  const onPage = at => (q.copy(at).project(cam), [page.left + (q.x + 1) / 2 * page.width, page.top + (1 - q.y) / 2 * page.height]);
  const meets = (a, k) => a.left < k.right && k.left < a.right && a.top < k.bottom && k.top < a.bottom;
  const around = (x, y, rx, ry) => ({ left: x - rx, right: x + rx, top: y - ry, bottom: y + ry });
  // A label is hidden where a nearer bar stands in front of it, or where it would cover what wins:
  // the scale, the pin's name, the whole pin, the top of every bar holding missed places (its
  // outline), then the cells read, then the cells nearer the reader. Each spot a label tries is
  // worked out from the scene and the label's size alone, never from where it was, so the choice
  // cannot swing back and forth; a label with no free spot is dropped and the outlines stay.
  function declutter() {
    const values = slots.filter(s => s.label);
    if (!values.length || !cam) return;
    page = stage.el.getBoundingClientRect();
    const w = across() / 2, big = size(HEAD), rim = size(EDGE), half = (big * 0.45 + rim) * px + 3, [hx, hy] = halfTop(), t = Math.min(size(OUTLINE), w * 2 / 3) * px;
    const [x, top] = onPage(mark.set(now.x, TOP + big, now.z)), [, tip] = onPage(mark.setY(TOP)), [, fy] = onPage(mark.setY(0));
    const kept = [scale.el.getBoundingClientRect(), tag.el.getBoundingClientRect(),
      { left: x - half, right: x + half, top: top - half, bottom: tip + 3 }, around(x, (tip + fy) / 2, (size(NEEDLE) / 2 + rim) * px + 3, (fy - tip) / 2 + 8)];
    for (const i of missed.keys()) kept.push(around(...onPage(mark.set(slots[i].x, slots[i].h, slots[i].z)), hx + t, hy + t));
    const depth = s => s.x * eye.x + s.z * eye.z;
    values.sort((a, b) => read.has(b.i) - read.has(a.i) || depth(b) - depth(a));
    let moved = false;
    for (const s of values) {
      const k = BESIDE.findIndex((_, k) => {
        const box = around(...onPage(place(s, k, p)), s.label.el.offsetWidth / 2, s.label.el.offsetHeight / 2);
        if (slots.some(b => b.i < n * n && b !== s && b.h > p.y && blocks(b, p, w)) || kept.some(o => meets(box, o))) return false;
        kept.push(box);
        return true;
      });
      s.label.el.classList.toggle('is-hidden', k < 0);
      if (k >= 0 && k !== s.spot) { s.spot = k; moved = true; }
    }
    if (moved) stage.invalidate();   // draw the labels where they moved to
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
    missed = new Map(load.missedCells().map(c => [c.cell, c.missed]));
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
    // declutter sorted the labels for the view last drawn. A view that has turned since (in one
    // frame, under reduced motion) gets one more frame, so they are sorted for where it ended.
    const turned = !!cam && !cam.position.equals(drawnFrom);
    const fresh = seen !== load.version, resized = px !== perUnit();
    px = perUnit();
    if (fresh) rebuild();
    if (!fresh && !busy && !resized) return turned;   // only the view may have turned
    ease.begin(snap || stage.reducedMotion);
    const w = across();
    for (let i = 0; i < n * n; i++) {
      const s = slots[i];
      s.h = toward(s.h, counts[i] ? counts[i] / full * TALL : FLAT, dt);
      bars.setMatrixAt(i, m.makeScale(w, Math.max(s.h, 1e-4), w).setPosition(s.x, 0, s.z));
    }
    for (const k of ['r', 'x', 'z']) now[k] = toward(now[k], goal[k], dt);
    // A missed cell's bar edges, no thicker than a third of the bar, so the bar stays pale inside.
    const t = Math.min(size(OUTLINE), w / 3);
    let b = 0;
    const beam = (x, y, z, sx, sy, sz) => edges.setMatrixAt(b++, m.makeScale(sx, sy, sz).setPosition(x, y, z));
    for (const i of missed.keys()) {
      const { x, z } = slots[i], h = slots[i].h, e = w / 2;
      for (const a of [-e, e]) {
        for (const c of [-e, e]) beam(x + a, h / 2, z + c, t, h + t, t);
        for (const y of [0, h]) { beam(x, y, z + a, w + t, t, t); beam(x + a, y, z, t, t, w + t); }
      }
    }
    edges.count = b;
    // The pin: a pale stalk and head, each over a dark one an edge wider all round.
    const thin = size(NEEDLE), big = size(HEAD), rim = size(EDGE), r = big * 0.45, foot = size(FOOT);
    pin[0].setMatrixAt(0, m.makeScale(thin + 2 * rim, TOP - foot + rim, thin + 2 * rim).setPosition(now.x, foot - rim, now.z));
    pin[1].setMatrixAt(0, m.makeScale(thin, TOP - foot, thin).setPosition(now.x, foot, now.z));
    pin[2].setMatrixAt(0, m.makeScale(r + 2 * rim, big + 3 * rim, r + 2 * rim).setPosition(now.x, TOP - 2 * rim, now.z));
    pin[3].setMatrixAt(0, m.makeScale(r, big, r).setPosition(now.x, TOP, now.z));
    const length = 2 * Math.PI * now.r / ARC * 1.1;
    circle.forEach((mesh, j) => {
      for (let k = 0; k < ARC; k++) {
        const a = k / ARC * 2 * Math.PI;
        m.makeRotationY(-a).scale(v.set(size(j ? LINE : RIM), 0.002, length));
        mesh.setMatrixAt(k, m.setPosition(now.x + now.r * Math.cos(a), 0.05, now.z + now.r * Math.sin(a)));
      }
    });
    busy = ease.moving;
    for (const mesh of [bars, edges, ...pin, ...circle]) mesh.instanceMatrix.needsUpdate = true;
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
