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
| `POST /v1/feedback` | Kirim masukan tanpa login |
| `POST /v1/receipts/read` | Baca struk tanpa login |
| `POST /v1/receipts` | Baca struk dan simpan pengeluaran |
| `GET /v1/expenses?month=YYYY-MM` | Daftar pengeluaran |
| `POST /v1/expenses` | Tambah manual atau pindahkan dari HP |
| `PATCH /v1/expenses/{id}` | Edit |
| `DELETE /v1/expenses/{id}` | Hapus |
| `PUT /v1/budgets/{month}` | Isi atau ubah budget |
| `GET /v1/summary?month=YYYY-MM` | Budget, total, dan sisa |

### Arti kolom

| Kolom | Aturan |
|---|---|
| `amount` | Rupiah bulat, angka JSON dari 1 sampai 1000000000. Tulis `25000`, bukan `"25.000"`, `"25000"`, atau `25000.5`. |
| `merchant` | Nama toko, 1 sampai 100 karakter setelah spasi di awal dan akhir dibuang. Tidak boleh mengandung karakter NUL. Boleh `null` jika nama toko tidak terbaca dari struk, termasuk saat memindahkan catatan dari HP. Saat edit, `null` ditolak. |
| `spent_on` | Tanggal transaksi di tempat pengguna, `YYYY-MM-DD`. Tanpa jam dan zona waktu, karena Indonesia punya tiga zona waktu. |
| `month` | `YYYY-MM`. Bulan sebuah pengeluaran diambil dari `spent_on`, bukan dari `created_at`. |
| `today` | Tanggal hari ini menurut HP, `YYYY-MM-DD`. Server tidak menebak tanggal pengguna. |
| `id` | UUID pengeluaran, dibuat server. |
| `source` | `"receipt"` atau `"manual"`, diisi server sesuai alamat yang dipakai. |
| `created_at` | Waktu data disimpan, dalam UTC. Contoh: `2026-12-28T05:15:30Z`. |
| `request_id` | UUID yang dibuat app, satu untuk setiap penyimpanan. |

Dalam balasan `POST /v1/receipts/read` saja, `amount` dan `spent_on` juga bisa bernilai `null` jika struk tidak jelas.

Server perlu memakai mode ketat (strict) untuk `amount`. Tanpa itu, Pydantic mengubah teks `"25000"` menjadi angka.

### Tombol ditekan dua kali atau koneksi putus

`POST /v1/receipts` dan `POST /v1/expenses` memakai `request_id`.

- App membuat UUID baru saat mulai menyimpan, lalu memakai UUID yang sama setiap kali mencoba lagi.
- Jika `request_id` sudah pernah berhasil untuk pengguna itu, server membalas 201 dengan data pengeluaran yang tersimpan saat ini, termasuk perubahan lewat `PATCH`. Tidak ada data baru, walau isi kirimannya berbeda.
- Kiriman yang gagal (misalnya 409 atau 422) tidak menyimpan apa pun, jadi UUID-nya boleh dipakai lagi.
- Pasangan pengguna dan `request_id` harus unik di database, supaya dua kiriman bersamaan tetap aman. Jika kiriman kedua ditolak database karena aturan unik ini, server membalas 201 dengan pengeluaran yang sudah tersimpan, bukan 500.
- App menampilkan data dari balasan, bukan dari form.

## Login

### `POST /v1/auth/google`

App mengirim token ID dari Google. Alamat ini tidak butuh `Authorization`.

```json
{"id_token": "contoh-token-id-google"}
```

`id_token`: 1 sampai 10000 karakter. Jika kosong atau tidak dikirim, balasannya 422 `validation_error`.

Server memeriksa tanda tangan Google, tujuan token (Strugo), dan masa berlaku token. Waktu penerbitan (`iat`) boleh hingga 10 detik lebih maju dari jam server. Token langsung ditolak saat mencapai waktu kedaluwarsa (`exp`). Pengguna dikenali dari `sub` di token, bukan dari email. Login pertama membuat pengguna baru.

Balasan 200:

```json
{"token": "contoh-token-sesi-acak", "expires_at": "2027-01-27T05:00:00Z"}
```

`token` adalah token acak buatan server, bukan token Google. Masa berlakunya 30 hari sejak login dan tidak diperpanjang otomatis. App menyimpannya di penyimpanan aman HP.

Semua alamat selain `POST /v1/auth/google`, `POST /v1/receipts/read` dan `POST /v1/feedback` butuh header ini:

```http
Authorization: Bearer contoh-token-sesi-acak
```

Untuk alamat yang butuh login, jika header tidak ada atau token salah atau kedaluwarsa, balasannya 401 dan app kembali ke layar login.

### `DELETE /v1/auth/session`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. Balasan 204, tanpa isi. Hanya sesi di HP ini yang berakhir. App selalu menghapus token dari HP, juga saat balasannya 401 atau tidak ada internet.

## Hapus akun

### `DELETE /v1/account`

Kirim hanya header `Authorization`, tanpa isi dan tanpa ID pengguna. Server menghapus akun pemilik token, semua sesi di semua HP, pengeluaran dan budget sekaligus untuk selamanya. Masukan tetap ada karena tidak terhubung ke akun. Jika pengguna login lagi dengan akun Google yang sama, ia mendapat akun Strugo baru yang kosong.

- Balasan 204 tanpa isi berarti akun baru saja dihapus. App menghapus token dari HP.
- Balasan 401 `invalid_session` pada percobaan pertama hanya berarti sesi sudah tidak valid. App tidak bisa menyimpulkan bahwa akun sudah dihapus.
- Jika app tidak menerima balasan 204 atau 401, hasilnya belum pasti. Ini termasuk saat koneksi putus atau app menerima balasan 500, 502 atau 504. Kirim ulang `DELETE /v1/account` dengan token yang sama. Jangan periksa dengan `GET` karena permintaan pertama mungkin masih berjalan.
- Selama belum ada balasan 204 atau 401, simpan token dan jangan logout dengan token itu. Simpan juga status “Penghapusan akun belum bisa dipastikan” dan tampilkan lagi saat app dibuka kembali. Jangan tampilkan “belum dihapus”.
- Jika percobaan ulang dibalas 401 `invalid_session`, periksa apakah app belum pernah logout dengan token itu dan apakah `expires_at` yang disimpan app masih minimal 1 hari lagi. Batas 1 hari ini untuk berjaga-jaga jika jam HP keliru. Jika kedua syarat terpenuhi, anggap akun sudah dihapus dan hapus token. Jika salah satu syarat tidak terpenuhi, hapus token, beri tahu bahwa hasilnya belum pasti, lalu minta pengguna login lagi. Jika datanya masih ada, akun belum dihapus dan bisa dihapus lagi.

## Kirim masukan

### `POST /v1/feedback`

Tidak perlu login. Server mengabaikan `Authorization` dan tidak mengaitkan masukan dengan akun.

```json
{
  "request_id": "79b58582-84d7-44d4-8ff2-165c450e05fe",
  "rating": 5,
  "text": "Tolong tambahkan pilihan bulan."
}
```

- App membuat satu UUID baru untuk setiap masukan. Saat mencoba lagi, pakai UUID yang sama.
- `rating` wajib berupa angka bulat 1 sampai 5. Nilai seperti `"5"`, `5.0` dan `true` ditolak.
- `text` boleh tidak dikirim. Jika tidak ada, `null`, kosong atau hanya spasi, server menyimpan `null`. Maksimal 500 karakter, termasuk spasi. Emoji dan baris baru boleh, karakter NUL dan Unicode yang rusak ditolak.

Balasan 201 untuk kiriman pertama dan setiap kiriman ulang yang valid:

```json
{"request_id": "79b58582-84d7-44d4-8ff2-165c450e05fe"}
```

Server hanya menyimpan `request_id`, `rating`, `text` dan waktu penerimaan pertama dalam UTC. Jika UUID sama, isi pertama tetap tersimpan meski kiriman berikutnya berbeda atau datang bersamaan.

Batasnya 10 permintaan per 60 detik per alamat IP (per jaringan `/64` untuk IPv6), termasuk kiriman ulang. Batas ini terpisah dari baca struk. Jika mendapat 429, tunggu sesuai jumlah detik di header `Retry-After`.

## Kirim teks struk

### `POST /v1/receipts/read`

Untuk membaca struk tanpa login. Server mengabaikan header `Authorization` jika dikirim, jadi sesi yang kedaluwarsa tidak menghalangi pembacaan. Server tidak menyimpan apa pun dan tidak mencatat teks struk di log.

Kirim hanya `text` dan `today`, tanpa `request_id`. Aturannya sama dengan `POST /v1/receipts`. Panjang `text` 1 sampai 10000 karakter dan tidak boleh hanya berisi spasi. Format `today` adalah `YYYY-MM-DD`.

Contoh struk yang jelas:

```json
{"text": "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000", "today": "2026-12-28"}
```

Balasan 200:

```json
{"is_clear": true, "amount": 25000, "merchant": "WARUNG BU SARI", "spent_on": "2026-12-28"}
```

`is_clear` bernilai `true` jika dan hanya jika `POST /v1/receipts` akan menerima struk baru itu (201) saat pemeriksaan dobel dilewati. Nominal selalu terisi. Jika nama toko tidak terbaca, `merchant` bernilai `null`. Jika tanggal tidak terbaca, `spent_on` memakai `today`.

Server belum menyimpan apa pun. Tanpa login, jika `is_clear` bernilai `true`, app langsung menyimpan catatan di HP.

Setelah login, app tetap menyimpan pengeluaran dari struk lewat `POST /v1/receipts`. Jika struk tidak jelas, app boleh memakai `POST /v1/receipts/read` untuk mengisi form.

Contoh struk dengan dua nominal berbeda:

```json
{"text": "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000\nTotal Rp30.000", "today": "2026-12-28"}
```

Balasan tetap 200:

```json
{"is_clear": false, "amount": null, "merchant": "WARUNG BU SARI", "spent_on": "2026-12-28"}
```

Jika `is_clear` bernilai `false`, app membuka form dan mengisi bagian yang terbaca. Bagian yang tidak terbaca atau diragukan bernilai `null`.

- Server tidak pernah menebak nominal. Jika nominal di luar rentang 1 sampai 1000000000, `amount` bernilai `null`.
- Jika tanggal diragukan, tidak terbaca, atau dua hari atau lebih setelah `today`, `spent_on` bernilai `null`.

Alamat ini tidak mengembalikan 422 `amount_not_found`. Jika isi kiriman salah, balasannya 422 `validation_error`.

Batasnya 60 permintaan per menit per alamat IP. Untuk IPv6, alamat dalam satu jaringan `/64` dihitung bersama. Angka ini bisa berubah. Beberapa HP di satu jaringan Wi-Fi bisa memakai alamat IP yang sama.

Jika melewati batas, balasannya 429. Header `Retry-After` berisi waktu tunggu dalam detik.

```json
{"error": {"code": "too_many_requests", "message": "Terlalu banyak permintaan. Coba lagi sebentar lagi, ya."}}
```

App menampilkan pesan dan tidak membuang struk. Pengguna bisa mencoba lagi atau mengisi form sendiri.

### `POST /v1/receipts`

```json
{
  "request_id": "7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10",
  "text": "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\nTotal Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456",
  "today": "2026-12-28",
  "allow_duplicate": false
}
```

- `text`: 1 sampai 10000 karakter. Teks yang hanya berisi spasi dianggap kosong.
- `allow_duplicate`: boleh tidak dikirim. Nilai awalnya `false`.

Balasan 201, pengeluaran sudah tersimpan:

```json
{"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "amount": 25000, "merchant": "WARUNG BU SARI",
 "spent_on": "2026-12-28", "source": "receipt", "created_at": "2026-12-28T05:15:30Z"}
```

Urutan kerja server setelah login dan isian diperiksa:

1. Jika `request_id` sudah pernah berhasil, balas dengan data pengeluaran yang tersimpan saat ini.
2. Ambil nominal, merchant, dan tanggal, lalu buang teksnya. Biaya admin dan nomor referensi bukan nominal.
3. Jika struk tidak jelas atau tanggalnya dua hari atau lebih setelah `today`, server membalas 422 `amount_not_found` tanpa menyimpan apa pun. Hal yang sama berlaku jika nominal tidak terbaca atau di luar rentang 1 sampai 1000000000.
4. Jika merchant tidak terbaca, isi `null`. Jika lebih dari 100 karakter, potong. Jika tanggal tidak terbaca, pakai `today`.
5. Periksa kemungkinan dobel, lalu simpan. Jika `allow_duplicate` bernilai `true`, lewati pemeriksaan dobel dan langsung simpan.

Balasan 422 saat nominal tidak terbaca. App membuka form isian, lalu menyimpannya lewat `POST /v1/expenses` dengan `request_id` baru:

```json
{"error": {"code": "amount_not_found", "message": "Nominal tidak terbaca. Isi sendiri, ya."}}
```

### Struk yang sama dikirim dua kali

Server mencari pengeluaran milik pengguna yang `amount`, `merchant`, dan `spent_on`-nya sama persis, termasuk yang diisi manual. `null` dianggap sama dengan `null`. Jika ada, tidak ada yang disimpan dan balasannya 409. Kolom `expense` berisi data yang sudah ada. Jika ada beberapa, pilih yang terakhir dibuat.

```json
{
  "error": {"code": "possible_duplicate", "message": "Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?"},
  "expense": {"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "amount": 25000, "merchant": "WARUNG BU SARI",
 "spent_on": "2026-12-28", "source": "receipt", "created_at": "2026-12-28T05:15:30Z"}
}
```

App bertanya ke pengguna, karena dua pembelian yang sama dalam sehari bisa saja benar.

- Pengguna memilih tidak: selesai, tidak perlu mengirim apa pun.
- Pengguna memilih simpan: kirim ulang isi yang sama dengan `allow_duplicate` bernilai `true`. Balasannya 201.

Tambah manual dan edit tidak memakai pemeriksaan ini.

## Pengeluaran

### `GET /v1/expenses?month=2026-12`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. `month` wajib. Urutannya dari `spent_on` terbaru. Jika tanggalnya sama, yang terakhir dibuat ada di atas. Semua data bulan itu dikirim sekaligus.

Balasan 200, setelah contoh tambah dan edit di bawah:

```json
{
  "expenses": [
    {"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "amount": 18000, "merchant": "Fotokopi Kampus", "spent_on": "2026-12-28", "source": "manual", "created_at": "2026-12-28T06:02:10Z"},
    {"id": "3f8a1b6e-5c27-4d93-a1f4-6e0b9c2d7a51", "amount": 25000, "merchant": "WARUNG BU SARI", "spent_on": "2026-12-28", "source": "receipt", "created_at": "2026-12-28T05:15:30Z"},
    {"id": "e61d7f30-84b2-4c1e-b7a9-05f3d2c8961b", "amount": 325000, "merchant": "TOKO BUKU CONTOH", "spent_on": "2026-12-05", "source": "receipt", "created_at": "2026-12-05T09:40:00Z"},
    {"id": "9a05c8d4-6f1b-4a72-8d5e-c3b7e2f0146a", "amount": 32000, "merchant": null, "spent_on": "2026-12-03", "source": "receipt", "created_at": "2026-12-03T11:20:45Z"}
  ]
}
```

Jika belum ada data, balasannya tetap 200 dengan `{"expenses": []}`.

### `POST /v1/expenses`

Untuk bayar tunai, struk yang tidak terbaca, atau memindahkan catatan dari HP. Kolom `merchant` wajib dikirim. Nilainya boleh `null` saat memindahkan catatan dari HP jika nama toko tidak terbaca. Jika kolomnya tidak dikirim atau isinya teks kosong setelah spasi dibuang, balasannya 422 `validation_error`. Di form manual, app tetap mewajibkan nama toko.

```json
{"request_id": "c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72",
 "amount": 15000, "merchant": "Fotokopi Kampus", "spent_on": "2026-12-28"}
```

Balasan 201:

```json
{"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "amount": 15000, "merchant": "Fotokopi Kampus",
 "spent_on": "2026-12-28", "source": "manual", "created_at": "2026-12-28T06:02:10Z"}
```

### `PATCH /v1/expenses/{id}`

Contoh: `PATCH /v1/expenses/b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24`. Kirim hanya kolom yang berubah: `amount`, `merchant`, atau `spent_on`. Nilai `null` ditolak. Kolom yang tidak dikirim tetap seperti semula.

- Minimal satu dari tiga kolom itu wajib dikirim. Jika tidak ada, balasannya 422 `validation_error`.
- Jika `id` di alamat bukan UUID yang benar, balasannya 404 `not_found`.

```json
{"amount": 18000}
```

Balasan 200, pengeluaran lengkap setelah diedit:

```json
{"id": "b2c94e07-1d5a-4f68-9e3b-8a7d0c6f1e24", "amount": 18000, "merchant": "Fotokopi Kampus",
 "spent_on": "2026-12-28", "source": "manual", "created_at": "2026-12-28T06:02:10Z"}
```

### `DELETE /v1/expenses/{id}`

Contoh: `DELETE /v1/expenses/5e7c1d92-0b3f-4a68-8f21-d4a90b6c3e17`. Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. Balasan 204, tanpa isi.

- App bertanya dulu ke pengguna sebelum mengirim permintaan ini.
- Server hanya menghapus pengeluaran milik pengguna itu. Data terhapus permanen dan tidak bisa dikembalikan.
- Jika `id` tidak ditemukan, milik orang lain, atau bukan UUID yang benar, balasannya 404 `not_found`. Tidak ada yang terhapus.
- Jika koneksi putus, app boleh mengirim ulang. Jika balasan kiriman ulang itu 404, app menganggap datanya sudah terhapus.
- `total` dan `remaining` tidak lagi menghitung pengeluaran yang dihapus. App memuat ulang daftar dan ringkasan.
- `request_id` milik pengeluaran itu ikut terhapus, jadi app tidak boleh mengirim ulang permintaan simpan yang lama.

## Budget, total, dan sisa

### `PUT /v1/budgets/{month}`

Contoh: `PUT /v1/budgets/2026-12`. Aturan `amount` sama seperti di atas.

```json
{"amount": 1500000}
```

Balasan 200, baik untuk budget baru maupun yang diubah:

```json
{"month": "2026-12", "amount": 1500000}
```

### `GET /v1/summary?month=2026-12`

Kiriman tanpa isi, hanya alamat di atas dan header `Authorization`. `month` wajib. App mengirim bulan menurut tanggal di HP, jadi hitungan mulai lagi tanggal 1 waktu setempat.

Balasan 200:

```json
{"month": "2026-12", "budget": 1500000, "total": 400000, "remaining": 1100000}
```

- `total` adalah jumlah semua pengeluaran bulan itu, atau 0 jika belum ada. `total` boleh lebih dari 1000000000.
- `remaining` adalah `budget` dikurangi `total`. Nilainya boleh minus.
- Jika bulan itu tidak punya budget sendiri, pakai budget dari bulan terdekat sebelumnya.
- Jika bulan itu dan semua bulan sebelumnya tidak punya budget, `budget` dan `remaining` bernilai `null`:

```json
{"month": "2026-11", "budget": null, "total": 75000, "remaining": null}
```

## Memindahkan catatan dari HP ke akun

App membuat `request_id` saat membuat setiap catatan di HP. Catatan yang belum pernah dikirim masih bisa diedit atau dihapus dan boleh dipindahkan ke akun yang sedang login.

Setelah login berhasil, app mengenali akun dari `sub` di token ID Google yang dipakai saat login itu. App menyimpan `sub` hanya di HP. Sebelum mengirim, app mencatat akun tujuan di HP untuk tiap catatan. App mengirim catatan lewat `POST /v1/expenses` dengan `request_id` semula. Di akun, `source` menjadi `"manual"`.

Saat mengirim, app mengunci catatan di HP agar tidak bisa diedit atau dihapus. Jika catatan sudah tersimpan, server membalas kiriman ulang dengan data yang tersimpan saat ini, termasuk perubahan lewat `PATCH`. Jadi, perubahan di HP bisa hilang.

- Setelah menerima 201, app menghapus catatan dari HP. Pengguna lalu bisa mengedit atau menghapusnya lewat akun.
- Jika balasannya 422, server tidak menyimpan apa pun dari kiriman itu. App membuka kunci catatan dan tetap menyimpannya di HP. Pengguna bisa memperbaikinya sebelum app mengirim ulang dengan `request_id` yang sama.
- Jika tidak ada balasan atau balasannya 401, 429, atau 500, catatan tetap terkunci di HP. App mencoba lagi hanya untuk akun tujuan dengan `request_id` yang sama.

Jika akun lain login, catatan yang menunggu pengiriman ulang tetap di HP. Keluar dari akun tidak menghapus catatan yang hanya ada di HP.

App memindahkan budget HP satu bulan demi satu bulan, dari yang terbaru ke yang terlama. Dengan begitu, budget bulan lama tidak terbawa ke bulan baru yang belum diperiksa.

Untuk tiap bulan, app memeriksa `GET /v1/summary?month=YYYY-MM` (200). Jika `budget` sudah terisi, app memakai budget akun tanpa menimpanya, termasuk yang terbawa dari bulan sebelumnya. Jika `budget` bernilai `null`, app mengirim budget HP lewat `PUT /v1/budgets/{month}` dan menunggu balasan 200 sebelum lanjut ke bulan berikutnya.

## Error

Bentuk `error` selalu sama. `message` boleh langsung ditampilkan app. `fields` hanya ada jika kesalahannya pada kolom tertentu.

```json
{
  "error": {"code": "validation_error", "message": "Ada isian yang perlu diperbaiki.",
    "fields": {"amount": "Nominal harus lebih dari 0."}}
}
```

| HTTP | `code` | Kapan | Yang dilakukan app |
|---|---|---|---|
| 401 | `google_login_failed` | Token Google palsu atau kedaluwarsa | Tetap di layar login, tampilkan `message` |
| 401 | `invalid_session` | Token sesi tidak ada, salah, atau kedaluwarsa di alamat yang butuh login | Hapus token, buka layar login |
| 404 | `not_found` | Data atau alamat tidak ada, data milik orang lain, atau `id` bukan UUID yang benar | Tampilkan `message`, muat ulang daftar. Khusus kirim ulang hapus, anggap sudah terhapus |
| 405 | `method_not_allowed` | Metode HTTP salah | Tampilkan `message`, perbaiki kode app |
| 409 | `possible_duplicate` | Struk mirip data yang sudah ada | Tanya pengguna |
| 422 | `amount_not_found` | Khusus `POST /v1/receipts`, struk tidak jelas, tanggalnya dua hari atau lebih setelah `today`, atau nominal tidak terbaca atau di luar rentang 1 sampai 1000000000 | Buka form isian |
| 422 | `validation_error` | Isian salah atau JSON rusak | Tampilkan pesan di kolomnya. Jika `text` yang salah, buka form isian |
| 429 | `too_many_requests` | Batas baca struk atau kirim masukan terlewati | Tampilkan pesan, pertahankan isi dan beri pilihan coba lagi. Untuk struk, tawarkan juga isi form |
| 500 | `server_error` | Server bermasalah, termasuk saat Google tidak bisa dihubungi | Tampilkan `message` dan tombol coba lagi |

- Khusus `possible_duplicate`, ada kolom tambahan `expense` di luar `error`. Contohnya ada di bagian struk yang sama.
- Bentuk error bawaan FastAPI berbeda, jadi server wajib mengubahnya ke bentuk ini. Ini berlaku untuk 422, 404, 405, dan 500.
- Error 422 bawaan FastAPI juga bisa memuat isi kiriman. Jangan pernah mengembalikan atau mencatat teks struk di error.
- Tidak ada internet bukan error dari server. App membuat pesannya sendiri. Saat mencoba menyimpan lagi, pakai `request_id` yang sama.
- Jika balasan error bukan JSON atau `code`-nya tidak dikenal, app menampilkan pesan umum.

## Keputusan

Disepakati berdua pada 28 Desember 2026:

- Hapus pengeluaran masuk versi 1 ([issue #15](https://github.com/dhikrtika/strugo/issues/15) dan [issue #16](https://github.com/dhikrtika/strugo/issues/16)).
- Budget terbawa ke bulan berikutnya sampai diubah.
- Login berlaku 30 hari.

## Mengubah dokumen ini

Kabari teman satu tim dulu, lalu buka PR. Ubah kode setelah PR disetujui.
