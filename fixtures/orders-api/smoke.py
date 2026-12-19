"""Run against an ephemeral loopback port without a Docker daemon."""
import json
import socket
import threading
import time
from http.client import HTTPConnection

import uvicorn

from main import app

with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, access_log=False))
    worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    worker.start()
    try:
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.02)
        assert server.started
        client = HTTPConnection(*sock.getsockname(), timeout=3)

        def fetch(path, status):
            client.request("GET", path)
            result = client.getresponse()
            assert result.status == status
            return json.loads(result.read())

        assert "get" in fetch("/openapi.json", 200)["paths"]["/orders/{id}"]
        assert fetch("/orders/1", 200)["id"] == 1
        assert fetch("/orders/2", 404)["detail"] == "Order not found"
        client.close()
    finally:
        server.should_exit = True
        worker.join(5)
