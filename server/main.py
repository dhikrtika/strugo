from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Strugo")

class GoogleLoginRequest(BaseModel):
    id_token: str = Field(min_length=1, max_length=10000)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/v1/auth/google")
def login_with_google(body: GoogleLoginRequest):
    return {"status" : "received"}