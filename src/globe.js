import { geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import world from './data/world.json';
import quiz from './data/quiz.json';

export const regions = feature(world, world.objects.countries).features;
const grid = geoGraticule10();
const colors = ['#83ad86', '#b8aa79', '#76a99f', '#95ad74', '#6c9e84', '#9cb69b', '#b3a47e', '#7ca88b', '#8aabaa'];
const radians = Math.PI / 180;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const tapSlop = 8;
const minPinchDistance = 8;
const minZoom = 1, maxZoom = 100;

export function createGlobe(canvas, onTap) {
  const context = canvas.getContext('2d');
  const projection = geoOrthographic();
  const trace = geoPath(projection);
  const pointers = new Map();
  let [lon, lat] = quiz.JPN;
  let zoom = minZoom;
  let width = 0, height = 0, radius = 1, dpr = 1;
  let selected, highlight, paths = [], mesh;
  let geometryDirty = true, frame = 0;
  let gesture, tap;

  function schedule(reproject = false) {
    geometryDirty ||= reproject;
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function resize() {
    ({ width, height } = canvas.getBoundingClientRect());
    // Cap the backing store to keep high-DPI tablets' fill cost reasonable.
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    schedule(true);
  }

  function pathFor(shape) {
    const path = new Path2D();
    trace.context(path)(shape);
    return path;
  }

  function draw() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!width || !height) return;
    const x = width / 2, y = height / 2;
    if (geometryDirty) {
      radius = Math.min(width, height) * 0.455 * zoom;
      projection.translate([x, y]).scale(radius).rotate([-lon, -lat, 0])
        .precision(.55).clipExtent([[-2, -2], [width + 2, height + 2]]);
      paths = regions.map(({ id, properties, ...shape }) => ({ id, color: properties.color, path: pathFor(shape) }));
      mesh = pathFor(grid);
      geometryDirty = false;
    }

    const ctx = context;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    const water = ctx.createRadialGradient(x - radius * .31, y - radius * .36, 0, x, y, radius * 1.05);
    water.addColorStop(0, '#367b8e');
    water.addColorStop(.64, '#1a536d');
    water.addColorStop(1, '#102d4c');
    ctx.fillStyle = water;
    ctx.fill();
    ctx.clip();

    ctx.strokeStyle = '#9ee0e42e';
    ctx.lineWidth = .65;
    ctx.stroke(mesh);
    for (const country of paths) {
      ctx.fillStyle = colors[(country.color - 1) % colors.length];
      ctx.fill(country.path);
      ctx.strokeStyle = '#163d46b0';
      ctx.lineWidth = .75;
      ctx.stroke(country.path);
    }

    const shade = ctx.createRadialGradient(x - radius * .21, y - radius * .23, radius * .41, x, y, radius);
    shade.addColorStop(0, '#071b3000');
    shade.addColorStop(1, '#071b3066');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);

    const active = paths.find(p => p.id === selected);
    if (active) {
      ctx.strokeStyle = '#fff4ac';
      ctx.lineWidth = 1.6;
      ctx.shadowColor = '#fafa77';
      ctx.shadowBlur = 9;
      ctx.stroke(active.path);
      ctx.shadowBlur = 0;
      ctx.fillStyle = highlight === 'wrong' ? '#ffc57d' : '#e5fb8c';
      ctx.fill(active.path);
    }
    ctx.restore();
    ctx.strokeStyle = '#84c7d597';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  function pick(x, y) {
    // Use precisely the projected, clipped Canvas shapes that are drawn, not
    // lon/lat bounds or proximity to centroids. Flush any queued camera update.
    if (frame) draw();
    if (Math.hypot(x - width / 2, y - height / 2) > radius) return null;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    let id = null;
    const active = paths.find(p => p.id === selected);
    if (active && context.isPointInPath(active.path, x, y)) id = active.id;
    for (let i = paths.length - 1; i >= 0 && !id; i--) {
      if (context.isPointInPath(paths[i].path, x, y)) id = paths[i].id;
    }
    context.restore();
    return id;
  }

  function rotate(dx, dy) {
    lon = ((lon - dx / radius / radians + 540) % 360 + 360) % 360 - 180;
    lat = clamp(lat + dy / radius / radians, -89, 89);
    schedule(true);
  }

  function setZoom(value) {
    zoom = clamp(value, minZoom, maxZoom);
    radius = Math.min(width, height) * .455 * zoom;
    schedule(true);
  }

  function pinch() {
    const pair = pointers.entries();
    const [first, a] = pair.next().value;
    const [second, b] = pair.next().value;
    return { first, second, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      distance: Math.max(minPinchDistance, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  function focus(id) {
    [lon, lat] = quiz[id];
    setZoom(minZoom);
  }

  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    tap = null;
    const p = point(event);
    if (!pointers.size) gesture = { start: p, moved: false };
    pointers.set(event.pointerId, p);
    if (pointers.size > 1) gesture.moved = true;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    const old = pointers.get(event.pointerId);
    if (!old) return;
    const p = point(event);
    const before = pointers.size > 1 ? pinch() : null;
    pointers.set(event.pointerId, p);
    if (before) {
      if (event.pointerId !== before.first && event.pointerId !== before.second) return;
      const after = pinch();
      // Compare consecutive positions of the current pair. Pointer replacement
      // cannot jump the zoom, and reversing at a limit takes effect immediately.
      setZoom(zoom * after.distance / before.distance);
      rotate(after.x - before.x, after.y - before.y);
    } else if (gesture.moved) {
      rotate(p.x - old.x, p.y - old.y);
    } else if (Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > tapSlop) {
      gesture.moved = true;
      rotate(p.x - gesture.start.x, p.y - gesture.start.y);
    }
  });
  function retire(event) {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    const p = point(event);
    tap = event.type === 'pointerup' && !gesture.moved &&
      Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) <= tapSlop ? p : null;
    gesture = null;
  }
  canvas.addEventListener('pointerup', retire);
  canvas.addEventListener('pointercancel', retire);
  canvas.addEventListener('lostpointercapture', retire);
  canvas.addEventListener('click', () => {
    if (!tap) return;
    const { x, y } = tap;
    tap = null;
    onTap(pick(x, y)); // Keep audio playback in the trusted click handler on Safari.
  });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    setZoom(zoom * Math.exp(-clamp(event.deltaY * (event.deltaMode ? 16 : 1), -160, 160) * .003));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': rotate(-32, 0); break;
      case 'ArrowRight': rotate(32, 0); break;
      case 'ArrowUp': rotate(0, -32); break;
      case 'ArrowDown': rotate(0, 32); break;
      case '+': case '=': setZoom(zoom * 1.4); break;
      case '-': setZoom(zoom / 1.4); break;
      case 'Enter': case ' ': onTap(pick(width / 2, height / 2)); break;
      default: return;
    }
    event.preventDefault();
  });

  new ResizeObserver(resize).observe(canvas);
  resize();
  return {
    highlight(id, state) {
      selected = id;
      highlight = state;
      schedule();
    },
    focus,
    resetView() {
      const active = [...pointers.keys()];
      pointers.clear();
      gesture = tap = null;
      for (const id of active) {
        if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      }
      focus('JPN');
    },
  };
}
