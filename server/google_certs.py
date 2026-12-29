import json
import re
from threading import Lock
from time import monotonic

from google.auth.exceptions import TransportError
from google.auth.transport.requests import Request


class GoogleCertificates:
    def __init__(self):
        self.lock = Lock()
        self.response = None
        self.expires_at = 0
        self.next_refresh = 0
        self.key_ids = set()

    def get(self, url, method, *, key_id):
        # Only one login downloads certificates. Others reuse the result.
        with self.lock:
            now = monotonic()
            if self.response is not None and now < self.expires_at:
                if not key_id or key_id in self.key_ids or now < self.next_refresh:
                    return self.response
                self.next_refresh = now + 60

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
            self.expires_at = now + lifetime
            self.key_ids = set(certs)
            self.response = response if lifetime else None
            return response
