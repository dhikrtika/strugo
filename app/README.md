# Aplikasi Strugo

Aplikasi React Native dan Expo untuk mencatat pengeluaran QRIS dan melihat sisa anggaran bulan ini. Pengembangan dimulai dari Android, lalu iPhone.

## Prasyarat

- Node.js 22 LTS dan npm
- Salah satu perangkat Android untuk menjalankan aplikasi:
  - **HP Android fisik** dengan aplikasi **Expo Go** (dari Google Play Store) di jaringan Wi-Fi yang sama dengan komputer, atau
  - **Android Emulator** lewat Android Studio (SDK + AVD sudah terpasang)

## Menjalankan aplikasi di Android

1. Masuk ke folder `app/` dan pasang dependensi:

   ```sh
   cd app
   npm install
   ```

2. Buat berkas `.env` dari contoh:

   ```sh
   cp .env.example .env
   ```

   Di Windows PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Atur `EXPO_PUBLIC_API_URL` di `app/.env` sesuai cara menjalankan aplikasi:

   - **Android Emulator** (nilai bawaan di `.env.example`, mengarah ke server di komputer yang sama):

     ```env
     EXPO_PUBLIC_API_URL=http://10.0.2.2:8000
     ```

   - **HP Android fisik** (komputer dan HP di Wi-Fi yang sama):

     ```env
     EXPO_PUBLIC_API_URL=http://<IP-LOKAL-KOMPUTER>:8000
     ```

   - **Server online**: gunakan alamat `https://...` sesuai `docs/api.md`.

   Jangan pernah memasukkan berkas `.env` ke Git.

4. Jalankan Expo:

   - Untuk **HP Android fisik (Expo Go)**:

     ```sh
     npm start
     ```

     Pindai kode QR yang muncul di terminal menggunakan aplikasi **Expo Go** di HP Android.

   - Untuk **Android Emulator**:

     ```sh
     npm run android
     ```

   Jika halaman awal **Strugo** tampil dan menampilkan alamat server sesuai `.env`, kerangka aplikasi sudah berjalan dengan benar.

## Pengujian dan pemeriksaan kode

Jalankan dari dalam folder `app/`:

```sh
npm test        # jalankan semua tes (sekali jalan, tanpa watch)
npm run lint    # periksa aturan ESLint
npm run typecheck # periksa tipe TypeScript
```

Pemeriksaan ini juga dijalankan otomatis oleh GitHub Actions (`.github/workflows/app-ci.yml`) di setiap pull request.

## Struktur folder

```text
app/
├── App.tsx                 # Titik masuk utama aplikasi
├── index.ts                # Registrasi root component Expo
├── app.json                # Konfigurasi Expo & Android
├── .env.example            # Contoh variabel environment (aman masuk Git)
├── assets/                 # Ikon dan splash screen aplikasi
└── src/
    ├── config/             # Pembacaan dan validasi variabel environment
    └── screens/            # Layar aplikasi
```
