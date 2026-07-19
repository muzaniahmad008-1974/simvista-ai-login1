# Simulator Visi, Misi, Tujuan, dan Program Kegiatan — Versi Cloudflare + SSO + Batasan 1 Perangkat/Email

Paket ini **terpisah** dari tiga versi Cloudflare sebelumnya. Ini gabungan dari versi
SSO per-individu, ditambah satu batasan baru:

> **Satu email hanya boleh aktif di satu perangkat/peramban pada satu waktu, dan ikatan
> ini TIDAK memiliki masa kedaluwarsa maupun opsi ambil-alih mandiri.** Jika email yang
> sama dicoba dibuka di perangkat lain, perangkat kedua hanya akan menampilkan halaman
> info bahwa akun sedang aktif di perangkat lain — satu-satunya cara melepas ikatan
> adalah admin menghapusnya secara manual lewat dashboard Cloudflare.

## Struktur Proyek (flat, tanpa sub-folder)

```
.
├── index.html            Frontend aplikasi (sama persis, tidak diubah)
├── worker.js              SSO (verifikasi Access) + pembatasan perangkat (KV) + proxy + aset
├── wrangler.toml          Termasuk konfigurasi KV Namespace
├── .assetsignore
├── package.json
├── .dev.vars.example
└── .gitignore
```

## Cara Kerja Pembatasan Perangkat

1. Setiap peramban diberi **device_id** (cookie acak, tersimpan lama, `HttpOnly`+`Secure`).
2. Cloudflare KV menyimpan, untuk setiap email: perangkat mana yang sedang "terikat" dan
   kapan terakhir aktif.
3. Saat email yang sama diakses dari device_id yang **berbeda** → perangkat baru hanya
   akan melihat **halaman info** yang menjelaskan bahwa akun sedang aktif di perangkat
   lain — tidak ada tombol atau tindakan apa pun yang bisa dilakukan pengguna sendiri.
   Ikatan ini **tidak memiliki batas waktu kedaluwarsa**; satu-satunya cara melepasnya
   adalah admin menghapus entri KV terkait secara manual.
4. Tidak ada database pengguna terpisah untuk fitur ini — identitas tetap dari Cloudflare
   Access (SSO), pembatasan perangkat murni lapisan tambahan di atasnya.

## Bagian 1 — Deploy Worker

1. Buat repository GitHub **baru** khusus paket ini.
2. Upload semua file di paket ini sekaligus ke root repo (drag-and-drop lewat GitHub web —
   semua di level yang sama, tidak ada folder yang perlu dipertahankan strukturnya).
3. Di [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** →
   **Create application** → **Workers** → **Connect to Git** → pilih repo tersebut.
4. **Settings → Variables and Secrets**, tambahkan sebagai **Secret**:
   - `ANTHROPIC_API_KEY`

## Bagian 2 — Aktifkan Cloudflare Access (SSO)

Ikuti persis langkah di paket SSO sebelumnya:

1. Aktifkan **Zero Trust** (sekali per akun), tentukan nama tim.
2. Pilih Identity Provider di **Settings → Authentication → Login methods** — disarankan
   **One-time PIN** untuk mulai cepat (per-individu lewat verifikasi email, tanpa setup
   tambahan).
3. Buat **Access Application** (Access → Applications → Add → Self-hosted) yang melindungi
   domain Worker ini, atur Policy siapa yang boleh masuk.
4. Salin **Application Audience (AUD) Tag**.
5. Kembali ke **Settings → Variables and Secrets** project Worker ini, tambahkan:
   - `ACCESS_TEAM_DOMAIN` = `namatim.cloudflareaccess.com`
   - `ACCESS_AUD` = AUD Tag dari langkah 4

## Bagian 3 — Buat KV Namespace untuk Pembatasan Perangkat (baru di paket ini)

1. Di dashboard Cloudflare → **Workers & Pages → KV** (di sidebar, mungkin tertulis
   "Storage & Databases → KV").
2. Klik **Create a namespace**, beri nama bebas, mis. `device-bindings`.
3. Setelah dibuat, salin **Namespace ID**-nya.
4. Buka project Worker ini → **Settings → Bindings** (atau **Variables and Bindings**) →
   **Add binding** → pilih tipe **KV Namespace**:
   - **Variable name**: `DEVICE_BINDINGS` (harus persis, karena dipakai oleh `worker.js`)
   - **KV namespace**: pilih `device-bindings` yang baru dibuat
5. Simpan, lalu **Trigger deployment baru** (retry/redeploy) agar binding aktif.

> Alternatif lewat CLI: `wrangler kv namespace create DEVICE_BINDINGS`, lalu tempel ID
> yang muncul ke `wrangler.toml` pada baris `id = "..."`.

## Bagian 4 — Uji

1. Buka aplikasi di **Peramban/perangkat A**, login lewat Access.
2. Buka aplikasi yang sama di **Peramban lain atau perangkat B** (mis. jendela Incognito
   berbeda, atau HP), login dengan **email yang sama**.
3. Perangkat B akan menampilkan halaman info **"Akun ini sedang aktif di perangkat lain"**
   — tanpa tombol apa pun. Perangkat B tetap terblokir sampai admin melepas ikatannya
   secara manual (lihat bagian berikut).

## Melepas Ikatan Perangkat Secara Manual (Admin)

Karena tidak ada tombol ambil-alih maupun masa kedaluwarsa, **satu-satunya cara** memindahkan
akun ke perangkat baru (mis. karena perangkat lama hilang/rusak, atau memang perlu ganti
perangkat) adalah: buka **Workers & Pages → KV → namespace `device-bindings`**, cari entri
dengan key berupa alamat email pengguna tersebut, dan hapus entri itu secara manual.
Permintaan berikutnya dari perangkat mana pun akan otomatis terikat ulang.

## Catatan Keamanan

- Pembatasan ini **per-email**, bukan per-orang — bila satu email dipakai bergantian oleh
  banyak orang, hanya perangkat pertama yang bisa mengakses; sisanya akan selalu terblokir
  sampai admin melepas ikatannya.
- Cookie `device_id` memakai `HttpOnly`+`Secure`+`SameSite=Lax`, tidak bisa dibaca lewat
  JavaScript di peramban.
- Menghapus cookie peramban (clear site data) akan membuat perangkat itu dianggap
  "perangkat baru" pada kunjungan berikutnya, dan akan **langsung terblokir** karena ikatan
  lama (dengan device_id sebelumnya) masih tercatat di KV — admin perlu melepasnya secara
  manual bila ini terjadi pada pengguna yang sah.

## Fitur Aplikasi

- Profil Sekolah & tahap kesiapan
- Analisis Karakteristik (Rapor Pendidikan, Kondisi & Kebutuhan Murid, Karakteristik Pendidik
  & Tenaga Kependidikan, Sarana & Prasarana) dengan contoh isian siap pakai
- Menjaring Aspirasi warga satuan pendidikan dengan contoh jawaban per pertanyaan
- Merumuskan Visi dibantu AI, lengkap dengan akronim visi dari kata-kata di kalimat visi
- Merumuskan Misi (kalimat tindakan per indikator visi)
- Merumuskan Tujuan (SMART + Evaluated + Reviewed, ditautkan ke 8 Dimensi Profil Lulusan)
- Program Kegiatan per tujuan, dengan draf AI dan contoh siap pakai
- Penyelarasan akhir otomatis (7 pertanyaan dari panduan) dan Dokumen Final
- Ekspor: Salin Teks, Unduh .txt, Cetak/Simpan sebagai PDF, dan Unduh Word (.doc)
