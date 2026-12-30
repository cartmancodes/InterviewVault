// The shared parts of every sandbox scene: a blueprint stage with its camera,
// labels and an on-demand render loop, plus the controls panel under it.
// three.js arrives as the THREE argument. Nothing here runs at import time.

export const BLUEPRINT = { stage: '#1C4C86', line: '#EAF3FF', grid: '#4C7FBE', gridMinor: '#3767A6' };
// The ring's six database colours, and the one colour that marks the thing to watch.
export const COLORS = ['#79C3F0', '#F29BB0', '#6FCFA9', '#FFD808', '#B79CF0', '#F5A65B'];
export const ACCENT = '#FFD808';
// The longest step, in seconds, a frame callback is ever given, so easing never leaps
// after a stall. The browser gates measure animation time with the same cap.
export const MAX_DT = 0.1;

const HINT = 'Drag to turn the view. Double-click or double-tap to reset it. With the keyboard, focus the view and use the arrow keys. Home resets it.';
const HOME = { yaw: -0.55, pitch: 0.62 };
const PITCH = [0.25, 1.2];
const KEYS = { ArrowLeft: [0.1, 0], ArrowRight: [-0.1, 0], ArrowUp: [0, -0.06], ArrowDown: [0, 0.06] };
const TURN = Math.PI * 2;
const EASE = 10;   // camera easing rate per second: a full turn back settles in about a second

let ids = 0;
const uid = prefix => `${prefix}-${++ids}`;
const clamp = (value, [lo, hi]) => Math.min(hi, Math.max(lo, value));

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function createKit(THREE) {
  const stages = new Set();   // live stages, so kit.dispose() can reach a stage a failed scene never returned
  const owned = new Set();    // geometries, materials and instanced meshes made by the kit or handed to kit.own
  const own = resource => (owned.add(resource), resource);
  const release = resource => { if (owned.delete(resource)) resource.dispose(); };

  // home is the view the stage opens on and Home returns to: { yaw, pitch }, in radians.
  // center is the point the camera turns about, [x, y, z]: it stays in the middle of the stage
  // from every side, so a scene puts it at the middle of what it draws.
  function stage(host, { label, radius, floor = 'polar', home = HOME, center = [0, 0, 0] }) {
    const hintId = uid('sandbox-hint');
    const el = h('div', 'sandbox-stage');
    el.tabIndex = 0;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-describedby', hintId);
    el.dataset.settled = 'false';

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    const layer = h('div', 'sandbox-labels');
    layer.setAttribute('aria-hidden', 'true');
    // The hint sits under the stage, so it never covers the scene.
    const hint = h('p', 'sandbox-hint', HINT);
    hint.id = hintId;
    el.append(canvas, layer);
    host.append(el, hint);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BLUEPRINT.stage);
    scene.add(new THREE.AmbientLight(0xffffff, 2.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(-4, 9, 6);
    scene.add(sun);
    const aim = new THREE.Vector3(...center);
    // The floor under a raised centre shows further back, so the grid reaches further.
    const reach = radius + 3 + Math.ceil(Math.abs(aim.y) / Math.tan(home.pitch));
    const grid = floor === 'grid'
      ? new THREE.GridHelper(2 * reach, 2 * reach, BLUEPRINT.grid, BLUEPRINT.gridMinor)
      : new THREE.PolarGridHelper(reach, 20, 6, 96, BLUEPRINT.grid, BLUEPRINT.gridMinor);
    grid.position.set(aim.x, -0.01, aim.z);
    scene.add(grid);

    // Orthographic, so a sphere of `radius` projects to the same circle from every angle.
    const distance = radius * 4;
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, distance + (radius + Math.abs(aim.y)) / Math.sin(PITCH[0]) + 1);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const goal = { ...home }, view = { ...home };
    let aspect = 4 / 3;
    function placeCamera() {
      const { yaw, pitch } = view;
      camera.position.set(distance * Math.sin(yaw) * Math.cos(pitch), distance * Math.sin(pitch), distance * Math.cos(yaw) * Math.cos(pitch)).add(aim);
      camera.lookAt(aim);
      const half = radius * Math.max(1, 1 / aspect);
      camera.top = half; camera.bottom = -half; camera.left = -half * aspect; camera.right = half * aspect;
      camera.updateProjectionMatrix();
    }
    // Ease the view toward the goal. Returns true while it is still moving.
    function stepCamera(dt) {
      const k = motion.matches ? 1 : 1 - Math.exp(-EASE * dt);
      let moving = false;
      for (const axis of ['yaw', 'pitch']) {
        view[axis] += (goal[axis] - view[axis]) * k;
        if (Math.abs(goal[axis] - view[axis]) < 1e-4) view[axis] = goal[axis];
        else moving = true;
      }
      placeCamera();
      return moving;
    }

    const labels = new Set();
    const point = new THREE.Vector3();
    function placeLabels() {
      const w = el.clientWidth, height = el.clientHeight;
      for (const item of labels) {
        point.copy(item.at()).project(camera);
        item.el.style.transform = `translate(${((point.x + 1) / 2 * w).toFixed(1)}px, ${((1 - point.y) / 2 * height).toFixed(1)}px) translate(-50%, -50%)`;
        item.el.style.visibility = Math.abs(point.z) <= 1 ? 'visible' : 'hidden';
      }
    }

    // The loop runs only while there is something to draw: a frame callback
    // that asked for more, an easing camera, a drag, or a change someone flagged.
    const callbacks = new Set();
    let raf = 0, last = 0, pending = true, dragging = false, onScreen = false, alive = true;
    const settle = () => { el.dataset.settled = String(!pending && !raf); };
    function start() {
      if (raf || !pending || !alive || !onScreen || document.hidden || !el.clientWidth) return settle();
      last = performance.now();
      raf = requestAnimationFrame(frame);
      settle();
    }
    function frame(now) {
      raf = 0;
      if (!alive) return;
      const dt = Math.min(MAX_DT, Math.max(0, (now - last) / 1000));
      last = now;
      pending = false;
      let more = stepCamera(dt) || dragging;
      for (const fn of [...callbacks]) if (fn(dt)) more = true;
      renderer.render(scene, camera);
      placeLabels();
      if (more) pending = true;
      // A callback may have called invalidate(), which already scheduled the next frame.
      if (pending && onScreen && !document.hidden && !raf) raf = requestAnimationFrame(frame);
      settle();
    }
    function pause() {
      cancelAnimationFrame(raf);
      raf = 0;
      settle();
    }
    const invalidate = () => { pending = true; start(); };

    function resize() {
      const w = el.clientWidth, height = el.clientHeight;
      if (!w || !height) return;
      aspect = w / height;
      renderer.setSize(w, height, false);
      invalidate();
    }
    const resizer = new ResizeObserver(resize);
    resizer.observe(el);
    const watcher = new IntersectionObserver(entries => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) start(); else pause();
    });
    watcher.observe(el);
    const onVisibility = () => { if (document.hidden) pause(); else start(); };
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', () => {
      if (!alive) return;   // dispose() loses the context on purpose
      pause();
      host.dispatchEvent(new CustomEvent('sandbox:lost', { bubbles: true }));
    });

    // Drag sideways to turn, up or down to tilt. Arrow keys do the same in steps.
    let drag = null;
    const reset = () => {
      view.yaw -= Math.round((view.yaw - home.yaw) / TURN) * TURN;   // drop whole turns, so it eases back the short way
      Object.assign(goal, home);
      invalidate();
    };
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      drag = { x: event.clientX, y: event.clientY, yaw: goal.yaw, pitch: goal.pitch };
      canvas.setPointerCapture(event.pointerId);
      dragging = true;
      invalidate();
    });
    canvas.addEventListener('pointermove', event => {
      if (!drag) return;
      goal.yaw = drag.yaw - (event.clientX - drag.x) * 0.008;
      goal.pitch = clamp(drag.pitch + (event.clientY - drag.y) * 0.006, PITCH);
    });
    const endDrag = () => { drag = null; dragging = false; };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, endDrag);
    canvas.addEventListener('dblclick', reset);
    el.addEventListener('keydown', event => {
      const turn = KEYS[event.key];
      if (turn) {
        goal.yaw += turn[0];
        goal.pitch = clamp(goal.pitch + turn[1], PITCH);
        invalidate();
      } else if (event.key === 'Home') reset();
      else return;
      event.preventDefault();
    });

    // A pad is a unit square on the floor, a pale fill with an outline, that the scene scales
    // and places. Every pad on the stage shares one shape and one fill per opacity.
    let padShape = null, padEdges = null, padLine = null;
    const padFills = new Map();
    function pad({ opacity }) {
      if (!padShape) {
        padShape = own(new THREE.BoxGeometry(1, 0.02, 1));
        padEdges = own(new THREE.EdgesGeometry(padShape));
        padLine = own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line }));
      }
      if (!padFills.has(opacity)) padFills.set(opacity, own(new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity, depthWrite: false })));
      const fill = new THREE.Mesh(padShape, padFills.get(opacity)), edge = new THREE.LineSegments(padEdges, padLine);
      scene.add(fill, edge);
      return { fill, edge };
    }

    // Eases values toward their goals at `rate` per second. Call begin(snap) at the top of a frame:
    // it clears `moving`, which to() sets while any value is still on its way.
    function easing(rate) {
      let jump = false;
      const ease = {
        moving: false,
        begin(snap) { jump = snap; ease.moving = false; },
        to(value, goal, dt, near = 0.002) {
          if (jump || Math.abs(goal - value) < near) return goal;
          ease.moving = true;
          return goal + (value - goal) * Math.exp(-rate * dt);
        },
      };
      return ease;
    }

    placeCamera();
    // Compile shaders once the scene has added its objects, before the stage is shown.
    let warm = requestAnimationFrame(() => { warm = 0; renderer.compile(scene, camera); });
    const api = {
      el,
      scene,
      get reducedMotion() { return motion.matches; },
      // CSS pixels per world unit: the stage frames `radius`, so a 4:3 view is radius * 8 / 3 across.
      perUnit: () => el.clientWidth / (radius * 8 / 3),
      easing,
      pad,
      label(text, className, getPosition) {
        const node = h('span', className ? `sandbox-label ${className}` : 'sandbox-label', text);
        node.style.visibility = 'hidden';
        layer.append(node);
        const item = { el: node, at: getPosition };
        labels.add(item);
        invalidate();
        return { el: node, remove() { labels.delete(item); node.remove(); } };
      },
      onFrame(fn) {
        callbacks.add(fn);
        return () => callbacks.delete(fn);
      },
      invalidate,
      dispose() {
        if (!alive) return;
        alive = false;
        stages.delete(api);
        cancelAnimationFrame(warm);
        pause();
        callbacks.clear();
        resizer.disconnect();
        watcher.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        grid.geometry.dispose();
        grid.material.dispose();
        scene.traverse(object => {
          release(object.geometry);
          for (const material of [object.material].flat()) release(material);
        });
        renderer.dispose();
        if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
        el.remove();
        hint.remove();
      },
    };
    stages.add(api);
    return api;
  }

  const solid = color => own(new THREE.MeshLambertMaterial({ color }));
  const outline = geometry => new THREE.LineSegments(own(new THREE.EdgesGeometry(geometry)), own(new THREE.LineBasicMaterial({ color: BLUEPRINT.line })));

  // Dispose every live stage, then anything made by the kit or given to own() that no stage held.
  function dispose() {
    for (const live of [...stages]) live.dispose();
    for (const resource of [...owned]) release(resource);
  }

  function controls(host) {
    const root = h('div', 'sandbox-controls');
    host.append(root);
    const add = node => (root.append(node), node);
    return {
      button(text, { action, primary = false }) {
        const button = add(h('button', primary ? 'is-primary' : '', text));
        button.type = 'button';
        button.dataset.action = action;
        return button;
      },
      // valueText is what a screen reader hears for a stop; format, what the output shows.
      stops({ name, label, stops, value, valueText, format = String }) {
        const id = uid('sandbox-control');
        const wrap = add(h('div', 'sandbox-stops'));
        const caption = h('label', '', label);
        caption.htmlFor = id;
        const output = h('output');
        output.htmlFor = id;
        const input = h('input');
        Object.assign(input, { type: 'range', id, min: 0, max: stops.length - 1, step: 1 });
        input.dataset.control = name;
        wrap.append(caption, output, input);
        const listeners = [];
        let index = 0;
        const show = i => {
          index = i;
          input.value = String(i);
          input.setAttribute('aria-valuetext', valueText(stops[i]));
          output.value = format(stops[i]);
        };
        show(Math.max(0, stops.indexOf(value)));
        input.addEventListener('input', () => {
          show(Number(input.value));
          for (const fn of listeners) fn(stops[index]);
        });
        return {
          input,
          get value() { return stops[index]; },
          set(stop) { const i = stops.indexOf(stop); if (i >= 0) show(i); },
          onChange(fn) { listeners.push(fn); },
          disable(disabled) { input.disabled = disabled; },
        };
      },
      choice({ name, label, options, value }) {
        const group = uid('sandbox-choice');
        const fieldset = add(h('fieldset', 'sandbox-choice'));
        fieldset.dataset.control = name;
        fieldset.append(h('legend', '', label));
        const listeners = [];
        let inputs = [];
        const find = v => inputs.find(input => input.value === v);
        // New radios in the same group. A reader whose focus was on the old ones keeps it, on the checked one.
        const fill = (list, v) => {
          const focused = fieldset.contains(document.activeElement);
          for (const input of inputs) input.parentNode.remove();
          inputs = list.map(option => {
            const text = h('label');
            const input = h('input');
            Object.assign(input, { type: 'radio', name: group, value: option.value });
            text.append(input, h('span', '', option.label));
            fieldset.append(text);
            input.addEventListener('change', () => { for (const fn of listeners) fn(input.value); });
            return input;
          });
          const checked = find(v) ?? inputs[0];
          checked.checked = true;
          if (focused) checked.focus();
        };
        fill(options, value);
        return {
          get inputs() { return inputs; },
          get value() { return inputs.find(input => input.checked).value; },
          set(v) { const input = find(v); if (input) input.checked = true; },
          replace: fill,
          onChange(fn) { listeners.push(fn); },
          disable(values) { for (const input of inputs) input.disabled = values.includes(input.value); },
        };
      },
      toggle({ name, label, checked }) {
        const wrap = add(h('label', 'sandbox-switch'));
        const input = h('input');
        Object.assign(input, { type: 'checkbox', checked: !!checked });
        input.dataset.control = name;
        wrap.append(input, h('span', '', label));
        const listeners = [];
        input.addEventListener('change', () => { for (const fn of listeners) fn(input.checked); });
        return {
          input,
          get checked() { return input.checked; },
          set(on) { input.checked = !!on; },
          onChange(fn) { listeners.push(fn); },
        };
      },
      group(label) {
        const group = add(h('div', 'sandbox-group'));
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        return group;
      },
      tally() {
        const tally = add(h('div', 'sandbox-tally'));
        return {
          set(rows) {
            tally.replaceChildren(...rows.map(({ color, text, fraction }) => {
              const row = h('div', 'sandbox-tally-row');
              const swatch = h('span', 'sandbox-swatch');
              swatch.style.background = color;
              const bar = h('span', 'sandbox-bar');
              const fill = bar.appendChild(h('i'));
              fill.style.cssText = `width: ${(Math.max(0, Math.min(1, fraction)) * 100).toFixed(1)}%; background: ${color}`;
              row.append(swatch, h('span', '', text), bar);
              return row;
            }));
          },
        };
      },
      status() {
        const status = add(h('div', 'sandbox-status'));
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        return {
          set({ strong, rest }) {
            status.replaceChildren(h('strong', '', strong));
            if (rest) status.append(` ${rest}`);
          },
        };
      },
      note(text) {
        return add(h('p', 'sandbox-note', text));
      },
      // A button at its limit goes dead. If it had the keyboard, the keyboard moves to fallback first.
      limit(button, full, fallback) {
        if (full && document.activeElement === button) fallback.focus();
        button.disabled = full;
      },
    };
  }

  return { stage, solid, outline, own, controls, dispose };
}
