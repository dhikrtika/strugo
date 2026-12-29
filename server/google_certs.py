import json
import re
from concurrent.futures import Future
from threading import Lock
from time import monotonic

from google.auth.exceptions import TransportError
from google.auth.transport.requests import Request


class GoogleCertificates:
    def __init__(self):
        self.lock = Lock()
        self.pending = None
        self.retry_at = 0
        self.response = None
        self.expires_at = 0
        self.next_refresh = 0
        self.key_ids = set()

    def get(self, url, method, *, key_id):
        with self.lock:
            now = monotonic()
            if self.response is not None and now < self.expires_at:
                known = not key_id or key_id in self.key_ids
                if known or self.pending or now < self.next_refresh:
                    return self.response
                self.next_refresh = now + 60
            elif now < self.retry_at:
                raise TransportError("Gagal mengambil sertifikat Google.")

            start_download = self.pending is None
            if start_download:
                self.pending = Future()
            pending = self.pending

        # Download outside the lock. Only callers without usable certificates wait.
        if start_download:
            try:
                response, key_ids, lifetime = download(url, method)
            except Exception:
                # Always release every waiter, even if the transport fails unexpectedly.
                response = None

            with self.lock:
                if response is not None:
                    self.expires_at = now + lifetime
                    self.key_ids = key_ids
                    self.response = response if lifetime else None
                elif monotonic() < self.expires_at:
                    response = self.response
                else:
                    self.retry_at = monotonic() + 5
                pending.set_result(response)
                self.pending = None

        response = pending.result()
        if response is None:
            raise TransportError("Gagal mengambil sertifikat Google.")
        return response


def download(url, method):
    response = Request()(url, method=method, timeout=5)
    if response.status != 200:
        raise TransportError("Gagal mengambil sertifikat Google.")
    certs = json.loads(response.data.decode("utf-8"))
    if not isinstance(certs, dict) or not certs:
        raise TransportError("Sertifikat Google tidak valid.")

    policy = response.headers.get("Cache-Control", "").lower()
    match = re.search(r'(?:^|,)\s*max-age\s*=\s*"?(\d+)', policy)
    lifetime = min(3600, int(match[1])) if match else 3600
    if "no-store" in policy or "no-cache" in policy:
        lifetime = 0
    return response, set(certs), lifetime
