# Server Strugo

API FastAPI (Python) yang mengambil data transaksi dari teks struk dan menyimpannya. Format datanya ada di [docs/api.md](../docs/api.md).

## Menjalankan

Butuh [uv](https://docs.astral.sh/uv/getting-started/installation/). Jalankan dari folder `server`:

```
uv sync
cp .env.example .env
uv run alembic upgrade head
uv run fastapi dev main.py
```

`cp` cukup sekali, untuk membuat setelan di komputermu. `alembic upgrade head` membuat atau memperbarui tabel database, jadi jalankan lagi setiap ada migrasi baru.

Isi `GOOGLE_CLIENT_ID` di `.env` dengan ID klien OAuth Google untuk server Strugo. Server memakainya untuk memastikan token Google ditujukan ke Strugo.

Buka http://127.0.0.1:8000/health. Hasilnya `{"status":"ok"}`. Dokumentasi API ada di http://127.0.0.1:8000/docs.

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
