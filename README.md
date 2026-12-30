# Strugo

Strugo membantu mahasiswa di Indonesia mencatat pengeluaran setelah membayar lewat QRIS dan melihat sisa anggaran bulan ini.

**Status** — [Server](server/README.md) mendukung login Google, membaca teks struk, menyimpan, mengubah, dan menghapus catatan pengeluaran, serta mengelola anggaran bulanan dan menampilkan ringkasan. [Aplikasi React Native dan Expo](app/README.md) bisa membaca teks struk di HP Android.

## Menjalankan aplikasi

Lihat panduan lengkap instalasi, pengaturan `.env`, cara membuka di Android, dan perintah pengujian di [app/README.md](app/README.md).

## Cara kerja

1. Setelah membayar lewat QRIS, pengguna memilih **Bagikan** pada gambar struk lalu memilih Strugo.
2. Ponsel membaca teks pada gambar dan hanya mengirim teksnya ke server.
3. Server mengambil nominal, nama toko, dan tanggal transaksi, lalu menyimpan ketiga data itu dan membuang teks struk.
4. Aplikasi menampilkan sisa anggaran bulan ini.

Pembayaran tunai nantinya bisa dicatat secara manual (direncanakan di [issue #12](https://github.com/dhikrtika/strugo/issues/12)).

## Folder dan tim

- [server/](server/) — @dhikrtika mengurus server dengan Python dan FastAPI serta basis data SQLite. Saat layanan sudah online, tim akan beralih ke PostgreSQL.
- [app/](app/) — @Niel-1 mengembangkan aplikasi dengan React Native dan Expo untuk Android dulu, lalu iPhone.

Pengguna masuk dengan akun Google.

## Cara kerja tim

1. Pilih satu issue.
2. Buat branch dari `main`, misalnya `feat/baca-struk` atau `fix/tanggal-struk`.
3. Buka pull request (PR) ke `main` dan tautkan issue.
4. Minta satu review dari rekan tim dan tunggu persetujuannya.
5. Gabungkan PR dengan **Squash and merge**.

## Privasi

- Gambar struk tetap di ponsel dan tidak pernah dikirim ke server.
- Buang teks struk segera setelah data transaksi diambil. Jangan pernah mencatat teks struk di log.
- Jangan masukkan struk asli atau berkas `.env` ke Git.
- Gunakan hanya data fiktif untuk contoh struk dan pengujian.
