"""Serve an ephemeral untrusted certificate and require exactly one TLS attempt."""
import os
import socket
import ssl
import subprocess
import tempfile
import threading

with tempfile.TemporaryDirectory() as directory, socket.socket() as server:
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", "key", "-out", "cert", "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"],
                   cwd=directory, check=True, stderr=subprocess.DEVNULL)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(directory + "/cert", directory + "/key")
    server.bind(("127.0.0.1", 0))
    server.listen()
    server.settimeout(0.25)
    attempts = []
    done = threading.Event()

    def serve():
        while not done.is_set():
            try:
                conn, _ = server.accept()
            except TimeoutError:
                continue
            with conn:
                conn.settimeout(3)
                try:
                    with context.wrap_socket(conn, server_side=True):
                        attempts.append("accepted")
                except ssl.SSLError as error:
                    attempts.append(error.reason)

    thread = threading.Thread(target=serve)
    thread.start()
    try:
        subprocess.run(["cargo", "test", "--workspace", "--offline", "--locked",
                        "adapters::requests::invalid_tls_is_not_replayed", "--", "--ignored", "--exact"],
                       env=dict(os.environ, STACKLAB_TLS_FIXTURE=str(server.getsockname()[1])), check=True)
    finally:
        done.set()
        thread.join()
    if len(attempts) != 1 or "UNKNOWN_CA" not in attempts[0]:
        raise RuntimeError(f"Unexpected TLS outcomes: {attempts}")
