/* Peta titik offline (SVG). Tidak memuat apa pun dari internet, jadi data tidak keluar dari HP. */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const M_PER_DEG = 111320;

  window.KurirMap = function (svg, onPick) {
    let points = [], opts = {}, fitted = false;
    let origin = null;           // acuan proyeksi {lat, lng}
    let cx = 0, cy = 0;          // tengah layar, meter dari acuan
    let scale = 1;               // piksel per meter
    const pointers = new Map();
    let moved = 0;

    const size = () => ({ w: svg.clientWidth || 320, h: svg.clientHeight || 320 });
    const world = (p) => ({
      x: (p.lng - origin.lng) * M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180),
      y: (origin.lat - p.lat) * M_PER_DEG
    });
    const screen = (p) => {
      const { w, h } = size(), q = world(p);
      return { x: (q.x - cx) * scale + w / 2, y: (q.y - cy) * scale + h / 2 };
    };
    const clamp = (v) => Math.min(20, Math.max(0.0005, v));

    function node(tag, attrs, text) {
      const n = document.createElementNS(NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      if (text != null) n.textContent = text;
      return n;
    }

    function paint() {
      if (!origin || !svg.clientWidth) return;
      const { w, h } = size();
      const kids = [];
      const route = opts.route || [];
      const rank = new Map(route.map((c, i) => [c.id, i + 1]));
      const shown = new Set(points.map((c) => c.id));
      if (route.length > 1) {
        kids.push(node('polyline', {
          class: 'route',
          points: route.map((c) => { const s = screen(c); return s.x + ',' + s.y; }).join(' ')
        }));
      }
      const labels = points.length <= 12 || scale > 0.6;
      for (const c of points) {
        const s = screen(c);
        if (s.x < -40 || s.y < -40 || s.x > w + 40 || s.y > h + 40) continue;
        const status = c.plan === opts.today ? c.status : '';
        const n = rank.get(c.id);
        const g = node('g', {
          class: 'pin ' + status + (c.id === opts.picked ? ' picked' : ''),
          transform: 'translate(' + s.x + ',' + s.y + ')',
          tabindex: '0', role: 'button', 'aria-label': c.name, 'data-id': c.id
        });
        g.append(node('circle', { class: 'hit', r: 22 }), node('circle', { class: 'dot', r: n ? 11 : 8 }));
        if (n && shown.has(c.id)) g.append(node('text', { class: 'num', y: 4 }, n));
        if (labels || c.id === opts.picked) g.append(node('text', { x: 14, y: 4 }, c.name.slice(0, 18)));
        g.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(c.id); }
        });
        kids.push(g);
      }
      if (opts.pos) {
        const s = screen(opts.pos);
        kids.push(node('circle', { class: 'me', cx: s.x, cy: s.y, r: 8 }));
      }
      // Skala: angka bulat yang lebarnya paling banyak 100 px.
      let m = 10;
      for (const v of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]) if (v * scale <= 100) m = v;
      kids.push(
        node('line', { class: 'scale', x1: 12, y1: h - 14, x2: 12 + m * scale, y2: h - 14 }),
        node('text', { class: 'scale-text', x: 12, y: h - 20 }, window.KurirLib.formatDistance(m))
      );
      svg.replaceChildren(...kids);
    }

    function fit() {
      const all = points.concat(opts.pos && points.length === 0 ? [opts.pos] : []);
      if (!all.length || !svg.clientWidth) return;
      origin = origin || { lat: all[0].lat, lng: all[0].lng };
      const xy = all.map(world);
      const xs = xy.map((p) => p.x), ys = xy.map((p) => p.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const { w, h } = size();
      cx = (minX + maxX) / 2;
      cy = (minY + maxY) / 2;
      scale = clamp(Math.min((w - 110) / Math.max(maxX - minX, 100), (h - 80) / Math.max(maxY - minY, 100)));
      fitted = true;
      paint();
    }

    function zoom(f, px, py) {
      const { w, h } = size();
      const dx = (px == null ? w / 2 : px) - w / 2, dy = (py == null ? h / 2 : py) - h / 2;
      const next = clamp(scale * f);
      cx += dx / scale - dx / next;
      cy += dy / scale - dy / next;
      scale = next;
      paint();
    }

    svg.addEventListener('pointerdown', (e) => {
      if (!pointers.size) moved = 0;
      const pin = e.target.closest('.pin');
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, id: pin && pin.getAttribute('data-id') });
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      moved += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 1) {
        cx -= dx / scale;
        cy -= dy / scale;
        p.x = e.clientX; p.y = e.clientY;
        paint();
      } else if (pointers.size === 2) {
        const other = [...pointers.values()].find((q) => q !== p);
        const before = Math.hypot(p.x - other.x, p.y - other.y);
        p.x = e.clientX; p.y = e.clientY;
        const after = Math.hypot(p.x - other.x, p.y - other.y);
        const r = svg.getBoundingClientRect();
        moved += 20;
        if (before > 0) zoom(after / before, (p.x + other.x) / 2 - r.left, (p.y + other.y) / 2 - r.top);
      }
    });
    const release = (e) => {
      const p = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (e.type === 'pointerup' && p && p.id && moved < 10) onPick(p.id);
    };
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    window.addEventListener('resize', paint);

    return {
      draw(list, o) {
        points = list;
        opts = o;
        if (!origin && list.length) origin = { lat: list[0].lat, lng: list[0].lng };
        if (!list.length) svg.replaceChildren();
        paint();
      },
      fit,
      fitOnce() { if (!fitted) fit(); else paint(); },
      center(p) {
        if (!p) return;
        origin = origin || { lat: p.lat, lng: p.lng };
        const q = world(p);
        cx = q.x; cy = q.y;
        scale = Math.max(scale, 0.5);
        fitted = true;
        paint();
      },
      zoom
    };
  };
})();
