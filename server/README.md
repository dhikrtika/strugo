# Server Strugo

API FastAPI (Python) yang mengambil data transaksi dari teks struk dan menyimpannya. Format datanya ada di [docs/api.md](../docs/api.md).

## Menjalankan

Butuh [uv](https://docs.astral.sh/uv/getting-started/installation/). Jalankan dari folder `server`:

```
uv sync
cp .env.example .env
uv run alembic upgrade head
uv run fastapi dev main.py --no-proxy-headers
```

`cp` cukup sekali, untuk membuat setelan di komputermu. `alembic upgrade head` membuat atau memperbarui tabel database, jadi jalankan lagi setiap ada migrasi baru.

Setelan awal memakai SQLite. Untuk PostgreSQL, buat database kosong dan ubah `DATABASE_URL` di `.env` sebelum menjalankan migrasi, misalnya `DATABASE_URL=postgresql+psycopg://strugo@localhost/strugo`. Jika alamat dari penyedia diawali `postgres://`, ganti awalan itu dengan `postgresql+psycopg://`. Tulis karakter khusus dalam kata sandi dengan percent-encoding, misalnya `@` menjadi `%40` dan `&` dalam `?password=` menjadi `%26`. Data SQLite tidak ikut pindah.

Isi `GOOGLE_CLIENT_ID` di `.env` dengan ID klien OAuth Google untuk server Strugo. Server memakainya untuk memastikan token Google ditujukan ke Strugo.

Buka http://127.0.0.1:8000/health. Hasilnya `{"status":"ok"}`.

Dokumentasi API di http://127.0.0.1:8000/docs hanya muncul jika `API_DOCS=true`. Kalau masih memakai `.env` lama, tambahkan baris `API_DOCS=true` untuk melihat dokumentasi di komputermu. Di server publik, atur `API_DOCS=false`.

Setiap proses server menghitung batas terpisah per 60 detik per alamat IP (per jaringan `/64` untuk IPv6). Batasnya 60 permintaan untuk `POST /v1/receipts/read` dan 10 untuk `POST /v1/feedback`. Sebelum online di balik proxy, atur server agar hanya menerima alamat IP asli pengguna dari proxy tepercaya. Matikan log akses proxy untuk masukan agar alamat IP tidak tercatat.

## Membaca masukan

Dari folder `server`, jalankan `uv run python -m feedback` untuk melihat 20 masukan terbaru. Untuk jumlah lain, pakai bilangan bulat dari 1 sampai 1000, misalnya:

```
uv run python -m feedback --limit 5
```

Perintah ini hanya membaca data. Setiap baris berisi waktu penerimaan (UTC), penilaian dan teks. Tanda `-` berarti tidak ada teks. Baris baru di dalam teks ditampilkan sebagai `\n`.

## Menjalankan tes

```
uv run pytest
```

Tes memakai berkas SQLite sementara. Untuk PostgreSQL, siapkan database khusus tes dan pengguna yang boleh membuat skema. Tes membuat skema sementara lalu menghapusnya setelah selesai.

```
TEST_POSTGRESQL_URL=postgresql+psycopg://strugo@localhost/strugo_test uv run pytest
```

## Mengubah tabel

Ubah `models.py`, buat migrasinya, lalu jalankan:

```
uv run alembic revision --autogenerate -m "add something"
uv run alembic upgrade head
```

Baca file baru di `migrations/versions/` sebelum di-commit. Tes gagal kalau `models.py` dan migrasinya tidak cocok.
