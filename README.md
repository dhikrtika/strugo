<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/strugo-logo-dark.svg">
    <img src="docs/images/strugo-logo-light.svg" width="320" alt="Logo Strugo: struk hijau yang tersenyum sambil berkedip, di sebelah tulisan Strugo">
  </picture>
</p>

<p align="center">
  Habis bayar pakai QRIS, bagikan struknya ke Strugo.<br>
  Tujuannya: pengeluaranmu tercatat dan sisa budget bulan ini kelihatan.
</p>

<p align="center">
  <a href="#cara-kerja">Cara kerja</a> ·
  <a href="#jalankan-sendiri">Jalankan sendiri</a> ·
  <a href="#status-dan-rencana">Status</a> ·
  <a href="docs/api.md">Format API</a>
</p>

<p align="center">
  <a href="https://github.com/dhikrtika/strugo/actions/workflows/app-ci.yml"><img src="https://github.com/dhikrtika/strugo/actions/workflows/app-ci.yml/badge.svg?branch=main" alt="Hasil pemeriksaan otomatis aplikasi di main"></a>
  <a href="https://github.com/dhikrtika/strugo/actions/workflows/server.yml"><img src="https://github.com/dhikrtika/strugo/actions/workflows/server.yml/badge.svg?branch=main" alt="Hasil pemeriksaan otomatis server di main"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-beranda-dark.png">
    <img src="docs/images/layar-beranda-light.png" width="31%" alt="Rancangan layar Beranda: tumpukan kartu Oktober, November, dan Desember, dengan pengeluaran bulan ini Rp1.285.000 dan sisa Rp715.000">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-budget-dark.png">
    <img src="docs/images/layar-budget-light.png" width="31%" alt="Rancangan layar Budget: sisa Rp715.000 dari budget Rp2.000.000 dan tombol Ubah budget">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-struk-dark.png">
    <img src="docs/images/layar-struk-light.png" width="31%" alt="Rancangan layar struk tersimpan: Rp24.000 sudah tercatat, lengkap dengan total bulan ini dan sisa budget">
  </picture>
</p>

<p align="center"><sub>Ini rancangan tampilan baru dengan data contoh. Layarnya belum dibuat di aplikasi.</sub></p>

Strugo adalah aplikasi open source untuk mahasiswa di Indonesia yang sering bayar pakai QRIS dan ingin tahu uangnya masih cukup sampai akhir bulan. Proyek ini masih dikembangkan dan belum dirilis.

## Yang sudah bisa

Di aplikasi Android:

- **Masuk dengan Google.** Kamu tetap masuk setelah aplikasi ditutup.
- **Bagikan struk.** Pilih Strugo dari menu Bagikan. Teks di gambarnya dibaca di HP.
- **Catat sendiri.** Isi form untuk bayar tunai atau struk yang tidak terbaca.
- **Cegah catatan dobel.** Kalau struk yang sama sepertinya sudah tercatat, Strugo bertanya dulu.

Server juga sudah bisa menampilkan daftar, mengubah, dan menghapus pengeluaran, serta menghitung budget dan sisanya. Layar untuk semua itu belum ada di aplikasi.

## Cara kerja

1. Setelah bayar, tekan **Bagikan** pada gambar struk, lalu pilih **Strugo**.
2. HP membaca teks di gambar dan hanya mengirim teksnya ke server.
3. Server mengambil nominal, nama toko, dan tanggal, menyimpan ketiganya, lalu membuang teks struk.
4. Server menghitung sisa budget bulan ini. Layar untuk melihatnya masih direncanakan di [#13](https://github.com/dhikrtika/strugo/issues/13).

Strugo tidak menebak nominal. Kalau struknya kurang jelas, tidak ada yang disimpan dan kamu diminta mengisi form sendiri. Saat ini hal itu masih sering terjadi.

## Privasi

- Gambar struk tetap di HP dan tidak pernah dikirim ke server.
- Teks struk dibuang segera setelah data transaksi diambil, dan tidak pernah dicatat di log.
- Struk asli dan berkas `.env` tidak boleh masuk ke Git.
- Contoh struk dan pengujian hanya memakai data fiktif.

## Jalankan sendiri

Belum ada aplikasi yang bisa diunduh, jadi kamu perlu menjalankannya dari kode.

**Server** butuh [uv](https://docs.astral.sh/uv/getting-started/installation/):

```sh
git clone https://github.com/dhikrtika/strugo.git
cd strugo/server
uv sync
cp .env.example .env
uv run alembic upgrade head
uv run fastapi dev main.py
```

Buka http://127.0.0.1:8000/health. Kalau muncul `{"status":"ok"}`, server sudah jalan.

**Aplikasi** butuh Node.js 22, JDK 17, dan Android Studio dengan emulator. Buka terminal baru di folder `strugo`:

```sh
cd app
npm install
cp .env.example .env
npx expo prebuild --platform android --clean
npx expo run:android
```

Untuk masuk dengan Google, isi Client ID di kedua berkas `.env` dulu. Expo Go tidak cukup, karena login, menu Bagikan, dan pembaca teks butuh build Android sendiri.

Panduan lengkap, termasuk pengaturan Google dan perintah tes: [server/README.md](server/README.md) dan [app/README.md](app/README.md).

## Teknologi

| Bagian | Dibuat dengan |
|---|---|
| [Aplikasi](app/) | React Native, Expo, TypeScript, dan ML Kit untuk membaca teks di HP |
| [Server](server/) | Python, FastAPI, SQLAlchemy, dan SQLite. Pindah ke PostgreSQL saat sudah online |

Format data antara aplikasi dan server ada di [docs/api.md](docs/api.md).

## Status dan rencana

Strugo belum pernah dicoba di HP Android asli, dan belum ada build iPhone. Android dikerjakan dulu, lalu iPhone.

Berikutnya:

- [Perbaikan sebelum layar baru dan tes di HP asli](https://github.com/dhikrtika/strugo/issues/33)
- [Daftar dan edit pengeluaran](https://github.com/dhikrtika/strugo/issues/11), lalu [hapus pengeluaran](https://github.com/dhikrtika/strugo/issues/16)
- [Total dan sisa budget](https://github.com/dhikrtika/strugo/issues/13)
- [Pakai Strugo tanpa login](https://github.com/dhikrtika/strugo/issues/32), dengan catatan yang disimpan di HP
- Mencatat dari notifikasi pembayaran, masih berupa rencana

## Tim dan cara kerja

Strugo adalah proyek portofolio kuliah yang dikerjakan berdua:

- [@dhikrtika](https://github.com/dhikrtika) mengurus [server](server/).
- [@Niel-1](https://github.com/Niel-1) mengembangkan [aplikasi](app/).

Setiap perubahan lewat lima langkah:

1. Pilih satu issue.
2. Buat branch dari `main`, misalnya `feat/baca-struk` atau `fix/tanggal-struk`.
3. Buka pull request (PR) ke `main` dan tautkan issue.
4. Minta satu review dari rekan tim dan tunggu persetujuannya.
5. Gabungkan PR dengan **Squash and merge**.

## Lisensi

Strugo memakai [lisensi MIT](LICENSE).
