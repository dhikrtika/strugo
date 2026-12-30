import asyncio
import json
import re
from time import monotonic
from types import SimpleNamespace

import httpx
from google.auth.exceptions import TransportError

DOWNLOAD_TIMEOUT = 5


class GoogleCertificates:
    def __init__(self):
        self.pending = None
        self.retry_at = 0
        self.response = None
        self.expires_at = 0
        self.next_refresh = 0
        self.key_ids = set()

    async def get(self, url, method, *, key_id):
        now = monotonic()
        if self.response is not None and now < self.expires_at:
            known = not key_id or key_id in self.key_ids
            if known or self.pending or now < self.next_refresh:
                return self.response
            self.next_refresh = now + 60
        elif now < self.retry_at:
            raise TransportError("Gagal mengambil sertifikat Google.")

        # No await before publishing the task. A disconnected caller only stops
        # waiting for its own result, leaving the download running for others.
        if self.pending is None:
            self.pending = asyncio.create_task(self._refresh(url, method, now))
        response = await asyncio.shield(self.pending)
        if response is None:
            raise TransportError("Gagal mengambil sertifikat Google.")
        return response

    async def _refresh(self, url, method, now):
        try:
            response, self.key_ids, lifetime = await download(url, method)
            self.expires_at = now + lifetime
            self.response = response if lifetime else None
            return response
        except (Exception, asyncio.CancelledError, KeyboardInterrupt):
            if monotonic() < self.expires_at:
                return self.response
            self.retry_at = monotonic() + 5
            return None
        finally:
            self.pending = None


async def fetch(url, method, timeout):
    # A socket read timeout alone restarts with each arriving byte.
    async with (
        asyncio.timeout(timeout),
        httpx.AsyncClient(follow_redirects=True) as client,
    ):
        response = await client.request(method, url, timeout=timeout)
    return SimpleNamespace(
        status=response.status_code, data=response.content, headers=response.headers
    )


async def download(url, method):
    response = await fetch(url, method, DOWNLOAD_TIMEOUT)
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
