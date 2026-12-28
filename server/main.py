from fastapi import FastAPI

app = FastAPI(title="Strugo")


@app.get("/health")
def health():
    return {"status": "ok"}