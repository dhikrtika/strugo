# Aplikasi Strugo

Aplikasi React Native dan Expo untuk mencatat pengeluaran QRIS dan melihat sisa anggaran bulan ini. Pengembangan dimulai dari Android, lalu iPhone.

## Prasyarat

- Node.js 22 LTS dan npm
- Untuk fitur **Login Google**, **menu Share Android**, dan **pembacaan teks struk di HP (OCR)**:
  - Wajib memakai **Android Development Build** (bukan **Expo Go**), karena `@react-native-google-signin/google-signin`, `expo-share-intent` (intent filter `image/*` di `AndroidManifest.xml`), dan `expo-text-extractor` (Google ML Kit Text Recognition di perangkat) membutuhkan modul native.
  - Android Studio (Android SDK + Android Emulator atau HP Android fisik dengan USB debugging aktif) dan JDK 17.
- **Expo Go** hanya cocok untuk melihat tampilan dasar tanpa Login Google native, Share Intent, dan OCR di HP.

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

3. Atur `EXPO_PUBLIC_API_URL` dan `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` di `app/.env` sesuai cara menjalankan aplikasi:

   - **Android Emulator** (nilai bawaan di `.env.example`, mengarah ke server di komputer yang sama):

     ```env
     EXPO_PUBLIC_API_URL=http://10.0.2.2:8000
     EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<WEB_CLIENT_ID>.apps.googleusercontent.com
     ```

   - **HP Android fisik melalui USB**: aktifkan USB debugging, sambungkan HP ke komputer, lalu jalankan `adb reverse tcp:8000 tcp:8000`. Atur alamat server ke loopback komputer melalui koneksi USB:

     ```env
     EXPO_PUBLIC_API_URL=http://127.0.0.1:8000
     EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<WEB_CLIENT_ID>.apps.googleusercontent.com
     ```

     `http://10.0.2.2:8000` hanya alamat khusus Android Emulator untuk mengakses komputer host. HP fisik tidak memakai jaringan emulator itu. `adb reverse` meneruskan port 8000 dari HP ke komputer melalui USB, jadi tidak perlu Wi-Fi atau membuka port firewall.

   - **HP Android fisik melalui Wi-Fi/LAN**: sambungkan komputer dan HP ke jaringan yang sama. Jalankan server agar menerima koneksi dari jaringan lokal, dari folder `server/`:

     ```sh
     uv run fastapi dev main.py --host 0.0.0.0 --port 8000 --no-proxy-headers
     ```

     Atur alamat server ke alamat IPv4 lokal komputer, bukan `127.0.0.1`:

     ```env
     EXPO_PUBLIC_API_URL=http://<IP-LAN-KOMPUTER>:8000
     EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<WEB_CLIENT_ID>.apps.googleusercontent.com
     ```

     Jika HP tidak dapat terhubung, izinkan koneksi masuk pada port 8000 di firewall komputer.

   - **Server online**: gunakan alamat `https://...` sesuai `docs/api.md`.

   Setelah mengubah variabel `EXPO_PUBLIC_*`, hentikan dan mulai ulang Metro, lalu muat ulang aplikasi. Untuk build yang menyertakan bundle sendiri, buat build baru. Jangan pernah memasukkan berkas `.env` atau Client ID asli ke Git.

### Pengaturan Google Cloud OAuth untuk Android Development Build

1. Buka **Google Cloud Console** -> **APIs & Services** -> **OAuth consent screen**, lalu siapkan layar persetujuan (External, mode Testing dengan email penguji).
2. Buat kredensial **Android** dan **Web application** di **Credentials** -> **Create Credentials** -> **OAuth client ID**:
   - **Android**: isi package name `com.strugo.app` (sesuai `expo.android.package` di `app/app.json`) dan SHA-1 sertifikat yang menandatangani APK. Login native dengan `@react-native-google-signin/google-signin` memerlukan kecocokan package dan SHA-1 ini. Jika tidak cocok atau kredensial Android belum dibuat, Google Sign-In dapat gagal dengan `DEVELOPER_ERROR` (kode error `10`).
   - **Web application**: salin Client ID ke `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` di `app/.env` dan ke `GOOGLE_CLIENT_ID` di `server/.env`. Keduanya harus memakai Web Client ID yang sama agar Google memberikan `idToken` yang dapat diterima server. Jangan isi `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` dengan Android Client ID.

   Untuk melihat SHA-1 **Android Development Build lokal**, jalankan dari folder `app/` setelah Android project dibuat oleh prebuild:

   ```sh
   cd android
   ./gradlew signingReport
   ```

   Di Windows PowerShell, gunakan:

   ```powershell
   cd android
   .\gradlew.bat signingReport
   ```

   Cari nilai `SHA1` pada variant `debug`. Alternatifnya, dari folder `app/`, baca debug keystore langsung:

   ```sh
   keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android -keypass android
   ```

   Untuk melihat kredensial Android yang dipakai **EAS Build atau build rilis**, jalankan `eas credentials --platform android` dari folder `app/` dan periksa keystore Android. Debug keystore lokal dan keystore EAS/rilis biasanya memiliki SHA-1 berbeda. Daftarkan masing-masing SHA-1 sebagai OAuth Client ID Android dengan package name `com.strugo.app` jika kamu menguji kedua jenis build.
3. Token sesi server yang diterima dari `POST /v1/auth/google` disimpan hanya di penyimpanan terenkripsi perangkat lewat `expo-secure-store`.

4. Bangun dan jalankan **Android Development Build** (otomatis menjalankan Expo prebuild untuk `androidIntentFilters: ["image/*"]`, `expo-secure-store`, Google Sign-In, dan ML Kit OCR):

   ```sh
   npx expo prebuild --platform android --clean
   npx expo run:android
   ```

   Folder `app/android/` (dan `app/ios/` bila dibangun di macOS) adalah hasil generate lokal dan sudah diabaikan oleh `.gitignore`. Jangan masukkan folder hasil prebuild ke Git.

5. Menguji alur **Login Google** dan **Bagikan struk** di Android:

   - Ketuk **Masuk dengan Google** di layar login, pilih akun Google, lalu pastikan aplikasi masuk ke layar utama dan tetap masuk setelah aplikasi ditutup dan dibuka ulang.
   - Buka gambar struk (contoh fiktif) di Galeri / Google Photos atau aplikasi pembayaran di Android Emulator / HP.
   - Ketuk **Bagikan (Share)** lalu pilih **Strugo**.
   - Strugo akan membaca teks struk langsung di HP (gambar tidak pernah dikirim ke server) dan mengirim hanya teksnya ke `POST /v1/receipts` dengan token sesi dari `expo-secure-store`.

## Catatan dukungan iOS (tindak lanjut)

Konfigurasi plugin `expo-share-intent`, `expo-secure-store`, dan `@react-native-google-signin/google-signin` di `app/app.json` sudah menyiapkan `scheme: "strugo"`, `ios.bundleIdentifier`, dan `iosActivationRules` (`NSExtensionActivationSupportsImageWithMaxCount: 1`), serta `expo-text-extractor` mendukung Apple Vision OCR di iOS. Saat mulai membangun iOS tanpa Firebase, tambahkan opsi `iosUrlScheme` (reversed iOS Client ID dari Google Cloud Console) pada plugin `@react-native-google-signin/google-signin` di `app/app.json`. Build dan verifikasi iOS (`npx expo prebuild --platform ios` + `npx expo run:ios` di macOS atau EAS Build) akan diselesaikan pada tahap iPhone setelah alur Android selesai.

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
    ├── hooks/                      # State sesi login Google & alur terima struk -> OCR -> kirim
    ├── screens/                    # Layar login, layar awal, & tampilan status pemrosesan struk
    ├── services/                   # Penyimpanan sesi aman, Google Sign-In, klien auth, OCR, Share Intent, & POST /v1/receipts
    ├── theme/                      # Token warna, tipografi, spasi, radius, & gerak
    └── utils/                      # Format tanggal lokal, rupiah, & generator UUID v4
```
