// The shard-load sandbox. Shards stand side by side as lanes on a square floor,
// and each request is a coin on the stack of the shard its key routes to, so a
// stack's height is the requests on that shard. The hot key's coins are the
// accent colour. Controls change only the model. Every frame the picture reads
// the model and moves toward it.
import { BLUEPRINT, ACCENT } from '../kit.js';
import { create, describe, tallyRows, counted, plural, capital, LIMITS } from './shard-load.model.js';

const ROW = 7.2;            // the lanes share this width...
const GAP = 1.5;            // ...and are never further apart than this
const PAD = 1.1;            // a lane's depth on the floor
const COIN_R = 0.34;
const COIN_H = 0.045;       // a coin's thickness, until the tallest stack would pass...
const STACK = 4;            // ...this height: then every coin thins so that it fits
const AT = { x: -1.2, z: 2.2 };   // where the row sits, so the stacks are centred in the home view
const DROP = 2.5;           // a new coin starts this high above its place
const RATE = 12;            // easing per second
const WIDE = 48;            // lanes closer than this many pixels are labelled by number only
const RADIUS = 4, ACROSS = RADIUS * 8 / 3;   // the stage frames this radius, so a 4:3 view is this many units across

const laneX = (i, n) => AT.x + (i - (n - 1) / 2) * Math.min(GAP, ROW / n);
const named = s => `${counted(s.shards, s.unit)} side by side, each a stack with one coin per ${s.item}. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const load = create(preset);
  const stage = kit.stage(host, { label: named(load), radius: RADIUS, floor: 'grid' });
  const made = [];
  const own = resource => (made.push(resource), resource);
  const m = new THREE.Matrix4(), v = new THREE.Vector3();
  const ink = new THREE.Color(BLUEPRINT.line), accent = new THREE.Color(ACCENT);
  const Unit = capital(load.unit);

  // ---- lanes: a pale pad on the floor with an outline, and a label in front ----
  const padShape = own(new THREE.BoxGeometry(1, 0.02, PAD));
  const padFill = own(new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.1, depthWrite: false }));
  const padEdges = own(new THREE.EdgesGeometry(padShape)), padLine = own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }));
  const lanes = Array.from({ length: LIMITS.shardStops.at(-1) }, (_, i) => {
    const fill = new THREE.Mesh(padShape, padFill), edge = new THREE.LineSegments(padEdges, padLine);
    stage.scene.add(fill, edge);
    return { i, fill, edge, x: laneX(i, load.shards), width: 0, label: null };
  });

  // ---- coins: one instanced cylinder, its side darker along the bottom edge so stacked
  // coins read apart. Coins only a few pixels thick lose the edge, which would only shimmer. ----
  const perUnit = () => stage.el.clientWidth / ACROSS;   // pixels per world unit
  const coinShape = own(new THREE.CylinderGeometry(COIN_R, COIN_R, 1, 24, 4));
  const heights = coinShape.attributes.position.array;
  const shade = new THREE.Float32BufferAttribute(new Float32Array(heights.length).fill(1), 3);
  coinShape.setAttribute('color', shade);
  let edged = -1;
  function reshade() {
    const pixels = thick * perUnit();
    if (Math.abs(pixels - edged) < 0.05) return;
    const f = 1 - 0.4 * Math.min(1, Math.max(0, (pixels - 2.5) / 2));
    for (let k = 1; k < heights.length; k += 3) if (heights[k] < -0.3) shade.array.fill(f, k - 1, k + 2);
    shade.needsUpdate = true;
    edged = pixels;
  }
  const coinMesh = own(new THREE.InstancedMesh(coinShape, own(new THREE.MeshBasicMaterial({ vertexColors: true })), LIMITS.maxRequests));
  coinMesh.frustumCulled = false;   // its bounds change every frame
  stage.scene.add(coinMesh);

  // ---- view state, chased toward the model every frame ----
  const coins = new Map();   // request id -> coin
  let seen = -1, places = [], thick = COIN_H, thickGoal = COIN_H, short = null;
  let busy = true, snap = true, moving = false;
  const toward = (value, goal, dt, near = 0.002) => {
    if (snap || Math.abs(goal - value) < near) return goal;
    moving = true;
    return goal + (value - goal) * Math.exp(-RATE * dt);
  };

  // Full names while the lanes have room, numbers when they are close together.
  const crowded = () => Math.min(GAP, ROW / load.shards) * perUnit() < WIDE;
  function relabel() {
    short = crowded();
    for (const lane of lanes) if (lane.label) lane.label.el.textContent = short ? String(lane.i + 1) : `${Unit} ${lane.i + 1}`;
  }

  function rebuild() {
    seen = load.version;
    places = load.placements();
    thickGoal = Math.min(COIN_H, STACK / Math.max(1, ...load.counts()));
    for (const lane of lanes) {
      const on = lane.i < load.shards;
      if (on && !lane.label) {
        lane.label = stage.label('', 'shard-lane', () => v.set(lane.x, 0, AT.z + PAD / 2 + 0.4));
      } else if (!on && lane.label) {
        lane.label.remove();
        lane.label = null;
      }
    }
    relabel();
    for (const id of coins.keys()) if (id >= places.length) coins.delete(id);
    for (const p of places) if (!coins.has(p.id)) coins.set(p.id, { x: laneX(p.shard, load.shards), y: (p.slot + 0.5) * thick + DROP });
  }

  stage.onFrame(dt => {
    if (crowded() !== short) relabel();   // the stage was resized
    reshade();   // the stage may have been resized: drawn this frame either way
    if (!busy && seen === load.version) return false;   // nothing has changed since the last still frame
    if (seen !== load.version) rebuild();
    snap ||= stage.reducedMotion;
    moving = false;
    thick = toward(thick, thickGoal, dt, 0.00005);
    reshade();
    for (const lane of lanes) {
      const on = lane.i < load.shards;
      lane.x = toward(lane.x, on ? laneX(lane.i, load.shards) : lane.x, dt);
      lane.width = toward(lane.width, on ? Math.min(GAP, ROW / load.shards) - 0.18 : 0, dt, 0.005);
      lane.fill.visible = lane.edge.visible = lane.width > 0;
      for (const part of [lane.fill, lane.edge]) { part.position.set(lane.x, 0.012, AT.z); part.scale.x = Math.max(lane.width, 0.001); }
    }
    for (const p of places) {
      const coin = coins.get(p.id);
      coin.x = toward(coin.x, laneX(p.shard, load.shards), dt);
      coin.y = toward(coin.y, (p.slot + 0.5) * thick, dt);
      coinMesh.setMatrixAt(p.id, m.makeScale(1, thick, 1).setPosition(coin.x, coin.y, AT.z));
      coinMesh.setColorAt(p.id, p.hot ? accent : ink);
    }
    coinMesh.count = places.length;
    coinMesh.instanceMatrix.needsUpdate = true;
    if (coinMesh.instanceColor) coinMesh.instanceColor.needsUpdate = true;
    snap = false;
    busy = moving;
    return moving;
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const send = controls.button(`Send ${LIMITS.batch} more ${plural(load.item)}`, { action: 'send', primary: true });
  const reset = controls.button('Reset', { action: 'reset' });
  const key = load.strategies.length > 1 ? controls.choice({ name: 'strategy', label: `${Unit} key`, value: load.strategy,
    options: load.strategies.map(value => ({ value, label: load.labels[value] })) }) : null;
  const shards = controls.stops({ name: 'shards', label: capital(plural(load.unit)), stops: LIMITS.shardStops,
    value: load.shards, valueText: n => counted(n, load.unit) });
  const hot = controls.stops({ name: 'hot', label: 'Share of traffic on one key', stops: LIMITS.hotStops,
    value: load.hotShare, valueText: n => `${n}% of traffic on one key`, format: n => `${n}%` });
  const split = controls.stops({ name: 'split', label: 'Split that key into', stops: LIMITS.splitStops,
    value: load.split, valueText: n => counted(n, 'sub-key') });
  const tally = controls.tally();
  const status = controls.status();
  controls.note(`A made-up sample of ${plural(load.item)}. Sub-keys are placed by a real hash, so two can land on the same ${load.unit}. Yellow coins are ${plural(load.item)} for the hot key.`);

  function change(act) {
    act();
    tally.set(tallyRows(load));
    status.set(describe(load));
    const full = load.total >= LIMITS.maxRequests;
    if (full && document.activeElement === send) reset.focus();   // the pressed button goes dead, so keep the keyboard nearby
    send.disabled = full;
    split.disable(!(load.strategy === 'hash' && load.hotShare > 0));
    split.set(load.split);   // the slider follows the model, whatever changed it
    stage.el.setAttribute('aria-label', named(load));
    stage.invalidate();
  }
  send.addEventListener('click', () => change(() => load.send()));
  reset.addEventListener('click', () => change(() => {
    load.reset();
    key?.set(load.strategy); shards.set(load.shards); hot.set(load.hotShare); split.set(load.split);
  }));
  key?.onChange(value => change(() => load.setStrategy(value)));
  shards.onChange(n => change(() => load.setShards(n)));
  hot.onChange(n => change(() => load.setHotShare(n)));
  split.onChange(n => change(() => load.setSplit(n)));
  change(() => {});

  return {
    dispose() {
      for (const resource of made) resource.dispose();
      stage.dispose();
    },
  };
}
