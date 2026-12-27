// The hash ring sandbox. Each virtual node is a pedestal in its database's
// colour, with a band for the arc it owns, and each key is a coin on the stack
// of the virtual node that holds it. A stack's height is its keys, and when one
// would outgrow the view every coin thins by the same share, so heights still compare. Controls change only the model. Every frame
// the picture reads the model and moves toward it.
import { BLUEPRINT } from '../kit.js';
import { createRing, describe, tallyRows, counted, perEach, LIMITS, VNODE_STOPS } from './hash-ring.model.js';

const R = 4;               // ring radius in world units
const LANE = R + 0.62;     // the outer lane coins walk along
const LANE_Y = 0.09;
const COIN_H = 0.115;      // a coin's thickness, until the tallest stack would pass...
const STACK = 1.35;        // ...this height: then every coin thins so that the stack and its label fit the view
const BASE = 0.3;          // pedestal height: the first coin sits on it
const DROP = 2.8;          // a new coin starts this high above its position
const CROWDED = 18;        // above this many virtual nodes, labels go and pedestals shrink
const RATE = 14;           // easing per second for drops, hops and growth
const WALK = 2.4;          // walking speed in radians per second...
const WALK_TIME = 0.8;     // ...raised so that no walk takes longer than this
const TAU = Math.PI * 2;
export const BAND_OPACITY = 0.85;   // so each band, blended over the stage, still meets 3:1 against it
const NOTE = 'Positions here come from a real hash, so they differ from the hand-placed diagram. More virtual nodes even out the shares on average, though one ring can get less even between two stops.';

const angleOf = pos => pos / 100 * TAU;
const wrap = a => ((a % TAU) + TAU) % TAU;
const shortest = (from, to) => { const d = wrap(to - from); return d > Math.PI ? d - TAU : d; };
const named = ring => `Hash ring with ${counted(ring.servers.length, ring.noun)}. The controls and totals below describe it.`;

export function mount(host, { kit, THREE, preset }) {
  const ring = createRing(preset);
  const stage = kit.stage(host, { label: named(ring), radius: 4.5 });
  const made = [];
  const own = resource => (made.push(resource), resource);
  const basic = options => own(new THREE.MeshBasicMaterial(options));
  const m = new THREE.Matrix4(), v = new THREE.Vector3();
  const white = new THREE.Color('#FFFFFF'), ink = new THREE.Color(BLUEPRINT.line);
  // Position 0 is at the back, and positions run clockwise seen from above.
  const at = (pos, radius, y) => new THREE.Vector3(radius * Math.sin(angleOf(pos)), y, -radius * Math.cos(angleOf(pos)));

  // ---- the fixed ring: track, ticks every 10 positions, clockwise arrows ----
  const line = basic({ color: BLUEPRINT.line });
  const track = new THREE.Mesh(own(new THREE.TorusGeometry(R, 0.045, 8, 160)), line);
  track.rotation.x = Math.PI / 2;
  track.position.y = 0.03;
  const marks = (geometry, stops, radius, y, tilt) => {
    const mesh = own(new THREE.InstancedMesh(own(geometry), line, stops.length));
    stops.forEach((pos, i) => mesh.setMatrixAt(i, m.makeRotationY(-angleOf(pos)).multiply(tilt).setPosition(at(pos, radius, y))));
    return mesh;
  };
  const ticks = Array.from({ length: 10 }, (_, i) => i * 10);
  stage.scene.add(track,
    marks(new THREE.BoxGeometry(0.05, 0.02, 0.34), ticks, R - 0.36, 0.02, new THREE.Matrix4()),
    // A cone points up; tipped onto its side it points along the ring, clockwise.
    marks(new THREE.ConeGeometry(0.13, 0.34, 14), [0, 20, 40, 60, 80], R + 0.98, 0.05, new THREE.Matrix4().makeRotationZ(-Math.PI / 2)));
  for (const pos of ticks) stage.label(String(pos), 'ring-tick', () => at(pos, R - 0.98, 0.02));

  // ---- the arc each virtual node owns, as one coloured band mesh ----
  const bands = new THREE.Mesh(new THREE.BufferGeometry(),
    basic({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: BAND_OPACITY, depthWrite: false }));
  stage.scene.add(bands);
  function drawBands(vnodes) {
    const points = [], colors = [], index = [];
    vnodes.forEach((vnode, i) => {
      let from = angleOf(vnodes[(i - 1 + vnodes.length) % vnodes.length].pos), to = angleOf(vnode.pos);
      if (vnodes.length === 1) from = to - TAU + 0.02;
      else if (to < from) to += TAU;
      const gap = Math.min(0.022, (to - from) / 4);
      from += gap; to -= gap;
      if (to <= from) return;
      const steps = Math.ceil((to - from) / 0.06), color = new THREE.Color(vnode.color);
      for (let s = 0; s <= steps; s++) {
        const a = from + (to - from) * s / steps, first = points.length / 3;
        for (const r of [R - 0.62, R - 0.14]) { points.push(r * Math.sin(a), 0.014, -r * Math.cos(a)); colors.push(color.r, color.g, color.b); }
        if (s < steps) index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
      }
    });
    bands.geometry.dispose();
    const geometry = bands.geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(index);
  }

  // ---- pedestals and coins: a see-through fill and pale edges, both drawn in one call each ----
  function instances(geometry, max) {
    const mesh = own(new THREE.InstancedMesh(own(geometry), basic({ transparent: true, opacity: 0.2, depthWrite: false }), max));
    mesh.setColorAt(0, white);
    const template = own(new THREE.EdgesGeometry(geometry, 30)).attributes.position.array;
    const per = template.length / 3;
    const edges = own(new THREE.BufferGeometry());
    const position = new THREE.Float32BufferAttribute(new Float32Array(max * per * 3), 3);
    const color = new THREE.Float32BufferAttribute(new Float32Array(max * per * 3), 3);
    edges.setAttribute('position', position);
    edges.setAttribute('color', color);
    const lines = new THREE.LineSegments(edges, own(new THREE.LineBasicMaterial({ vertexColors: true })));
    mesh.frustumCulled = lines.frustumCulled = false;   // their bounds change every frame
    stage.scene.add(mesh, lines);
    let count = 0;
    return {
      put(matrix, fill, edge) {
        mesh.setMatrixAt(count, matrix);
        mesh.setColorAt(count, fill);
        for (let k = 0, o = count * per * 3; k < per; k++, o += 3) {
          v.fromArray(template, k * 3).applyMatrix4(matrix).toArray(position.array, o);
          edge.toArray(color.array, o);
        }
        count++;
      },
      show() {
        mesh.count = count;
        edges.setDrawRange(0, count * per);
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = position.needsUpdate = color.needsUpdate = true;
        count = 0;
      },
    };
  }
  const pedestals = instances(new THREE.BoxGeometry(0.62, BASE, 0.62), LIMITS.maxServers * VNODE_STOPS.at(-1));
  const coinMeshes = instances(new THREE.CylinderGeometry(0.2, 0.2, COIN_H - 0.012, 20), LIMITS.maxKeys);

  // ---- view state, chased toward the model every frame ----
  const nodes = new Map();   // virtual node id -> pedestal, kept while it shrinks away
  const coins = new Map();   // key id -> coin
  let seen = -1, assignment = null, heights = null, crowd = 1, crowdGoal = 1, thin = 1, thinGoal = 1;
  let busy = true, snap = true, moving = false;
  const toward = (value, goal, dt, near = 0.002) => {
    if (snap || Math.abs(goal - value) < near) return goal;
    moving = true;
    return goal + (value - goal) * Math.exp(-RATE * dt);
  };

  function rebuild() {
    seen = ring.version;
    const vnodes = ring.vnodes();
    assignment = ring.assignment();
    drawBands(vnodes);
    const crowded = vnodes.length > CROWDED;
    crowdGoal = Math.max(0.3, Math.min(1, CROWDED / vnodes.length));
    stage.el.classList.toggle('is-crowded', crowded);
    heights = new Map();
    for (const { vnode, slot } of assignment.values()) heights.set(vnode.id, Math.max(heights.get(vnode.id) ?? 0, slot + 1));
    thinGoal = Math.min(1, STACK / (COIN_H * Math.max(1, ...heights.values())));
    for (const node of nodes.values()) node.leaving = true;
    for (const vnode of vnodes) {
      let node = nodes.get(vnode.id);
      if (!node) {
        const color = new THREE.Color(vnode.color);
        nodes.set(vnode.id, node = { vnode, color, edge: color.clone().lerp(white, 0.55), scale: 0, top: BASE + 0.42, label: null });
      }
      node.leaving = false;
    }
    for (const node of nodes.values()) {
      const labelled = !crowded && !node.leaving;
      if (labelled && !node.label) {
        node.label = stage.label(node.vnode.serverId, 'ring-node', () => at(node.vnode.pos, R, node.top));
        node.label.el.style.setProperty('--tint', node.vnode.color);
      } else if (!labelled && node.label) {
        node.label.remove();
        node.label = null;
      }
    }
    const live = new Set(ring.keys.map(k => k.id));
    for (const id of coins.keys()) if (!live.has(id)) coins.delete(id);
    for (const key of ring.keys) {
      const home = angleOf(key.pos);
      if (!coins.has(key.id)) coins.set(key.id, { home, angle: home, r: LANE, y: DROP, color: white.clone(), fresh: true, to: null, walk: 0, speed: WALK });
    }
  }

  function moveCoin(coin, vnode, slot, dt) {
    const goal = angleOf(vnode.pos), goalY = BASE + (slot + 0.5) * COIN_H * thin;
    if (coin.to !== vnode.id) {
      coin.to = vnode.id;
      // A new coin walks clockwise to its owner, unless it has already passed
      // it. A coin that changes owner walks the shorter way round.
      const ahead = coin.fresh && wrap(coin.angle - coin.home) <= wrap(goal - coin.home);
      coin.walk = ahead ? wrap(goal - coin.angle) : shortest(coin.angle, goal);
      coin.speed = Math.max(WALK, Math.abs(coin.walk) / WALK_TIME);
    }
    if (snap) coin.walk = 0;
    if (Math.abs(coin.walk) > 1e-4) {   // down to the lane, then along it
      moving = true;
      coin.r = toward(coin.r, LANE, dt);
      coin.y = toward(coin.y, LANE_Y, dt);
      if (coin.y < LANE_Y + 0.25) {
        const step = Math.sign(coin.walk) * Math.min(Math.abs(coin.walk), coin.speed * dt);
        coin.angle = wrap(coin.angle + step);
        coin.walk -= step;
      }
    } else {                            // onto the stack
      coin.walk = 0;
      coin.angle = goal;
      coin.fresh = false;
      coin.r = toward(coin.r, R, dt);
      coin.y = toward(coin.y, goalY, dt);
    }
    const target = nodes.get(vnode.id).color, c = coin.color;
    if (snap || Math.abs(c.r - target.r) + Math.abs(c.g - target.g) + Math.abs(c.b - target.b) < 0.006) c.copy(target);
    else { c.lerp(target, 1 - Math.exp(-8 * dt)); moving = true; }
  }

  stage.onFrame(dt => {
    if (!busy && seen === ring.version) return false;   // nothing has changed since the last still frame
    if (seen !== ring.version) rebuild();
    snap ||= stage.reducedMotion;
    moving = false;
    crowd = toward(crowd, crowdGoal, dt, 0.001);
    thin = toward(thin, thinGoal, dt, 0.0005);
    for (const [id, node] of nodes) {
      node.scale = toward(node.scale, node.leaving ? 0 : 1, dt, 0.01);
      if (node.leaving && !node.scale) { nodes.delete(id); continue; }
      node.top = toward(node.top, BASE + (heights.get(id) ?? 0) * COIN_H * thin + 0.42, dt);
      const tall = Math.max(node.scale, 0.001), wide = tall * crowd, a = angleOf(node.vnode.pos);
      m.makeRotationY(-a).scale(v.set(wide, tall, wide)).setPosition(R * Math.sin(a), BASE / 2, -R * Math.cos(a));
      pedestals.put(m, node.color, node.edge);
    }
    const girth = Math.max(0.55, crowd);
    for (const key of ring.keys) {
      const coin = coins.get(key.id), { vnode, slot } = assignment.get(key.id);
      moveCoin(coin, vnode, slot, dt);
      m.makeScale(girth, thin, girth).setPosition(coin.r * Math.sin(coin.angle), coin.y, -coin.r * Math.cos(coin.angle));
      coinMeshes.put(m, coin.color, ink);
    }
    pedestals.show();
    coinMeshes.show();
    snap = false;
    busy = moving;
    return moving;
  });

  // ---- controls ----
  const controls = kit.controls(host);
  const add = controls.button(`Add a ${ring.noun}`, { action: 'add', primary: true });
  const drop = controls.button('Drop 10 more keys', { action: 'keys' });
  const reset = controls.button('Reset', { action: 'reset' });
  const slider = controls.stops({ name: 'vnodes', label: `Virtual nodes ${perEach(ring.noun)}`, stops: VNODE_STOPS,
    value: ring.virtualNodes, valueText: n => `${counted(n, 'virtual node')} ${perEach(ring.noun)}` });
  const group = controls.group(`Remove a ${ring.noun}`);
  const tally = controls.tally();
  const status = controls.status();
  controls.note(NOTE);

  const removers = new Map();
  function remover(server) {
    const button = document.createElement('button');
    const swatch = document.createElement('span');
    swatch.className = 'sandbox-swatch';
    swatch.style.background = server.color;
    button.type = 'button';
    button.dataset.remove = server.id;
    button.append(swatch, `Remove ${server.id}`);
    button.addEventListener('click', () => change(() => ring.removeServer(server.id)));
    return button;
  }
  function syncRemovers() {
    const ids = new Set(ring.servers.map(s => s.id));
    let refocus = false;
    for (const [id, button] of removers) {
      if (ids.has(id)) continue;
      refocus ||= button === document.activeElement;
      button.remove();
      removers.delete(id);
    }
    ring.servers.forEach((server, i) => {
      if (!removers.has(server.id)) removers.set(server.id, remover(server));
      const button = removers.get(server.id);
      if (group.children[i] !== button) group.insertBefore(button, group.children[i] ?? null);
      button.disabled = ring.servers.length <= LIMITS.minServers;
    });
    // The pressed button is gone, so keep the keyboard nearby.
    if (refocus) [...group.children, add].find(b => !b.disabled)?.focus();
  }
  function change(act) {
    act();
    tally.set(tallyRows(ring));
    status.set(describe(ring));
    for (const [button, spent] of [[add, ring.servers.length >= LIMITS.maxServers], [drop, ring.keys.length >= LIMITS.maxKeys]]) {
      if (spent && document.activeElement === button) reset.focus();   // the pressed button goes dead, so keep the keyboard nearby
      button.disabled = spent;
    }
    syncRemovers();
    stage.el.setAttribute('aria-label', named(ring));
    stage.invalidate();
  }
  add.addEventListener('click', () => change(() => ring.addServer()));
  drop.addEventListener('click', () => change(() => ring.addKeys()));
  reset.addEventListener('click', () => change(() => { ring.reset(); slider.set(ring.virtualNodes); }));
  slider.onChange(stop => change(() => ring.setVirtualNodes(stop)));
  change(() => {});

  return {
    dispose() {
      bands.geometry.dispose();
      for (const resource of made) resource.dispose();
      stage.dispose();
    },
  };
}
