// The count-min sandbox. A grid of counters on a square floor: one row per hash and
// one bar per counter, as tall as its count. The probed item's counter in each row is
// the accent colour with a dark outline, and the lowest of them, its estimate, is
// labelled. Controls change only the model. Every frame the picture reads the model and
// moves toward it.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { create, describe, tallyRows, LIMITS } from './count-min.model.js';

const ROW = 6.4;            // a row's columns share this length...
const STEP = 1.4;           // ...and are never further apart than this
const DEEP = 5;             // the rows share this depth...
const LANE = 1.4;           // ...and are never further apart than this
const FILL = 0.72;          // a bar's share of its cell, across and deep
const TALL = 3;             // full height: a counter at the model's scaleTop() stands this high
const FLAT = 0.03;          // an empty counter is a flat tile
const AT = { x: -0.1, z: 1.3 };   // where the grid sits, so the bars and row names are centred in the home view
const RATE = 12;            // easing per second
const RADIUS = 4, ACROSS = RADIUS * 8 / 3;   // the stage frames this radius, so a 4:3 view is this many units across
const DIGIT = 7, PAD = 8;   // a value label is about this many pixels per digit, plus its padding
const WIDE = LIMITS.widthStops.at(-1), ROWS = LIMITS.depthStops.at(-1);

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = word => word[0].toUpperCase() + word.slice(1);
const colStep = w => Math.min(STEP, ROW / w);
const laneStep = d => Math.min(LANE, DEEP / d);
const named = s => `${counted(s.depth, 'row')} of ${counted(s.width, 'counter')}. Each bar's height is its counter, on a scale where full height is ${s.scaleTop()}. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid' });
  const made = [];
  const own = resource => (made.push(resource), resource);
  const m = new THREE.Matrix4(), v = new THREE.Vector3(), eye = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), up = new THREE.Vector3(), spot = new THREE.Vector3();
  const ink = new THREE.Color(BLUEPRINT.line), accent = new THREE.Color(ACCENT);
  const perUnit = () => stage.el.clientWidth / ACROSS;   // pixels per world unit

  // ---- rows: a pale pad on the floor with an outline, one per hash ----
  const padShape = own(new THREE.BoxGeometry(1, 0.02, 1));
  const padFill = own(new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.1, depthWrite: false }));
  const padEdges = own(new THREE.EdgesGeometry(padShape)), padLine = own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }));
  const rows = Array.from({ length: ROWS }, (_, r) => {
    const fill = new THREE.Mesh(padShape, padFill), edge = new THREE.LineSegments(padEdges, padLine);
    stage.scene.add(fill, edge);
    return { r, fill, edge, z: AT.z, length: 0, deep: 0, label: null };
  });

  // ---- counters: one instanced box per cell of the largest grid. The top keeps the
  // colour, the sides are shaded, so a bar reads as a solid. ----
  const box = own(new THREE.BoxGeometry(1, 1, 1));
  box.translate(0, 0.5, 0);
  const normal = box.attributes.normal.array, shade = new Float32Array(normal.length);
  for (let k = 0; k < normal.length; k += 3) shade.fill(normal[k + 1] > 0.5 ? 1 : Math.abs(normal[k + 2]) > 0.5 ? 0.8 : 0.64, k, k + 3);
  box.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  const bars = own(new THREE.InstancedMesh(box, own(new THREE.MeshBasicMaterial({ vertexColors: true })), WIDE * ROWS));
  bars.frustumCulled = false;   // its bounds change every frame
  bars.onBeforeRender = (renderer, scene, camera) => eye.copy(camera.position).normalize();   // toward the reader, for declutter()
  stage.scene.add(bars);
  const slots = Array.from({ length: WIDE * ROWS }, (_, k) => ({ r: Math.floor(k / WIDE), c: k % WIDE, x: 0, z: 0, across: 0, deep: 0, h: 0, label: null }));
  let live = [];   // the slots standing on the stage, as the last frame left them
  // The probed item's counters also carry a heavy outline in the stage blue, so they are told
  // apart from the rest by more than colour: twelve thin boxes along each one's edges, a few
  // pixels thick whatever the screen (a drawn line is one device pixel), thinner on a thin bar.
  // Each sits just outside the bar and below its top, so the yellow top is never covered.
  const rims = own(new THREE.InstancedMesh(own(new THREE.BoxGeometry(1, 1, 1)), own(new THREE.MeshBasicMaterial({ color: BLUEPRINT.stage })), 12 * ROWS));
  rims.frustumCulled = false;
  stage.scene.add(rims);
  const EDGES = [-1, 1].flatMap(i => [-1, 1].flatMap(j => [[0, i, j], [i, 0, j], [i, j, 0]]));   // along x, y or z: the 0 is the edge's length
  function outline(r, s) {
    const t = s ? Math.min(2.5 / perUnit(), s.across * 0.18) : 0;
    EDGES.forEach(([kx, ky, kz], e) => {
      if (!s) return rims.setMatrixAt(r * 12 + e, m.makeScale(0, 0, 0));
      const y = ky > 0 ? s.h - t / 2 : ky < 0 ? t / 2 : s.h / 2;
      m.makeScale(kx ? t : s.across + 2 * t, ky ? t : s.h, kz ? t : s.deep + 2 * t);
      rims.setMatrixAt(r * 12 + e, m.setPosition(s.x + kx * (s.across + t) / 2, y, s.z + kz * (s.deep + t) / 2));
    });
  }
  const line = (points, color, onTop) => {
    const shape = own(new THREE.BufferGeometry());
    shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const lines = new THREE.LineSegments(shape, own(new THREE.LineBasicMaterial({ color, depthTest: !onTop })));
    lines.renderOrder = onTop ? 1 : 0;
    stage.scene.add(lines);
    return lines;
  };

  // ---- the scale: a post at the back left corner as tall as full height, named with its
  // number. The name starts at the post and runs inward, so it never leaves a narrow stage. ----
  const post = line([0, 0, 0, 0, TALL, 0, 0, TALL, 0, 0.3, TALL, 0], BLUEPRINT.line);
  const scaleAt = (at = new THREE.Vector3()) => {
    right.set(eye.z, 0, -eye.x).normalize();
    return at.set(post.position.x, TALL + 11 / perUnit() / 0.81, post.position.z).addScaledVector(right, (scale.el.offsetWidth / 2 + 2) / perUnit());
  };
  const scale = stage.label('', 'cm-scale', () => scaleAt(v));

  // ---- the estimate: a label over its own bar, raised clear of every other bar, with a leader down to it ----
  const leader = line(new Float32Array(6), ACCENT, true);
  let raise = 0;

  // ---- view state, chased toward the model every frame ----
  let seen = -1, cells = [], probed = [], low = 0, unit = 1, biggest = 0, showValues = null;
  let busy = true, snap = true, moving = false;
  const toward = (value, goal, dt, near = 0.002) => {
    if (snap || Math.abs(goal - value) < near) return goal;
    moving = true;
    return goal + (value - goal) * Math.exp(-RATE * dt);
  };
  const goalX = c => AT.x + (c - (load.width - 1) / 2) * colStep(load.width);
  const goalZ = r => AT.z + (r - (load.depth - 1) / 2) * laneStep(load.depth);
  // A label sits just above the back edge of a bar's top, however large the stage.
  const lift = () => 11 / perUnit() / 0.81;
  const above = s => v.set(s.x, s.h + lift(), s.z - s.deep / 2);
  const estimate = stage.label('', 'cm-estimate', () => { const s = slots[low * WIDE + probed[low]]; return v.set(s.x, s.h + raise, s.z); });

  // A counter's value is shown on its bar while the widest value fits between neighbours.
  const fits = () => load.width < WIDE && colStep(load.width) * 0.85 * perUnit() >= String(biggest).length * DIGIT + PAD;
  function relabel() {
    showValues = fits();
    for (const s of slots) {
      const on = showValues && s.r < load.depth && s.c < load.width && !(s.r === low && s.c === probed[low]);
      if (on && !s.label) s.label = stage.label('', 'cm-value', () => above(s));
      else if (!on && s.label) { s.label.remove(); s.label = null; }
      if (s.label) s.label.el.textContent = String(cells[s.r][s.c]);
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
  function blocks(b, p, from = 0) {
    near = from; far = Infinity;
    return slab(p.x, eye.x, b.x - b.across / 2, b.x + b.across / 2) && slab(p.y, eye.y, 0, b.h) && slab(p.z, eye.z, b.z - b.deep / 2, b.z + b.deep / 2);
  }
  // A counter's value is hidden where a nearer bar stands in front of it, or where it would
  // cover a label that wins: the estimate and the row names, then the probed item's
  // counters, then the rows nearer the reader. Reads where the last frame put them.
  function declutter() {
    const kept = [estimate, scale, ...rows.filter(row => row.label).map(row => row.label)].map(label => label.el.getBoundingClientRect());
    const values = slots.filter(s => s.label).sort((a, b) => (probed[b.r] === b.c) - (probed[a.r] === a.c) || b.r - a.r);
    for (const s of values) {
      const box = s.label.el.getBoundingClientRect(), p = above(s);
      const covered = live.some(b => b !== s && b.h > p.y && blocks(b, p))
        || kept.some(k => box.left < k.right && k.left < box.right && box.top < k.bottom && k.top < box.bottom);
      s.label.el.classList.toggle('is-hidden', covered);
      if (!covered) kept.push(box);
    }
  }

  // Raise the estimate label from just over its bar's top until no point of it lies over any
  // other bar on screen and it is clear of the scale's name (as far as the stage allows), and
  // draw the leader from the bar up to it.
  function placeEstimate() {
    const s = slots[low * WIDE + probed[low]], px = perUnit(), start = lift();
    const named = scaleAt(spot);   // also turns right toward the reader's right
    up.crossVectors(eye, right);
    const across = (estimate.el.offsetWidth / 2 + 3) / px, tall = (estimate.el.offsetHeight / 2 + 3) / px;
    const wide = (scale.el.offsetWidth / 2 + 4) / px, high = (scale.el.offsetHeight / 2 + 4) / px;
    // High enough to clear the other bars, or to stand wholly above the scale's name on screen.
    const over = tall + high + 0.05 - v.set(s.x, s.h, s.z).sub(named).dot(up);
    const most = Math.max(start, TALL + 0.6 - s.h, over / Math.max(up.y, 0.3));
    const clear = () => [-1, -0.5, 0, 0.5, 1].every(i => [-1, 1].every(j => {
      v.set(s.x, s.h + raise, s.z).addScaledVector(right, i * across).addScaledVector(up, j * tall);
      return !live.some(b => b !== s && blocks(b, v, -Infinity));
    }));
    const apart = () => {
      v.set(s.x, s.h + raise, s.z).sub(named);
      return Math.abs(v.dot(right)) >= across + wide || Math.abs(v.dot(up)) >= tall + high;
    };
    for (raise = start; raise < most && !(clear() && apart()); raise += 0.08);
    raise = Math.min(raise, most);
    const ends = leader.geometry.attributes.position;
    ends.setXYZ(0, s.x, s.h, s.z);
    ends.setXYZ(1, s.x, Math.max(s.h, s.h + raise - tall / up.y), s.z);
    ends.needsUpdate = true;
  }

  function rebuild() {
    seen = load.version;
    cells = load.cells();
    probed = load.cellsOf(load.probed);
    const value = load.estimate(load.probed);
    low = probed.findIndex((c, r) => cells[r][c] === value);
    biggest = Math.max(...cells.flat());
    unit = TALL / load.scaleTop();   // one scale for every bar, which moves only in whole steps
    estimate.el.textContent = `estimate ${value}`;
    scale.el.textContent = `full height: ${load.scaleTop()}`;
    for (const row of rows) {
      const on = row.r < load.depth;
      if (on && !row.label) {
        row.label = stage.label(`hash ${row.r + 1}`, 'cm-row', () => v.set(goalX(0) - colStep(load.width) / 2 - 34 / perUnit() / 0.85, 0, row.z));
      } else if (!on && row.label) {
        row.label.remove();
        row.label = null;
      }
    }
    relabel();
  }

  stage.onFrame(dt => {
    declutter();
    if (seen === load.version && fits() !== showValues) relabel();   // the stage was resized
    if (!busy && seen === load.version) { placeEstimate(); return false; }   // only the view may have turned
    if (seen !== load.version) rebuild();
    snap ||= stage.reducedMotion;
    moving = false;
    const length = colStep(load.width) * load.width;
    for (const row of rows) {
      const on = row.r < load.depth;
      row.z = toward(row.z, on ? goalZ(row.r) : row.z, dt);
      row.length = toward(row.length, on ? length + 0.3 : 0, dt, 0.005);
      row.deep = toward(row.deep, on ? laneStep(load.depth) * 0.9 : 0, dt, 0.005);
      row.fill.visible = row.edge.visible = row.length > 0;
      for (const part of [row.fill, row.edge]) {
        part.position.set(AT.x, 0.012, row.z);
        part.scale.set(Math.max(row.length, 0.001), 1, Math.max(row.deep, 0.001));
      }
    }
    post.position.set(AT.x - rows[0].length / 2, 0, rows[0].z - rows[0].deep / 2);
    for (const [k, s] of slots.entries()) {
      const on = s.r < load.depth && s.c < load.width;
      if (on && s.across < 0.01) { s.x = goalX(s.c); s.z = goalZ(s.r); }   // a new cell grows in place
      s.x = toward(s.x, on ? goalX(s.c) : s.x, dt);
      s.z = toward(s.z, on ? goalZ(s.r) : s.z, dt);
      s.across = toward(s.across, on ? colStep(load.width) * FILL : 0, dt, 0.001);
      s.deep = toward(s.deep, on ? laneStep(load.depth) * FILL : 0, dt, 0.001);
      s.h = toward(s.h, on ? Math.max(FLAT, cells[s.r][s.c] * unit) : 0, dt);
      bars.setMatrixAt(k, m.makeScale(Math.max(s.across, 1e-4), Math.max(s.h, 1e-4), Math.max(s.deep, 1e-4)).setPosition(s.x, 0, s.z));
      bars.setColorAt(k, on && probed[s.r] === s.c ? accent : ink);
    }
    live = slots.filter(s => s.across > 0.01);
    for (let r = 0; r < ROWS; r++) {
      const s = r < load.depth ? slots[r * WIDE + probed[r]] : null;
      outline(r, s && s.across > 0.01 ? s : null);
    }
    rims.instanceMatrix.needsUpdate = true;
    bars.instanceMatrix.needsUpdate = true;
    bars.instanceColor.needsUpdate = true;
    placeEstimate();
    snap = false;
    busy = moving;
    return true;   // one more frame after the last move, so the labels are sorted where they ended
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const count = controls.button(`Count ${LIMITS.batch} more events`, { action: 'count', primary: true });
  const reset = controls.button('Reset', { action: 'reset' });
  const width = controls.stops({ name: 'width', label: 'Width (columns)', stops: LIMITS.widthStops,
    value: load.width, valueText: n => counted(n, 'column') });
  const depth = controls.stops({ name: 'depth', label: 'Depth (hash rows)', stops: LIMITS.depthStops,
    value: load.depth, valueText: n => counted(n, 'hash row') });
  const options = () => load.top().map(t => ({ value: String(t.id), label: capital(t.name) }));
  const probe = controls.choice({ name: 'probe', label: 'Estimate the count of', options: options(), value: String(load.probed) });
  let offered = options().map(o => o.value).join();
  const tally = controls.tally();
  const status = controls.status();
  controls.note(`A made-up stream of ${counted(LIMITS.items, load.noun)}, a few of them very popular. The sketch never undercounts. Yellow bars with a dark outline are the counters of the ${load.noun} being estimated.`);

  // The choice always offers the true top five, with the item being estimated checked.
  function offer() {
    const list = options(), ids = list.map(o => o.value).join();
    if (ids !== offered) probe.replace(list, String(load.probed));
    else probe.set(String(load.probed));
    offered = ids;
  }

  function change(act) {
    act();
    tally.set(tallyRows(load));
    status.set(describe(load));
    const full = load.events >= LIMITS.maxEvents;
    if (full && document.activeElement === count) reset.focus();   // the pressed button goes dead, so keep the keyboard nearby
    count.disabled = full;
    offer();
    stage.el.setAttribute('aria-label', named(load));
    stage.invalidate();
  }
  count.addEventListener('click', () => change(() => load.count()));
  reset.addEventListener('click', () => change(() => {
    load.reset();
    width.set(load.width); depth.set(load.depth);
  }));
  width.onChange(n => change(() => load.setWidth(n)));
  depth.onChange(n => change(() => load.setDepth(n)));
  probe.onChange(id => change(() => load.probe(Number(id))));
  change(() => {});

  return {
    dispose() {
      for (const resource of made) resource.dispose();
      stage.dispose();
    },
  };
}
