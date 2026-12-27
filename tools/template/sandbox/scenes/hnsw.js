// The hnsw sandbox. One flat plane per layer of the index, stacked so that height is the
// graph layer, layer 0 at the bottom. Each plane holds that layer's vectors and links. The
// query is marked on every plane, and the search path runs from the entry point through each
// hop and drop to the nearest vector it found on layer 0. Controls change only the model. The
// picture is rebuilt from the model when it changes, and a new path then draws itself once.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { create, describe, tallyRows, LIMITS } from './hnsw.model.js';

const HOME = { yaw: -0.22, pitch: 0.33 };   // low and nearly square on, so the planes stand apart
const RADIUS = 2, ACROSS = RADIUS * 8 / 3;   // the stage frames this radius, so a 4:3 view is this many units across
const SIDE = 2.2;           // a plane's side: the unit square the vectors live in
const RISE = 0.87;          // height from one plane to the next, just enough that no plane covers another at home
const TOP = LIMITS.topLayer + 1, MAX = LIMITS.maxVectors, K = LIMITS.nearest;
// The view turns about a point on the stack's own axis, so the stack stays on the stage from
// every side. The point is a little above the stack's middle, so that at home the middle is LOW
// below the middle of the stage, leaving room above the top plane for the tags on it.
const LOW = 0.1, CENTER = [0, RISE * (TOP - 1) / 2 + LOW / Math.cos(HOME.pitch), 0];
export const PLANE = { used: 0.1, skipped: 0.03 };   // a plane's fill opacity while the search uses it, and while it skips it
export const DIM = 0.35;    // the share of its colour a skipped plane keeps
const DRAW = 0.8;           // seconds a new path takes to draw itself
// Marker sizes: [CSS pixels, world units], whichever is larger, so a phone still shows them.
const DOT = [2, 0.016], FOUND = [4.5, 0.04], ROD = [1.6, 0.009], RING = [7.5, 0.06], PIN = [11, 0.08];

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const named = s => `${counted(s.points().length, 'vector')} on ${counted(s.layerSizes().length, 'layer')}, one flat plane per layer with layer 0 at the bottom. The search path runs from the entry point to the nearest vector it found. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid', home: HOME, center: CENTER });
  const made = [];
  const own = resource => (made.push(resource), resource);
  const m = new THREE.Matrix4(), v = new THREE.Vector3(), w = new THREE.Vector3(), d = new THREE.Vector3();
  const side = new THREE.Vector3(), ahead = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
  const eye = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3(), up = new THREE.Vector3(), middle = new THREE.Vector3(...CENTER);
  const back = new THREE.Color(BLUEPRINT.stage);
  const tone = (hex, share) => new THREE.Color(hex).lerp(back, 1 - share);
  const ink = [tone(BLUEPRINT.line, 1), tone(BLUEPRINT.line, DIM)], gold = [tone(ACCENT, 1), tone(ACCENT, DIM)];
  const perUnit = () => stage.el.clientWidth / ACROSS;   // pixels per world unit
  const toward = () => { right.set(eye.z, 0, -eye.x).normalize(); up.crossVectors(eye, right); };
  const size = ([pixels, units]) => Math.max(pixels / px, units);

  // ---- planes: a pale square with an outline, and that layer's links as one set of lines ----
  const slab = own(new THREE.BoxGeometry(SIDE, 0.002, SIDE)), rim = own(new THREE.EdgesGeometry(slab));
  const fills = Object.values(PLANE).map(opacity => own(new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity, depthWrite: false })));
  const strokes = ink.map(color => own(new THREE.LineBasicMaterial({ color })));
  const layers = Array.from({ length: TOP }, (_, l) => {
    const fill = new THREE.Mesh(slab, fills[0]), edge = new THREE.LineSegments(rim, strokes[0]);
    const shape = own(new THREE.BufferGeometry());
    shape.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MAX * LIMITS.links * (l ? 1 : 2) * 6), 3));
    const links = new THREE.LineSegments(shape, strokes[0]);
    links.frustumCulled = false;   // its points change with the index
    const y = 0.03 + l * RISE;
    fill.position.set(0, y, 0);
    edge.position.copy(fill.position);
    stage.scene.add(fill, edge, links);
    return { l, y, fill, edge, links, label: null };
  });
  const spot = (l, p, at = v) => at.set((p.x - 0.5) * SIDE, layers[l].y, (p.y - 0.5) * SIDE);

  // ---- markers, each kind one instanced mesh sized in pixels ----
  const many = (shape, n, color = '#FFFFFF') => {
    const mesh = own(new THREE.InstancedMesh(own(shape), own(new THREE.MeshBasicMaterial({ color })), n));
    mesh.frustumCulled = false;   // its instances change with the index
    stage.scene.add(mesh);
    return mesh;
  };
  const dots = many(new THREE.SphereGeometry(1, 10, 6), MAX * TOP);
  dots.onBeforeRender = (renderer, scene, camera) => camera.getWorldDirection(eye).negate();   // toward the reader, for the labels
  const pin = new THREE.ConeGeometry(0.4, 1, 12);
  pin.rotateX(Math.PI).translate(0, 0.5, 0);   // the tip on the plane, at the query
  const pins = many(pin, TOP);
  const hoop = new THREE.TorusGeometry(1, 0.16, 6, 24);
  hoop.rotateX(-HOME.pitch).rotateY(HOME.yaw);   // facing the reader at home, so it reads as a circle round its vector
  const rings = many(hoop, K, BLUEPRINT.line);
  const rods = many(new THREE.CylinderGeometry(1, 1, 1, 6), 2 * MAX, ACCENT);

  // ---- labels: the entry point and the query (on the top plane), and each plane's name ----
  let pts = [], slots = [], path = [], found = [], missed = [], q = null, L = 0, off = false;
  const entryAt = new THREE.Vector3(), queryAt = new THREE.Vector3();
  // Both tags sit just above their marks: under, where above would leave the stage. Where they
  // would cover each other, the query's goes to the other side of its pin.
  function placeTags() {
    toward();
    const a = entryTag.el, b = queryTag.el, gap = el => el.offsetHeight / 2 + 3;
    const over = (at, el, high) => {
      const lift = (gap(el) + high) / px;
      return at.addScaledVector(up, (at.dot(up) - middle.dot(up) + lift) * px + gap(el) > RADIUS * px ? -gap(el) / px : lift);
    };
    over(spot(path[0].layer, pts[path[0].id], entryAt), a, size(FOUND) * px);
    over(spot(L - 1, q, queryAt), b, size(PIN) * px);
    d.subVectors(entryAt, queryAt);
    if (Math.abs(d.dot(right)) * px < (a.offsetWidth + b.offsetWidth) / 2 + 2 && Math.abs(d.dot(up)) * px < (a.offsetHeight + b.offsetHeight) / 2 + 2) {
      const flip = queryAt.dot(up) - spot(L - 1, q, w).dot(up);
      queryAt.copy(w).addScaledVector(up, flip > 0 ? -gap(b) / px : (gap(b) / px + size(PIN)));
    }
    return entryAt;
  }
  const entryTag = stage.label('entry', 'hnsw-tag', placeTags);
  const queryTag = stage.label('query', 'hnsw-tag', () => queryAt);
  // A plane's name sits level with its middle, clear of its left side as the reader sees it.
  const nameAt = layer => () => {
    toward();
    return v.set(0, layer.y, 0).addScaledVector(right, -(SIDE / 2 * (Math.abs(right.x) + Math.abs(right.z)) + (layer.label.el.offsetWidth / 2 + 8) / perUnit()));
  };

  // ---- view state: rebuilt when the model changes, and the path drawn up to `drawn` hops ----
  let seen = -1, px = 0, goal = 0, drawn = 0, snap = true, route = '';
  function rebuild() {
    seen = load.version;
    pts = load.points();
    q = load.query();
    off = !load.upperLayers;
    L = load.layerSizes().length;
    const result = load.search();
    ({ path, found } = result);
    missed = result.truth.filter(id => !found.includes(id));
    const key = path.map(s => `${s.layer}:${s.id}`).join();
    if (key !== route) drawn = 0;
    route = key;
    goal = path.length - 1;
    for (const layer of layers) {
      const on = layer.l < L, skip = +(off && layer.l > 0), ends = layer.links.geometry.attributes.position;
      layer.fill.visible = layer.edge.visible = layer.links.visible = on;
      layer.fill.material = fills[skip];
      layer.edge.material = layer.links.material = strokes[skip];
      const pairs = on ? load.edges(layer.l) : [];
      pairs.forEach((pair, i) => pair.forEach((id, j) => { spot(layer.l, pts[id]); ends.setXYZ(2 * i + j, v.x, v.y + 0.002, v.z); }));
      ends.needsUpdate = true;
      layer.links.geometry.setDrawRange(0, 2 * pairs.length);
      if (on && !layer.label) layer.label = stage.label(`Layer ${layer.l}`, 'hnsw-layer', nameAt(layer));
      else if (!on && layer.label) { layer.label.remove(); layer.label = null; }
    }
    slots = [];
    for (let l = 0; l < L; l++) for (const p of pts) if (p.top >= l) slots.push({ l, p });
    dots.count = slots.length;
    pins.count = L;
  }

  // Vectors are the line colour, dimmed on a skipped plane. The path's vectors turn to the accent
  // as it reaches them, and once it is drawn the five found are larger and the missed ones ringed.
  function paint() {
    const done = drawn >= goal, reached = new Set(path.slice(0, Math.floor(drawn) + 1).map(s => `${s.layer}:${s.id}`));
    slots.forEach(({ l, p }, i) => {
      const big = done && l === 0 && found.includes(p.id), r = size(big ? FOUND : DOT);
      dots.setMatrixAt(i, m.makeScale(r, r, r).setPosition(spot(l, p)));
      dots.setColorAt(i, big || reached.has(`${l}:${p.id}`) ? gold[0] : ink[+(off && l > 0)]);
    });
    for (let l = 0; l < L; l++) {
      pins.setMatrixAt(l, m.makeScale(size(PIN), size(PIN), size(PIN)).setPosition(spot(l, q)));
      pins.setColorAt(l, gold[+(off && l > 0)]);
    }
    rings.count = done ? missed.length : 0;
    missed.forEach((id, i) => rings.setMatrixAt(i, m.makeScale(size(RING), size(RING), size(RING)).setPosition(spot(0, pts[id]))));
    // Each hop or drop is a thin rod, heavier than a link, drawn from its start for its share of `drawn`.
    let n = 0;
    for (let k = 0; k < goal && k < drawn; k++) {
      spot(path[k].layer, pts[path[k].id], w);
      spot(path[k + 1].layer, pts[path[k + 1].id], d).sub(w).multiplyScalar(Math.min(1, drawn - k));
      side.crossVectors(d, d.x || d.z ? UP : X).setLength(size(ROD));
      ahead.crossVectors(side, d).setLength(size(ROD));
      rods.setMatrixAt(n++, m.makeBasis(side, d, ahead).setPosition(w.addScaledVector(d, 0.5)));
    }
    rods.count = n;
    for (const mesh of [dots, pins, rings, rods]) mesh.instanceMatrix.needsUpdate = true;
    dots.instanceColor.needsUpdate = pins.instanceColor.needsUpdate = true;
  }

  stage.onFrame(dt => {
    const fresh = seen !== load.version;
    if (fresh) rebuild();
    if (!fresh && px === perUnit() && drawn >= goal) return false;   // nothing changed, and the stage kept its size
    px = perUnit();
    drawn = snap || stage.reducedMotion ? goal : Math.min(goal, drawn + dt * goal / DRAW);
    snap = false;
    paint();
    return drawn < goal;
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const query = controls.button('Try another query', { action: 'query', primary: true });
  const add = controls.button(`Add ${LIMITS.batch} more vectors`, { action: 'add' });
  const reset = controls.button('Reset', { action: 'reset' });
  const breadth = controls.stops({ name: 'breadth', label: 'Search breadth on layer 0', stops: LIMITS.breadthStops,
    value: load.breadth, valueText: n => `breadth ${n}` });
  const upper = controls.toggle({ name: 'upper', label: 'Use the upper layers', checked: load.upperLayers });
  const tally = controls.tally();
  const status = controls.status();
  controls.note(`Drawn in two dimensions so it can be seen. Real vectors have hundreds. The average in the status is over the same ${LIMITS.queries} queries every time, so one lucky query cannot stand for the index. The heavy yellow path is the search: from the entry point it follows links, dropping a layer where it can get no closer. The ${K} vectors it found are drawn larger, and rings mark true nearest neighbours it missed.`);

  function change(act) {
    act();
    tally.set(tallyRows(load));
    status.set(describe(load));
    const full = load.points().length >= LIMITS.maxVectors;
    if (full && document.activeElement === add) reset.focus();   // the pressed button goes dead, so keep the keyboard nearby
    add.disabled = full;
    stage.el.setAttribute('aria-label', named(load));
    stage.invalidate();
  }
  query.addEventListener('click', () => change(() => load.nextQuery()));
  add.addEventListener('click', () => change(() => load.addVectors()));
  reset.addEventListener('click', () => change(() => {
    load.reset();
    breadth.set(load.breadth); upper.set(load.upperLayers);
  }));
  breadth.onChange(n => change(() => load.setBreadth(n)));
  upper.onChange(on => change(() => load.setUpperLayers(on)));
  change(() => {});

  return {
    dispose() {
      for (const resource of made) resource.dispose();
      stage.dispose();
    },
  };
}
