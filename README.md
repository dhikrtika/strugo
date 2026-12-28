# Strugo

Strugo membantu mahasiswa di Indonesia mencatat pengeluaran setelah membayar lewat QRIS dan melihat sisa anggaran bulan ini.

**Status awal** — Belum ada aplikasi atau server yang bisa dijalankan. Pengerjaan dimulai di [issue #2](https://github.com/dhikrtika/strugo/issues/2) dan [issue #8](https://github.com/dhikrtika/strugo/issues/8).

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
