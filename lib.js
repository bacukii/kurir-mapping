/* Fungsi murni (tanpa DOM) supaya mudah dites: baca titik lokasi, jarak, link peta, validasi data. */
(function (root) {
  'use strict';

  var DEC = '-?\\d+\\.\\d+';

  function valid(lat, lng) {
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      !(lat === 0 && lng === 0)
    );
  }

  // Urutan penting: !3d!4d = titik tempat sebenarnya, @ = tengah layar peta.
  var PATTERNS = [
    new RegExp('!3d(' + DEC + ')!4d(' + DEC + ')'),
    new RegExp('@(' + DEC + '),(' + DEC + ')'),
    new RegExp('[?&](?:q|ll|query|destination|daddr|center)=\\s*(' + DEC + ')\\s*,\\s*(' + DEC + ')'),
    new RegExp('geo:(' + DEC + '),(' + DEC + ')'),
    new RegExp('^\\s*(' + DEC + ')\\s*[,;\\s]\\s*(' + DEC + ')\\s*$'),
    /(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/
  ];

  // Terima "lat, lng", link Google Maps lengkap, geo: URI, atau teks yang memuat koordinat.
  function parseLocation(text) {
    if (typeof text !== 'string') return null;
    var s = text.trim();
    if (!s) return null;
    try {
      s = decodeURIComponent(s);
    } catch (e) {
      /* biarkan apa adanya */
    }
    // Di link, "+" setelah koma berarti spasi (q=-6.2,+106.8).
    s = s.replace(/,\+/g, ',');
    for (var i = 0; i < PATTERNS.length; i++) {
      var m = PATTERNS[i].exec(s);
      if (!m) continue;
      var lat = parseFloat(m[1]);
      var lng = parseFloat(m[2]);
      if (valid(lat, lng)) return { lat: lat, lng: lng };
    }
    return null;
  }

  function formatCoord(p) {
    return p.lat.toFixed(6) + ', ' + p.lng.toFixed(6);
  }

  function haversine(a, b) {
    var R = 6371000;
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLng = (b.lng - a.lng) * rad;
    var s =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function formatDistance(m) {
    if (m < 20) return '< 20 m';
    if (m < 1000) return Math.round(m / 10) * 10 + ' m';
    var km = m / 1000;
    return (km < 10 ? km.toFixed(1).replace('.', ',') : String(Math.round(km))) + ' km';
  }

  function hasLoc(c) {
    return c.lat != null && c.lng != null;
  }

  function safeLabel(s) {
    return encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');
  }

  // geo: membuka pemilih aplikasi peta di Android (Google Maps, Waze, OsmAnd, dll).
  function mapLinks(c) {
    if (hasLoc(c)) {
      var ll = c.lat.toFixed(6) + ',' + c.lng.toFixed(6);
      return {
        precise: true,
        geo: 'geo:' + ll + '?q=' + ll + '(' + safeLabel(c.name) + ')',
        web: 'https://www.google.com/maps/dir/?api=1&destination=' + ll
      };
    }
    var q = c.address || '';
    if (!q) return null;
    return {
      precise: false,
      geo: 'geo:0,0?q=' + encodeURIComponent(q),
      web: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q)
    };
  }

  function uid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function str(v, max) {
    return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '';
  }

  function num(v) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }

  // Nomor HP Indonesia ke format internasional untuk wa.me. '' jika tidak masuk akal.
  function waNumber(phone) {
    var d = String(phone || '').replace(/\D/g, '');
    if (d.charAt(0) === '0') d = '62' + d.slice(1);
    else if (d.charAt(0) === '8') d = '62' + d;
    return d.length >= 9 && d.length <= 15 ? d : '';
  }

  // Ambil link Google Maps (termasuk link pendek) dari teks bebas.
  function extractMapLink(text) {
    var m = /https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)[^\s"'<>]*/i.exec(String(text || ''));
    return m ? m[0].slice(0, 500) : '';
  }

  // Urutan antar: selalu ke titik terdekat berikutnya (garis lurus). Tanpa titik ditaruh di akhir.
  function nearestOrder(start, items) {
    var rest = items.filter(hasLoc);
    var out = [];
    var cur = start || rest[0];
    while (rest.length) {
      var best = 0;
      for (var i = 1; i < rest.length; i++) {
        if (haversine(cur, rest[i]) < haversine(cur, rest[best])) best = i;
      }
      cur = rest.splice(best, 1)[0];
      out.push(cur);
    }
    return out.concat(items.filter(function (c) { return !hasLoc(c); }));
  }

  function normalizeLog(v) {
    if (!Array.isArray(v)) return [];
    return v
      .filter(function (e) { return e && num(e.t) !== null && str(e.type, 60); })
      .map(function (e) { return { t: num(e.t), type: str(e.type, 60), note: str(e.note, 300) }; })
      .slice(-20);
  }

  // Bersihkan satu data customer (dari penyimpanan atau file backup). Null jika tidak layak.
  function normalizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var name = str(raw.name, 120);
    if (!name) return null;
    var lat = num(raw.lat);
    var lng = num(raw.lng);
    if (lat === null || lng === null || !valid(lat, lng)) {
      lat = null;
      lng = null;
    }
    var acc = num(raw.acc);
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : uid(),
      name: name,
      address: str(raw.address, 300),
      note: str(raw.note, 300),
      phone: str(raw.phone, 24),
      area: str(raw.area, 40),
      link: extractMapLink(raw.link),
      plan: /^\d{4}-\d{2}-\d{2}$/.test(raw.plan) ? raw.plan : '',
      order: num(raw.order) || 0,
      status: raw.status === 'terkirim' || raw.status === 'retur' ? raw.status : '',
      log: normalizeLog(raw.log),
      lat: lat,
      lng: lng,
      acc: acc !== null && acc >= 0 ? acc : null,
      updatedAt: num(raw.updatedAt) || 0
    };
  }

  var api = {
    parseLocation: parseLocation,
    formatCoord: formatCoord,
    haversine: haversine,
    formatDistance: formatDistance,
    hasLoc: hasLoc,
    mapLinks: mapLinks,
    normalizeRecord: normalizeRecord,
    uid: uid,
    waNumber: waNumber,
    extractMapLink: extractMapLink,
    nearestOrder: nearestOrder
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KurirLib = api;
})(typeof window !== 'undefined' ? window : globalThis);
