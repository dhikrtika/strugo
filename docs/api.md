# Format data app dan server

Status: disepakati berdua pada 28 Desember 2026 ([issue #1](https://github.com/dhikrtika/strugo/issues/1)). Semua contoh memakai data palsu.

## Aturan umum

- Semua alamat diawali `/v1`. Isi kiriman dan balasan memakai JSON.
- Saat sudah online, wajib HTTPS. HTTP hanya untuk mencoba di komputer sendiri.
- Gambar struk tidak pernah dikirim ke server. App hanya mengirim teksnya.
- Teks struk tidak disimpan dan tidak masuk log, termasuk saat gagal dibaca. Token juga tidak masuk log.
- Setiap pengguna hanya bisa melihat dan mengubah datanya sendiri. Server memeriksa ini di setiap permintaan.
- Semua kolom di contoh kiriman wajib diisi, kecuali disebut boleh kosong.
- Kolom yang tidak dikenal diabaikan, baik oleh server maupun app.

| Alamat | Guna |
|---|---|
| `POST /v1/auth/google` | Login |
| `DELETE /v1/auth/session` | Keluar |
| `POST /v1/struk` | Kirim teks struk |
| `GET /v1/pengeluaran?bulan=YYYY-MM` | Daftar pengeluaran |
| `POST /v1/pengeluaran` | Tambah manual |
| `PATCH /v1/pengeluaran/{id}` | Edit |
| `DELETE /v1/pengeluaran/{id}` | Hapus |
| `PUT /v1/budget/{bulan}` | Isi atau ubah budget |
| `GET /v1/ringkasan?bulan=YYYY-MM` | Budget, total, dan sisa |

### Arti kolom

| Kolom | Aturan |
|---|---|
| `nominal` | Rupiah bulat, angka JSON dari 1 sampai 1000000000. Tulis `25000`, bukan `"25.000"`, `"25000"`, atau `25000.5`. |
| `merchant` | Nama toko, 1 sampai 100 karakter setelah spasi di awal dan akhir dibuang. `null` jika tidak terbaca dari struk. |
| `tanggal` | Tanggal transaksi di tempat pengguna, `YYYY-MM-DD`. Tanpa jam dan zona waktu, karena Indonesia punya tiga zona waktu. |
| `bulan` | `YYYY-MM`. Bulan sebuah pengeluaran diambil dari `tanggal`, bukan dari `dibuat_pada`. |
| `tanggal_hari_ini` | Tanggal hari ini menurut HP, `YYYY-MM-DD`. Server tidak menebak tanggal pengguna. |
| `id` | UUID pengeluaran, dibuat server. |
| `sumber` | `"struk"` atau `"manual"`, diisi server sesuai alamat yang dipakai. |
| `dibuat_pada` | Waktu data disimpan, dalam UTC. Contoh: `2026-12-28T05:15:30Z`. |
| `id_permintaan` | UUID yang dibuat app, satu untuk setiap penyimpanan. |

Server perlu memakai mode ketat (strict) untuk `nominal`. Tanpa itu, Pydantic mengubah teks `"25000"` menjadi angka.

### Tombol ditekan dua kali atau koneksi putus

`POST /v1/struk` dan `POST /v1/pengeluaran` memakai `id_permintaan`.

- App membuat UUID baru saat mulai menyimpan, lalu memakai UUID yang sama setiap kali mencoba lagi.
- Jika `id_permintaan` sudah pernah berhasil untuk pengguna itu, server membalas 201 dengan pengeluaran yang dulu disimpan. Tidak ada data baru, walau isi kirimannya berbeda.
- Kiriman yang gagal (misalnya 409 atau 422) tidak menyimpan apa pun, jadi UUID-nya boleh dipakai lagi.
- Pasangan pengguna dan `id_permintaan` harus unik di database, supaya dua kiriman bersamaan tetap aman. Jika kiriman kedua ditolak database karena aturan unik ini, server membalas 201 dengan pengeluaran yang sudah tersimpan, bukan 500.
- App menampilkan data dari balasan, bukan dari form.

## Login

### `POST /v1/auth/google`

App mengirim token ID dari Google. Alamat ini tidak butuh `Authorization`.

```json
{"id_token": "contoh-token-id-google"}
```

`id_token`: 1 sampai 10000 karakter. Jika kosong atau tidak dikirim, balasannya 422 `isian_tidak_valid`.

Server memeriksa token itu: tanda tangan Google, tujuannya memang Strugo, dan belum kedaluwarsa. Pengguna dikenali dari `sub` di token, bukan dari email. Login pertama membuat pengguna baru.

Balasan 200:

```json
{"token": "contoh-token-sesi-acak", "kedaluwarsa_pada": "2027-01-27T05:00:00Z"}
```

`token` adalah token acak buatan server, bukan token Google. Masa berlakunya 30 hari sejak login dan tidak diperpanjang otomatis. App menyimpannya di penyimpanan aman HP.

Semua alamat lain butuh header ini:

```http
Authorization: Bearer contoh-token-sesi-acak
```

Jika header tidak ada, atau token salah atau kedaluwarsa, balasannya 401 dan app kembali ke layar login.

### `DELETE /v1/auth/session`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. Balasan 204, tanpa isi. Hanya sesi di HP ini yang berakhir. App selalu menghapus token dari HP, juga saat balasannya 401 atau tidak ada internet.

## Kirim teks struk

### `POST /v1/struk`

```json
{
  "id_permintaan": "7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10",
  "teks": "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456",
  "tanggal_hari_ini": "2026-12-28",
  "simpan_walau_mirip": false
}
```

- `teks`: 1 sampai 10000 karakter. Teks yang hanya berisi spasi dianggap kosong.
- `simpan_walau_mirip`: boleh tidak dikirim. Nilai awalnya `false`.

Balasan 201, pengeluaran sudah tersimpan:

```json
{"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "nominal": 25000, "merchant": "WARUNG BU SARI",
 "tanggal": "2026-12-28", "sumber": "struk", "dibuat_pada": "2026-12-28T05:15:30Z"}
```

Urutan kerja server setelah login dan isian diperiksa:

1. Jika `id_permintaan` sudah pernah berhasil, balas dengan pengeluaran yang dulu.
2. Ambil nominal, merchant, dan tanggal, lalu buang teksnya. Biaya admin dan nomor referensi bukan nominal.
3. Jika nominal tidak terbaca, atau terbaca tetapi di luar batas 1 sampai 1000000000, balas 422 `nominal_tidak_terbaca`. Tidak ada yang disimpan.
4. Jika merchant tidak terbaca, isi `null`. Jika lebih dari 100 karakter, potong. Jika tanggal tidak terbaca, pakai `tanggal_hari_ini`.
5. Periksa kemungkinan dobel, lalu simpan. Jika `simpan_walau_mirip` bernilai `true`, lewati pemeriksaan dobel dan langsung simpan.

Balasan 422 saat nominal tidak terbaca. App membuka form isian, lalu menyimpannya lewat `POST /v1/pengeluaran` dengan `id_permintaan` baru:

```json
{"error": {"kode": "nominal_tidak_terbaca", "pesan": "Nominal tidak terbaca. Isi sendiri, ya."}}
```

### Struk yang sama dikirim dua kali

Server mencari pengeluaran milik pengguna yang `nominal`, `merchant`, dan `tanggal`-nya sama persis, termasuk yang diisi manual. `null` dianggap sama dengan `null`. Jika ada, tidak ada yang disimpan dan balasannya 409. Kolom `pengeluaran` berisi data yang sudah ada. Jika ada beberapa, pilih yang terakhir dibuat.

```json
{
  "error": {"kode": "mungkin_dobel", "pesan": "Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?"},
  "pengeluaran": {"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "nominal": 25000, "merchant": "WARUNG BU SARI",
 "tanggal": "2026-12-28", "sumber": "struk", "dibuat_pada": "2026-12-28T05:15:30Z"}
}
```

App bertanya ke pengguna, karena dua pembelian yang sama dalam sehari bisa saja benar.

- Pengguna memilih tidak: selesai, tidak perlu mengirim apa pun.
- Pengguna memilih simpan: kirim ulang isi yang sama dengan `simpan_walau_mirip` bernilai `true`. Balasannya 201.

Tambah manual dan edit tidak memakai pemeriksaan ini.

## Pengeluaran

### `GET /v1/pengeluaran?bulan=2026-12`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. `bulan` wajib. Urutannya dari `tanggal` terbaru. Jika tanggalnya sama, yang terakhir dibuat ada di atas. Semua data bulan itu dikirim sekaligus.

Balasan 200, setelah contoh tambah dan edit di bawah:

```json
{
  "pengeluaran": [
    {"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "nominal": 18000, "merchant": "Fotokopi Kampus", "tanggal": "2026-12-28", "sumber": "manual", "dibuat_pada": "2026-12-28T06:02:10Z"},
    {"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "nominal": 25000, "merchant": "WARUNG BU SARI", "tanggal": "2026-12-28", "sumber": "struk", "dibuat_pada": "2026-12-28T05:15:30Z"},
    {"id": "e61d7f30-84b2-4c1e-b7a9-05f3d2c8961b", "nominal": 325000, "merchant": "TOKO BUKU CONTOH", "tanggal": "2026-12-05", "sumber": "struk", "dibuat_pada": "2026-12-05T09:40:00Z"},
    {"id": "9a05c8d4-6f1b-4a72-8d5e-c3b7e2f0146a", "nominal": 32000, "merchant": null, "tanggal": "2026-12-03", "sumber": "struk", "dibuat_pada": "2026-12-03T11:20:45Z"}
  ]
}
```

Jika belum ada data, balasannya tetap 200 dengan `{"pengeluaran": []}`.

### `POST /v1/pengeluaran`

Untuk bayar tunai atau struk yang tidak terbaca. `merchant` wajib dan tidak boleh `null`.

```json
{"id_permintaan": "c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72",
 "nominal": 15000, "merchant": "Fotokopi Kampus", "tanggal": "2026-12-28"}
```

Balasan 201:

```json
{"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "nominal": 15000, "merchant": "Fotokopi Kampus",
 "tanggal": "2026-12-28", "sumber": "manual", "dibuat_pada": "2026-12-28T06:02:10Z"}
```

### `PATCH /v1/pengeluaran/{id}`

Contoh: `PATCH /v1/pengeluaran/b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24`. Kirim hanya kolom yang berubah: `nominal`, `merchant`, atau `tanggal`. Nilai `null` ditolak. Kolom yang tidak dikirim tetap seperti semula.

- Minimal satu dari tiga kolom itu wajib dikirim. Jika tidak ada, balasannya 422 `isian_tidak_valid`.
- Jika `id` di alamat bukan UUID yang benar, balasannya 404 `tidak_ditemukan`.

```json
{"nominal": 18000}
```

Balasan 200, pengeluaran lengkap setelah diedit:

```json
{"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "nominal": 18000, "merchant": "Fotokopi Kampus",
 "tanggal": "2026-12-28", "sumber": "manual", "dibuat_pada": "2026-12-28T06:02:10Z"}
```

### `DELETE /v1/pengeluaran/{id}`

Contoh: `DELETE /v1/pengeluaran/5e7c1d92-0b3f-4a68-8f21-d4a90b6c3e17`. Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. Balasan 204, tanpa isi.

- App bertanya dulu ke pengguna sebelum mengirim permintaan ini.
- Server hanya menghapus pengeluaran milik pengguna itu. Data terhapus permanen dan tidak bisa dikembalikan.
- Jika `id` tidak ditemukan, milik orang lain, atau bukan UUID yang benar, balasannya 404 `tidak_ditemukan`. Tidak ada yang terhapus.
- Jika koneksi putus, app boleh mengirim ulang. Jika balasan kiriman ulang itu 404, app menganggap datanya sudah terhapus.
- `total` dan `sisa` tidak lagi menghitung pengeluaran yang dihapus. App memuat ulang daftar dan ringkasan.
- `id_permintaan` milik pengeluaran itu ikut terhapus, jadi app tidak boleh mengirim ulang permintaan simpan yang lama.

## Budget, total, dan sisa

### `PUT /v1/budget/{bulan}`

Contoh: `PUT /v1/budget/2026-12`. Aturan `nominal` sama seperti di atas.

```json
{"nominal": 1500000}
```

Balasan 200, baik untuk budget baru maupun yang diubah:

```json
{"bulan": "2026-12", "nominal": 1500000}
```

### `GET /v1/ringkasan?bulan=2026-12`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. `bulan` wajib. App mengirim bulan menurut tanggal di HP, jadi hitungan mulai lagi tanggal 1 waktu setempat.

Balasan 200:

```json
{"bulan": "2026-12", "budget": 1500000, "total": 400000, "sisa": 1100000}
```

- `total` adalah jumlah semua pengeluaran bulan itu, atau 0 jika belum ada. `total` boleh lebih dari 1000000000.
- `sisa` adalah `budget` dikurangi `total`. Nilainya boleh minus.
- Jika bulan itu tidak punya budget sendiri, pakai budget dari bulan terdekat sebelumnya.
- Jika bulan itu dan semua bulan sebelumnya tidak punya budget, `budget` dan `sisa` bernilai `null`:

```json
{"bulan": "2026-11", "budget": null, "total": 75000, "sisa": null}
```

## Error

Bentuk `error` selalu sama. `pesan` boleh langsung ditampilkan app. `isian` hanya ada jika kesalahannya pada kolom tertentu.

```json
{
  "error": {"kode": "isian_tidak_valid", "pesan": "Ada isian yang perlu diperbaiki.",
    "isian": {"nominal": "Nominal harus lebih dari 0."}}
}
```

| HTTP | `kode` | Kapan | Yang dilakukan app |
|---|---|---|---|
| 401 | `login_google_gagal` | Token Google palsu atau kedaluwarsa | Tetap di layar login, tampilkan `pesan` |
| 401 | `sesi_tidak_berlaku` | Token sesi tidak ada, salah, atau kedaluwarsa | Hapus token, buka layar login |
| 404 | `tidak_ditemukan` | Data atau alamat tidak ada, data milik orang lain, atau `id` bukan UUID yang benar | Tampilkan `pesan`, muat ulang daftar. Khusus kirim ulang hapus, anggap sudah terhapus |
| 405 | `metode_tidak_didukung` | Metode HTTP salah | Tampilkan `pesan`, perbaiki kode app |
| 409 | `mungkin_dobel` | Struk mirip data yang sudah ada | Tanya pengguna |
| 422 | `nominal_tidak_terbaca` | Nominal di teks struk tidak terbaca atau di luar batas | Buka form isian |
| 422 | `isian_tidak_valid` | Isian salah atau JSON rusak | Tampilkan pesan di kolomnya. Jika `teks` yang salah, buka form isian |
| 500 | `kesalahan_server` | Server bermasalah, termasuk saat Google tidak bisa dihubungi | Tampilkan `pesan` dan tombol coba lagi |

- Khusus `mungkin_dobel`, ada kolom tambahan `pengeluaran` di luar `error`. Contohnya ada di bagian struk yang sama.
- Bentuk error bawaan FastAPI berbeda, jadi server wajib mengubahnya ke bentuk ini. Ini berlaku untuk 422, 404, 405, dan 500.
- Error 422 bawaan FastAPI juga bisa memuat isi kiriman. Jangan pernah mengembalikan atau mencatat teks struk di error.
- Tidak ada internet bukan error dari server. App membuat pesannya sendiri. Saat mencoba menyimpan lagi, pakai `id_permintaan` yang sama.
- Jika balasan error bukan JSON atau `kode`-nya tidak dikenal, app menampilkan pesan umum.

## Keputusan

Disepakati berdua pada 28 Desember 2026:

- Hapus pengeluaran masuk versi 1 ([issue #15](https://github.com/dhikrtika/strugo/issues/15) dan [issue #16](https://github.com/dhikrtika/strugo/issues/16)).
- Budget terbawa ke bulan berikutnya sampai diubah.
- Login berlaku 30 hari.

## Mengubah dokumen ini

Kabari teman satu tim dulu, lalu buka PR. Ubah kode setelah PR disetujui.
