# Aplikasi Strugo

Aplikasi React Native dan Expo untuk mencatat pengeluaran QRIS dan melihat sisa anggaran bulan ini. Pengembangan dimulai dari Android, lalu iPhone.

## Prasyarat

- Node.js 22 LTS dan npm
- Untuk fitur **menu Share Android** dan **pembacaan teks struk di HP (OCR)**:
  - Wajib memakai **Android Development Build** (bukan **Expo Go**), karena `expo-share-intent` (intent filter `image/*` di `AndroidManifest.xml`) dan `expo-text-extractor` (Google ML Kit Text Recognition di perangkat) membutuhkan modul native.
  - Android Studio (Android SDK + Android Emulator atau HP Android fisik dengan USB debugging aktif) dan JDK 17.
- **Expo Go** hanya cocok untuk melihat tampilan dasar tanpa fitur Share Intent dan OCR di HP.

## Menjalankan aplikasi di Android (Development Build)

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

4. Bangun dan jalankan **Android Development Build** (otomatis menjalankan Expo prebuild untuk `androidIntentFilters: ["image/*"]` dan menghubungkan modul ML Kit OCR):

   ```sh
   npx expo prebuild --platform android --clean
   npx expo run:android
   ```

   Folder `app/android/` (dan `app/ios/` bila dibangun di macOS) adalah hasil generate lokal dan sudah diabaikan oleh `.gitignore`. Jangan masukkan folder hasil prebuild ke Git.

5. Menguji alur **Bagikan struk** di Android:

   - Buka gambar struk (contoh fiktif) di Galeri / Google Photos atau aplikasi pembayaran di Android Emulator / HP.
   - Ketuk **Bagikan (Share)** lalu pilih **Strugo**.
   - Strugo akan membaca teks struk langsung di HP (gambar tidak pernah dikirim ke server) dan mengirim hanya teksnya ke `POST /v1/receipts` (setelah login Google tersedia).

## Catatan dukungan iOS (tindak lanjut)

Konfigurasi plugin `expo-share-intent` di `app/app.json` sudah menyiapkan `scheme: "strugo"`, `ios.bundleIdentifier`, dan `iosActivationRules` (`NSExtensionActivationSupportsImageWithMaxCount: 1`), serta `expo-text-extractor` mendukung Apple Vision OCR di iOS. Build dan verifikasi Share Extension iOS (`npx expo prebuild --platform ios` + `npx expo run:ios` di macOS atau EAS Build) akan diselesaikan pada tahap iPhone setelah alur Android selesai.

## Pengujian dan pemeriksaan kode

Jalankan dari dalam folder `app/`:

```sh
npx expo-doctor   # periksa kompatibilitas dependensi & konfigurasi Expo
npm run lint      # periksa aturan ESLint
npm run typecheck # periksa tipe TypeScript
npm test          # jalankan semua tes (sekali jalan, tanpa watch)
```

Pemeriksaan lint, typecheck, dan test juga dijalankan otomatis oleh GitHub Actions (`.github/workflows/app-ci.yml`) di setiap pull request.

## Struktur folder

```text
app/
├── App.tsx                         # Titik masuk utama aplikasi & listener Share Intent
├── index.ts                        # Registrasi root component Expo
├── app.json                        # Konfigurasi Expo, Android intent filter image/*, & iOS
├── .env.example                    # Contoh variabel environment (aman masuk Git)
├── assets/                         # Ikon dan splash screen aplikasi
└── src/
    ├── config/                     # Pembacaan dan validasi variabel environment
    ├── hooks/                      # State machine alur terima struk -> OCR -> kirim
    ├── screens/                    # Layar awal & tampilan status pemrosesan struk
    ├── services/                   # OCR di HP, ekstraktor Share Intent, & klien POST /v1/receipts
    ├── theme/                      # Token warna, tipografi, spasi, radius, & gerak
    └── utils/                      # Format tanggal lokal, rupiah, & generator UUID v4
```
