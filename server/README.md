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

Isi `GOOGLE_CLIENT_ID` di `.env` dengan ID klien OAuth Google untuk server Strugo. Server memakainya untuk memastikan token Google ditujukan ke Strugo.

Buka http://127.0.0.1:8000/health. Hasilnya `{"status":"ok"}`.

Dokumentasi API di http://127.0.0.1:8000/docs hanya muncul jika `API_DOCS=true`. Kalau masih memakai `.env` lama, tambahkan baris `API_DOCS=true` untuk melihat dokumentasi di komputermu. Biarkan dokumentasi nonaktif di server publik.

Setiap proses server menghitung batas 60 permintaan per 60 detik per alamat IP (per jaringan `/64` untuk IPv6) untuk `POST /v1/receipts/read`. Sebelum online di balik proxy, atur server agar hanya menerima alamat IP asli pengguna dari proxy tepercaya.

## Menjalankan tes

```
uv run pytest
```

Tes memakai database sementara, jadi data di komputermu tidak tersentuh.

## Mengubah tabel

Ubah `models.py`, buat migrasinya, lalu jalankan:

```
uv run alembic revision --autogenerate -m "add something"
uv run alembic upgrade head
```

Baca file baru di `migrations/versions/` sebelum di-commit. Tes gagal kalau `models.py` dan migrasinya tidak cocok.
