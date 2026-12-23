# Kurir Area

PWA untuk mencatat nama, alamat, dan titik lokasi customer di areamu. Jalan offline, data hanya tersimpan di HP.

## Coba di Termux

```bash
cd ~/kurir-pwa
npx serve
```

Buka `http://localhost:3000` di Chrome (tab incognito untuk tes). Di `localhost`, GPS dan service worker sudah berfungsi tanpa HTTPS.

## Fitur

- Simpan nama, alamat/patokan, titik lokasi, dan catatan.
- Titik lokasi: tombol "Ambil lokasi saya sekarang" (memantau GPS beberapa detik dan memakai bacaan paling akurat), ketik "lat, lng", atau tempel link Google Maps lengkap.
- Navigasi lewat `geo:` sehingga Android menampilkan pilihan aplikasi peta (Google Maps, Waze, dll). Ada juga tombol Google Maps.
- Tab Peta: peta titik offline (tanpa gambar jalan), geser, cubit untuk zoom, posisi saya.
- Area/blok/RT untuk mengelompokkan dan menyaring.
- Antar hari ini: urutkan rute (titik terdekat berikutnya, garis lurus), tandai terkirim atau retur.
- Chat WhatsApp dengan pesan konfirmasi yang bisa diubah, tombol telepon, catatan kendala retur.
- Cari, urut A–Z, terdekat, atau terbaru diubah.
- Backup dan pulihkan lewat file JSON (bisa dibagikan ke WhatsApp/Drive bila didukung).
- Setelah dipasang: menu Bagikan Android bisa mengirim lokasi (misalnya dari WhatsApp) langsung ke form tambah customer, dan ada shortcut "Tambah customer".

## Struktur

- `index.html`, `styles.css`, `app.js`: tampilan dan logika
- `map.js`: peta titik SVG
- `lib.js`: fungsi murni (baca koordinat, jarak, link peta)
- `sw.js`: service worker (cache aset, fallback offline, alur update)
- `manifest.webmanifest`, `icons/`: pengaturan instalasi
- `offline.html`: halaman cadangan

Semua path relatif, jadi aman dipakai di GitHub Pages (`https://<user>.github.io/<repo>/`).
