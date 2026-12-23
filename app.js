(function () {
  'use strict';

  const L = window.KurirLib;
  const KEY = 'kurir.customers.v1';
  const KEY_BACKUP = 'kurir.lastBackup';
  const KEY_WA = 'kurir.waText';
  const STALE_DAYS = 14;
  const WA_DEFAULT =
    'Halo Kak {nama}, saya kurir. Paket Kakak akan saya antar hari ini. ' +
    'Mohon balas dengan ketikan: YA jika bisa diterima, atau BATAL jika dibatalkan. Terima kasih.';
  const $ = (id) => document.getElementById(id);

  const state = { items: [], query: '', sort: 'name', pos: null, view: 'list', area: '', picked: null };
  let map = null;

  /* ---------- Penyimpanan (localStorage, hanya di HP ini) ---------- */

  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) throw new Error('format');
      const ok = arr.map((r) => L.normalizeRecord(r)).filter(Boolean);
      // Ada data yang terbuang: simpan salinan aslinya sebelum tertimpa.
      if (ok.length < arr.length) localStorage.setItem(KEY + '.corrupt', raw);
      return ok;
    } catch (e) {
      // Jangan timpa data yang rusak: simpan salinannya dulu.
      try {
        if (raw) localStorage.setItem(KEY + '.corrupt', raw);
      } catch (e2) { /* abaikan */ }
      setTimeout(() => toast('Data tersimpan rusak. Pulihkan dari file backup.', true), 0);
      return [];
    }
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state.items));
      return true;
    } catch (e) {
      toast('Gagal menyimpan. Penyimpanan HP mungkin penuh.', true);
      return false;
    }
  }

  function lastBackup() {
    try {
      return Number(localStorage.getItem(KEY_BACKUP)) || 0;
    } catch (e) {
      return 0;
    }
  }

  function markBackup() {
    try {
      localStorage.setItem(KEY_BACKUP, String(Date.now()));
    } catch (e) { /* abaikan */ }
    renderBackupNote();
    renderBackupInfo();
  }

  function requestPersist() {
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
  }

  /* ---------- Util UI ---------- */

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (v === true) n.setAttribute(k, '');
        else if (v !== false && v != null) n.setAttribute(k, v);
      }
    }
    for (const kid of kids) if (kid) n.append(kid);
    return n;
  }

  let toastTimer = null;
  function toast(msg, isErr, undo) {
    const t = $('toast');
    // Dialog modal menutupi elemen lain, jadi toast dipindah ke dalam dialog yang terbuka.
    const host = document.querySelector('dialog[open]') || document.body;
    if (t.parentNode !== host) host.append(t);
    t.replaceChildren(el('span', { text: msg }));
    if (undo) {
      t.append(el('button', {
        type: 'button', text: 'Urungkan',
        onclick: () => { t.classList.remove('show'); undo(); }
      }));
    }
    t.classList.toggle('err', !!isErr);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), undo || isErr ? 6000 : 3000);
  }

  function dateStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* ---------- GPS ---------- */

  function geoMsg(err) {
    if (!navigator.geolocation) return 'Browser ini tidak mendukung GPS.';
    switch (err && err.code) {
      case 1: return 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini di pengaturan Chrome.';
      case 2: return 'Lokasi tidak tersedia. Pastikan GPS HP menyala.';
      default: return 'Sinyal GPS belum dapat. Coba lagi di tempat terbuka.';
    }
  }

  function getPositionOnce() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject({ code: 0 });
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        reject,
        { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 }
      );
    });
  }

  // Pantau GPS beberapa detik dan ambil bacaan paling akurat.
  function acquireBest({ targetAcc = 10, maxMs = 15000, onUpdate }) {
    let best = null, watchId = null, timer = null, done = false, lastErr = null;
    let resolveFn, rejectFn;
    const promise = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });

    function finish(err) {
      if (done) return;
      done = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (best) resolveFn(best);
      else rejectFn(err || lastErr || { code: 3 });
    }

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        if (!best || c.accuracy < best.acc) best = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
        if (onUpdate) onUpdate(best);
        if (best.acc <= targetAcc) finish();
      },
      (err) => {
        lastErr = err;
        if (err.code === 1) finish(err);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );
    timer = setTimeout(() => finish(), maxMs);
    return { promise, stop: () => finish() };
  }

  /* ---------- Daftar ---------- */

  function distanceOf(c) {
    return state.pos && L.hasLoc(c) ? L.haversine(state.pos, c) : null;
  }

  function visibleItems() {
    const q = state.query.trim().toLowerCase();
    let arr = state.items.map((c) => ({ c, d: distanceOf(c) }));
    if (state.area) arr = arr.filter(({ c }) => c.area === state.area);
    if (q) arr = arr.filter(({ c }) => (c.name + ' ' + c.address + ' ' + c.note + ' ' + c.area + ' ' + c.phone).toLowerCase().includes(q));
    const byName = (a, b) => a.c.name.localeCompare(b.c.name, 'id', { sensitivity: 'base' });
    if (state.sort === 'recent') arr.sort((a, b) => b.c.updatedAt - a.c.updatedAt || byName(a, b));
    else if (state.sort === 'near' && state.pos) {
      arr.sort((a, b) => {
        if (a.d == null && b.d == null) return byName(a, b);
        if (a.d == null) return 1;
        if (b.d == null) return -1;
        return a.d - b.d;
      });
    } else arr.sort(byName);
    return arr;
  }

  const ICONS = {
    wa: 'M4 20l1.3-4A8 8 0 1 1 8 18.7L4 20Z',
    tel: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1Z',
    more: 'M5 12h.01M12 12h.01M19 12h.01'
  };

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('class', 'ico');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', ICONS[name]);
    s.append(p);
    return s;
  }

  const waHref = (c) =>
    'https://wa.me/' + L.waNumber(c.phone) + '?text=' + encodeURIComponent(waText().split('{nama}').join(c.name));

  // Ubah data dengan tombol "Urungkan", supaya salah tekan di jalan mudah dibatalkan.
  function updateUndo(c, patch, msg) {
    const before = { plan: c.plan, status: c.status, order: c.order };
    if (update(c.id, patch)) toast(msg, false, () => update(c.id, before));
  }

  function addToday(c) {
    const order = todayItems().reduce((m, x) => Math.max(m, x.order), 0) + 1;
    updateUndo(c, { plan: dateStamp(), status: '', order }, c.name + ' masuk daftar hari ini.');
  }

  function openMore(c) {
    const dlg = $('moreDlg');
    const links = L.mapLinks(c);
    const item = (text, fn, cls) =>
      el('button', { type: 'button', class: 'btn block' + (cls || ''), text, onclick: () => { dlg.close(); fn(); } });
    const out = (text, href) =>
      el('a', { class: 'btn block', text, href, target: '_blank', rel: 'noopener', onclick: () => dlg.close() });
    $('moreTitle').textContent = c.name;
    $('moreBody').replaceChildren(...[
      links ? out('Buka di Google Maps', links.web) : null,
      c.link ? out('Buka link peta tersimpan', c.link) : null,
      L.hasLoc(c) ? item('Salin titik lokasi', async () => {
        try { await navigator.clipboard.writeText(L.formatCoord(c)); toast('Titik lokasi disalin.'); }
        catch (e) { toast('Gagal menyalin.', true); }
      }) : null,
      item(c.log.length ? 'Kendala dan riwayat (' + c.log.length + ')' : 'Catat kendala', () => openRetur(c.id)),
      c.plan === dateStamp()
        ? item('Keluarkan dari daftar hari ini', () => updateUndo(c, { plan: '', status: '', order: 0 }, 'Dikeluarkan dari daftar.'))
        : null,
      item('Ubah data customer', () => openForm(c))
    ].filter(Boolean));
    dlg.showModal();
  }

  function card(c, d, opt) {
    opt = opt || {};
    const links = L.mapLinks(c);
    const today = c.plan === dateStamp();
    const btn = (text, label, fn, cls) =>
      el('button', { type: 'button', class: 'btn ' + (cls || ''), text, 'aria-label': label + ' ' + c.name, onclick: fn });
    const iconBtn = (name, label, props) => {
      const n = el(props.href ? 'a' : 'button', Object.assign({ class: 'btn icon', 'aria-label': label + ' ' + c.name }, props));
      n.append(icon(name));
      return n;
    };

    if (opt.done) {
      return el('li', { class: 'card done ' + c.status },
        el('div', { class: 'card-head' },
          el('h3', { class: 'name', text: c.name }),
          el('span', { class: 'status', text: c.status === 'retur' ? 'Retur' : 'Terkirim' })),
        el('div', { class: 'row' },
          btn('Buka lagi', 'Buka lagi', () => updateUndo(c, { status: '' }, 'Kembali ke antrean.'), 'grow small'),
          iconBtn('more', 'Menu lain untuk', { type: 'button', onclick: () => openMore(c) })));
    }

    const actions = el('div', { class: 'row' });
    if (links) {
      actions.append(el('a', {
        class: 'btn primary grow', href: links.geo,
        text: links.precise ? 'Navigasi' : 'Cari alamat',
        'aria-label': (links.precise ? 'Navigasi ke ' : 'Cari alamat ') + c.name
      }));
    } else {
      actions.append(btn('Isi lokasi', 'Isi lokasi', () => openForm(c), 'grow'));
    }
    const wa = L.waNumber(c.phone);
    if (wa) {
      actions.append(
        iconBtn('wa', 'Chat WhatsApp', { href: waHref(c), target: '_blank', rel: 'noopener' }),
        iconBtn('tel', 'Telepon', { href: 'tel:+' + wa })
      );
    }
    actions.append(iconBtn('more', 'Menu lain untuk', { type: 'button', onclick: () => openMore(c) }));

    let second = null;
    if (today && !c.status) {
      second = el('div', { class: 'row' },
        btn('✓ Terkirim', 'Terkirim', () => updateUndo(c, { status: 'terkirim' }, c.name + ' terkirim.'), 'ok grow'),
        btn('Retur', 'Retur', () => openRetur(c.id), 'danger'));
    } else if (!today) {
      second = el('div', { class: 'row' }, btn('+ Antar hari ini', 'Antar hari ini', () => addToday(c), 'soft grow'));
    }

    const sub = [c.area, c.address].filter(Boolean).join(' · ');
    return el('li', { class: 'card' + (opt.next ? ' next' : '') },
      opt.next ? el('p', { class: 'eyebrow', text: 'Tujuan berikutnya' }) : null,
      el('div', { class: 'card-head' },
        el('h2', { class: 'name', text: c.name }),
        d != null ? el('span', { class: 'dist', title: 'Jarak garis lurus', text: L.formatDistance(d) }) : null),
      sub ? el('p', { class: 'addr', text: sub }) : null,
      c.note ? el('p', { class: 'note', text: c.note }) : null,
      L.hasLoc(c) ? null : el('span', { class: 'tag', text: 'Belum ada titik lokasi' }),
      today && c.status ? el('span', { class: 'tag', text: 'Hari ini: ' + c.status }) : null,
      c.log.length ? el('p', { class: 'note', text: 'Kendala terakhir: ' + logLine(c.log[c.log.length - 1]) }) : null,
      // Di daftar antar, hasil antaran ditaruh paling bawah supaya dekat jempol.
      actions,
      second);
  }

  function waText() {
    try { return localStorage.getItem(KEY_WA) || WA_DEFAULT; } catch (e) { return WA_DEFAULT; }
  }

  function todayItems() {
    const d = dateStamp();
    return state.items.filter((c) => c.plan === d).sort((a, b) => a.order - b.order);
  }

  function update(id, patch) {
    const i = state.items.findIndex((c) => c.id === id);
    if (i < 0) return false;
    const prev = state.items.slice();
    state.items[i] = Object.assign({}, state.items[i], patch, { updatedAt: Date.now() });
    if (!save()) { state.items = prev; return false; }
    render();
    return true;
  }

  function renderAreas() {
    const areas = [...new Set(state.items.map((c) => c.area).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true }));
    if (!areas.includes(state.area)) state.area = '';
    const sel = $('areaFilter');
    sel.replaceChildren(
      el('option', { value: '', text: 'Semua area' }),
      ...areas.map((a) => el('option', { value: a, text: a + ' (' + state.items.filter((c) => c.area === a).length + ')' }))
    );
    sel.value = state.area;
    sel.hidden = !areas.length;
    $('areaList').replaceChildren(...areas.map((a) => el('option', { value: a })));
  }

  function render() {
    renderAreas();
    const view = state.view;
    const total = state.items.length;
    const today = todayItems();
    const open = today.filter((c) => !c.status);
    const done = today.filter((c) => c.status);
    const items = view === 'today' ? open.map((c) => ({ c, d: distanceOf(c) })) : visibleItems();

    document.body.dataset.view = view;
    $('filters').hidden = view === 'today' || !total;
    $('chips').hidden = view !== 'list';
    $('mapBox').hidden = view !== 'map';
    $('todayBar').hidden = view !== 'today' || !today.length;
    $('list').hidden = view === 'map';
    $('list').replaceChildren(...(view === 'map' ? [] : items.map(({ c, d }, i) =>
      card(c, d, { next: view === 'today' && i === 0 }))));
    $('doneTitle').hidden = view !== 'today' || !done.length;
    $('doneList').replaceChildren(...(view === 'today' ? done.map((c) => card(c, null, { done: true })) : []));

    $('badge').hidden = !open.length;
    $('badge').textContent = open.length;

    if (view === 'today' && today.length) {
      const retur = done.filter((c) => c.status === 'retur').length;
      $('nLeft').textContent = open.length;
      $('nDone').textContent = done.length - retur;
      $('nRetur').textContent = retur;
      $('progress').max = today.length;
      $('progress').value = done.length;
    }

    $('count').textContent = !total
      ? ''
      : view === 'today' || items.length === total
        ? total + ' customer'
        : items.length + ' dari ' + total + ' customer';

    let picked = null;
    if (view === 'map') {
      const points = items.map((x) => x.c).filter(L.hasLoc);
      map.draw(points, { route: today.filter(L.hasLoc), pos: state.pos, today: dateStamp(), picked: state.picked });
      picked = items.find((x) => x.c.id === state.picked);
      $('mapCard').replaceChildren(...(picked ? [card(picked.c, picked.d)] : []));
    }
    $('mapSheet').hidden = !picked;
    $('addBtn').hidden = view === 'today' || !!picked;

    let msg = '', cta = '';
    if (view === 'today') {
      if (!today.length) { msg = 'Belum ada tujuan hari ini.'; cta = 'Pilih customer'; }
      else if (!open.length) msg = 'Semua antaran hari ini selesai.';
    } else if (!total) {
      msg = 'Belum ada customer. Kalau sudah di depan rumahnya, tambahkan lalu tekan “Ambil lokasi saya sekarang”.';
      cta = 'Tambah customer pertama';
    } else if (view === 'map' && !items.some((x) => L.hasLoc(x.c))) {
      msg = 'Tidak ada customer dengan titik lokasi untuk ditampilkan.';
    } else if (view === 'list' && !items.length) {
      msg = 'Tidak ada hasil.'; cta = 'Hapus saringan';
    }
    $('empty').hidden = !msg;
    $('emptyText').textContent = msg;
    $('emptyBtn').hidden = !cta;
    $('emptyBtn').textContent = cta;
    renderBackupNote();
  }

  function renderBackupNote() {
    const last = lastBackup();
    const stale = !last || Date.now() - last > STALE_DAYS * 86400000;
    const show = state.view === 'list' && state.items.length >= 3 && stale;
    $('backupNote').hidden = !show;
    if (show) {
      $('backupNoteText').textContent = last
        ? 'Terakhir backup ' + Math.floor((Date.now() - last) / 86400000) + ' hari lalu.'
        : 'Data belum pernah di-backup.';
    }
  }

  function renderBackupInfo() {
    const last = lastBackup();
    $('backupInfo').textContent =
      state.items.length + ' customer tersimpan. ' +
      (last ? 'Backup terakhir: ' + new Date(last).toLocaleString('id-ID') + '.' : 'Belum pernah di-backup.');
  }

  /* ---------- Form tambah / ubah ---------- */

  const formDlg = $('formDlg');
  let editingId = null;
  let pendingLink = '';
  let snapshot = '';
  const formValues = () => ['fName', 'fPhone', 'fArea', 'fAddr', 'fLoc', 'fNote'].map((id) => $(id).value).join('\u0000');
  const mayClose = () => formValues() === snapshot || confirm('Buang perubahan yang belum disimpan?');
  let loc = null;
  let gpsCtl = null;

  function setLocStatus(msg, warn) {
    const s = $('locStatus');
    s.classList.toggle('warn', !!warn);
    if (msg) { s.textContent = msg; return; }
    if (!loc) { s.textContent = 'Belum ada titik lokasi.'; return; }
    let t = 'Titik tersimpan';
    if (loc.acc != null) {
      t += ' · akurasi ±' + Math.round(loc.acc) + ' m';
      if (loc.acc > 30) t += '. Kurang akurat, coba ambil ulang di tempat terbuka.';
    }
    s.textContent = t;
  }

  function showFormError(msg) {
    const e = $('formErr');
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  function openForm(c, prefill) {
    prefill = prefill || {};
    editingId = c ? c.id : null;
    $('formTitle').textContent = c ? 'Ubah customer' : 'Tambah customer';
    $('fName').value = c ? c.name : '';
    $('fAddr').value = c ? c.address : prefill.address || '';
    $('fNote').value = c ? c.note : prefill.note || '';
    $('fPhone').value = c ? c.phone : '';
    $('fArea').value = c ? c.area : state.area;
    if (!c) $('fName').value = prefill.name || '';
    pendingLink = c ? c.link : prefill.link || '';
    loc = c && L.hasLoc(c) ? { lat: c.lat, lng: c.lng, acc: c.acc } : prefill.loc || null;
    $('fLoc').value = loc ? L.formatCoord(loc) : '';
    $('deleteBtn').hidden = !c;
    $('gpsBtn').textContent = 'Ambil lokasi saya sekarang';
    showFormError('');
    setLocStatus();
    formDlg.showModal();
    snapshot = formValues();
  }

  $('fLoc').addEventListener('input', () => {
    const v = $('fLoc').value;
    if (!v.trim()) { loc = null; setLocStatus(); return; }
    const p = L.parseLocation(v);
    if (p) { loc = { lat: p.lat, lng: p.lng, acc: null }; setLocStatus(); }
    else {
      loc = null;
      setLocStatus('Belum terbaca. Tulis “lat, lng” atau tempel link Google Maps lengkap (link pendek maps.app.goo.gl tidak bisa dibaca).', true);
    }
  });
  $('fLoc').addEventListener('change', () => {
    if (loc) $('fLoc').value = L.formatCoord(loc);
  });

  $('gpsBtn').addEventListener('click', () => {
    if (gpsCtl) { gpsCtl.stop(); return; } // tekan lagi = berhenti dan pakai yang terbaik
    if (!navigator.geolocation) { setLocStatus(geoMsg(), true); return; }
    const btn = $('gpsBtn');
    btn.textContent = 'Berhenti dan pakai yang terbaik';
    setLocStatus('Mencari sinyal GPS… tunggu beberapa detik, sebaiknya di tempat terbuka.');
    gpsCtl = acquireBest({
      onUpdate: (b) => setLocStatus('Mencari sinyal GPS… akurasi saat ini ±' + Math.round(b.acc) + ' m')
    });
    gpsCtl.promise
      .then((best) => {
        if (!formDlg.open) return;
        loc = best;
        $('fLoc').value = L.formatCoord(loc);
        setLocStatus();
      })
      .catch((err) => { if (formDlg.open) setLocStatus(geoMsg(err), true); })
      .finally(() => {
        gpsCtl = null;
        btn.textContent = 'Ambil lokasi saya sekarang';
      });
  });

  formDlg.addEventListener('close', () => { if (gpsCtl) gpsCtl.stop(); });
  $('cancelBtn').addEventListener('click', () => { if (mayClose()) formDlg.close(); });
  // Tombol Kembali Android / Esc.
  formDlg.addEventListener('cancel', (e) => { if (!mayClose()) e.preventDefault(); });

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('fName').value.trim();
    if (!name) { showFormError('Nama wajib diisi.'); $('fName').focus(); return; }
    if ($('fLoc').value.trim() && !loc) {
      showFormError('Titik lokasi belum terbaca. Perbaiki atau kosongkan kolomnya.');
      $('fLoc').focus();
      return;
    }
    const old = state.items.find((x) => x.id === editingId);
    const same = state.items.find((x) => x.id !== editingId && x.name.toLowerCase() === name.toLowerCase());
    if (!old && same && !confirm('Sudah ada customer bernama “' + same.name + '”. Tetap simpan?')) return;
    const rec = L.normalizeRecord(Object.assign({}, old, {
      phone: $('fPhone').value,
      area: $('fArea').value,
      link: L.extractMapLink($('fNote').value) || pendingLink,
      id: editingId || L.uid(),
      name,
      address: $('fAddr').value,
      note: $('fNote').value,
      lat: loc ? loc.lat : null,
      lng: loc ? loc.lng : null,
      acc: loc ? loc.acc : null,
      updatedAt: Date.now()
    }));
    const prev = state.items.slice();
    const i = state.items.findIndex((x) => x.id === editingId);
    if (i >= 0) state.items[i] = rec; else state.items.push(rec);
    if (!save()) { state.items = prev; return; }
    requestPersist();
    formDlg.close();
    render();
    toast(i >= 0 ? 'Perubahan disimpan.' : 'Customer ditambahkan.');
  });

  $('deleteBtn').addEventListener('click', () => {
    const c = state.items.find((x) => x.id === editingId);
    if (!c || !confirm('Hapus “' + c.name + '”? Ini tidak bisa dibatalkan.')) return;
    const prev = state.items.slice();
    state.items = state.items.filter((x) => x.id !== editingId);
    if (!save()) { state.items = prev; return; }
    formDlg.close();
    render();
    toast('Customer dihapus.');
  });

  $('addBtn').addEventListener('click', () => openForm(null));

  /* ---------- Cari & urutkan ---------- */

  $('q').addEventListener('input', (e) => { state.query = e.target.value; render(); });

  function syncChips() {
    document.querySelectorAll('.chip').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort))
    );
  }

  document.querySelectorAll('.chip').forEach((b) =>
    b.addEventListener('click', async () => {
      const s = b.dataset.sort;
      if (s === 'near') {
        toast('Mencari posisimu…');
        try { state.pos = await getPositionOnce(); }
        catch (err) { toast(geoMsg(err), true); return; }
      }
      state.sort = s;
      syncChips();
      render();
    })
  );

  /* ---------- Tampilan, area, rute ---------- */

  async function locate() {
    toast('Mencari posisimu…');
    try { state.pos = await getPositionOnce(); return true; }
    catch (err) { toast(geoMsg(err), true); return false; }
  }

  function setView(view) {
    state.view = view;
    state.picked = null;
    document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.view === view)));
    render();
    window.scrollTo(0, 0);
    if (view === 'map') map.fitOnce();
  }
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  $('emptyBtn').addEventListener('click', () => {
    if (!state.items.length) openForm(null);
    else if (state.view === 'today') setView('list');
    else {
      state.query = ''; state.area = ''; $('q').value = '';
      render();
    }
  });
  $('mapClose').addEventListener('click', () => { state.picked = null; render(); });
  $('moreClose').addEventListener('click', () => $('moreDlg').close());
  $('moreDlg').addEventListener('click', (e) => { if (e.target === $('moreDlg')) $('moreDlg').close(); });

  $('areaFilter').addEventListener('change', (e) => {
    state.area = e.target.value;
    render();
    if (state.view === 'map') map.fit();
  });

  $('zoomIn').addEventListener('click', () => map.zoom(1.6));
  $('zoomOut').addEventListener('click', () => map.zoom(1 / 1.6));
  $('fitBtn').addEventListener('click', () => map.fit());
  $('meBtn').addEventListener('click', async () => {
    if (!(await locate())) return;
    render();
    map.center(state.pos);
  });

  $('orderBtn').addEventListener('click', async () => {
    const located = await locate();
    const open = todayItems().filter((c) => !c.status);
    const sorted = L.nearestOrder(state.pos, open);
    const done = todayItems().filter((c) => c.status);
    const rank = new Map(done.concat(sorted).map((c, i) => [c.id, i + 1]));
    const now = Date.now();
    const prev = state.items;
    state.items = state.items.map((c) => (rank.has(c.id) ? Object.assign({}, c, { order: rank.get(c.id), updatedAt: now }) : c));
    if (!save()) { state.items = prev; return; }
    render();
    toast(located ? 'Diurutkan dari posisimu (jarak garis lurus).' : 'GPS belum dapat. Diurutkan dari tujuan pertama.', !located);
  });

  /* ---------- Retur ---------- */

  const returDlg = $('returDlg');
  let returId = null;

  function logLine(e) {
    const when = new Date(e.t).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
    return when + ' · ' + e.type + (e.note ? ' · ' + e.note : '');
  }

  function openRetur(id) {
    const c = state.items.find((x) => x.id === id);
    if (!c) return;
    returId = id;
    $('returName').textContent = c.name;
    $('rNote').value = '';
    $('returLog').replaceChildren(...c.log.slice().reverse().map((e) => el('p', { class: 'note', text: logLine(e) })));
    $('returCopy').hidden = !c.log.length;
    returDlg.showModal();
  }

  $('returSave').addEventListener('click', () => {
    const c = state.items.find((x) => x.id === returId);
    if (!c) return;
    const log = c.log.concat({ t: Date.now(), type: $('rType').value, note: $('rNote').value.trim() }).slice(-20);
    const patch = { log };
    if (c.plan === dateStamp()) patch.status = 'retur';
    if (!update(returId, patch)) return;
    returDlg.close();
    toast('Kendala dicatat.');
  });

  $('returCopy').addEventListener('click', async () => {
    const c = state.items.find((x) => x.id === returId);
    if (!c) return;
    const text = [c.name, c.phone, c.address].filter(Boolean).join('\n') + '\n\n' + c.log.map(logLine).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Riwayat disalin.'); }
    catch (e) { toast('Gagal menyalin.', true); }
  });

  $('returClose').addEventListener('click', () => returDlg.close());

  /* ---------- Backup & pulihkan ---------- */

  const backupDlg = $('backupDlg');

  function buildBackup() {
    const json = JSON.stringify(
      { app: 'kurir-area', version: 2, exportedAt: new Date().toISOString(), customers: state.items },
      null,
      2
    );
    return { json, name: 'kurir-backup-' + dateStamp() + '.json' };
  }

  $('waText').addEventListener('change', (e) => {
    try {
      const v = e.target.value.trim();
      if (v) localStorage.setItem(KEY_WA, v); else localStorage.removeItem(KEY_WA);
      e.target.value = waText();
      render();
    } catch (err) { toast('Gagal menyimpan pesan.', true); }
  });

  function openBackup() {
    renderBackupInfo();
    $('waText').value = waText();
    const probe = new File(['{}'], 'x.json', { type: 'application/json' });
    $('shareBtn').hidden = !(navigator.canShare && navigator.canShare({ files: [probe] }));
    backupDlg.showModal();
  }

  $('menuBtn').addEventListener('click', openBackup);
  $('backupNowBtn').addEventListener('click', openBackup);
  $('closeBackup').addEventListener('click', () => backupDlg.close());
  backupDlg.addEventListener('click', (e) => { if (e.target === backupDlg) backupDlg.close(); });

  $('exportBtn').addEventListener('click', () => {
    if (!state.items.length) { toast('Belum ada data untuk di-backup.'); return; }
    const { json, name } = buildBackup();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    markBackup();
    toast('File backup disimpan: ' + name);
  });

  $('shareBtn').addEventListener('click', async () => {
    if (!state.items.length) { toast('Belum ada data untuk di-backup.'); return; }
    const { json, name } = buildBackup();
    try {
      await navigator.share({
        files: [new File([json], name, { type: 'application/json' })],
        title: 'Backup Kurir Area'
      });
      markBackup();
    } catch (err) {
      if (err && err.name !== 'AbortError') toast('Gagal membagikan file.', true);
    }
  });

  $('importFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      let data;
      try { data = JSON.parse(await f.text()); }
      catch (err) { toast('File itu bukan backup yang valid.', true); return; }
      const arr = Array.isArray(data) ? data : data && Array.isArray(data.customers) ? data.customers : null;
      if (!arr) { toast('File itu bukan backup yang valid.', true); return; }
      const incoming = arr.map((r) => L.normalizeRecord(r)).filter(Boolean);
      if (!incoming.length) { toast('Tidak ada data customer di file itu.', true); return; }

      const byId = new Map(state.items.map((c) => [c.id, c]));
      let added = 0, updated = 0;
      for (const inc of incoming) {
        const cur = byId.get(inc.id);
        if (!cur) { byId.set(inc.id, inc); added++; }
        else if (inc.updatedAt > cur.updatedAt) { byId.set(inc.id, inc); updated++; }
      }
      const prev = state.items;
      state.items = Array.from(byId.values());
      if (!save()) { state.items = prev; return; }
      requestPersist();
      render();
      renderBackupInfo();
      backupDlg.close();
      toast(added + ' customer baru, ' + updated + ' diperbarui.');
    } finally {
      e.target.value = '';
    }
  });

  /* ---------- Pasang aplikasi ---------- */

  let installEvt = null;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (isIos && !isStandalone) $('installBtn').hidden = false;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvt = e;
    $('installBtn').hidden = false;
  });
  $('installBtn').addEventListener('click', async () => {
    if (!installEvt) {
      if (isIos && !isStandalone) toast('Di Safari: ketuk tombol Bagikan lalu pilih "Tambah ke Layar Utama".');
      return;
    }
    installEvt.prompt();
    try { await installEvt.userChoice; } catch (err) { /* abaikan */ }
    installEvt = null;
    $('installBtn').hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    $('installBtn').hidden = true;
    toast('Aplikasi terpasang di layar utama.');
  });

  /* ---------- Service worker + notifikasi update ---------- */

  let updateRequested = false;

  function showUpdate(worker) {
    $('updateBar').hidden = false;
    $('reloadBtn').onclick = () => {
      updateRequested = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    };
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
          reg.addEventListener('updatefound', () => {
            const w = reg.installing;
            if (!w) return;
            w.addEventListener('statechange', () => {
              if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w);
            });
          });
          document.addEventListener('visibilitychange', () => {
            if (!document.hidden) reg.update().catch(() => {});
          });
        })
        .catch(() => {});
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested) location.reload();
    });
  }

  /* ---------- Buka dari shortcut / menu Bagikan ---------- */

  function handleLaunchParams() {
    const p = new URLSearchParams(location.search);
    const action = p.get('action');
    const shared = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join(' ').trim();
    if (!action && !shared) return;
    history.replaceState(null, '', location.pathname);
    if (shared) {
      const parsed = L.parseLocation(shared);
      const link = L.extractMapLink(shared);
      // Kiriman Google Maps biasanya: nama tempat, alamat, lalu link pendek.
      const lines = (p.get('text') || '').split('\n').map((x) => x.trim()).filter((x) => x && !/^https?:/.test(x));
      openForm(null, {
        loc: parsed ? { lat: parsed.lat, lng: parsed.lng, acc: null } : null,
        link,
        name: link ? (p.get('title') || lines[0] || '').slice(0, 120) : '',
        address: link ? lines.filter((x) => x !== (p.get('title') || lines[0])).join(', ').slice(0, 300) : '',
        note: parsed ? '' : shared.slice(0, 300)
      });
      toast(parsed ? 'Titik lokasi dari kiriman berhasil dibaca.'
        : link ? 'Link pendek belum berisi titik. Link disimpan, ambil titik saat di lokasi.'
          : 'Titik tidak terbaca. Teks kiriman dimasukkan ke catatan.', !parsed);
    } else if (action === 'add') {
      openForm(null);
    }
  }

  /* ---------- Mulai ---------- */

  map = window.KurirMap($('map'), (id) => { state.picked = id; render(); });
  // Perubahan dari tab/jendela lain jangan sampai tertimpa.
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state.items = load(); render(); } });
  // Hari berganti atau aplikasi dibuka lagi.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  state.items = load();
  requestPersist();
  render();
  syncChips();
  handleLaunchParams();
})();
