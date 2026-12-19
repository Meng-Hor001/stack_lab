"""Synthetic StackLab orders service. Never log headers, bodies or query strings."""
from datetime import datetime, timezone
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request

app = FastAPI(title="StackLab orders", version="1")


@app.middleware("http")
async def request_log(request: Request, call_next):
    response = await call_next(request)
    request_id = ""
    try:
        request_id = "X-Request-ID=" + str(UUID(request.headers.get("x-request-id", "")))
    except ValueError:
        pass
    print(datetime.now(timezone.utc).isoformat(), request.method, request.url.path,
          response.status_code, request_id, flush=True)
    return response


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/orders/{id}")
def order(id: int):
    if id != 1:
        raise HTTPException(status_code=404, detail="Order not found")
    return {"id": 1, "status": "confirmed"}
