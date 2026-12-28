# Server Strugo

API FastAPI (Python) yang mengambil data transaksi dari teks struk dan menyimpannya. Format datanya ada di [docs/api.md](../docs/api.md).

## Menjalankan

Butuh [uv](https://docs.astral.sh/uv/getting-started/installation/). Jalankan dari folder `server`:

```
uv sync
uv run fastapi dev main.py
```

Buka http://127.0.0.1:8000/health. Hasilnya `{"status":"ok"}`. Dokumentasi API ada di http://127.0.0.1:8000/docs.

## Menjalankan tes

```
uv run pytest
```