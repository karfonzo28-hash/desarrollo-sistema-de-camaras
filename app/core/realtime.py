"""Hub de difusión en tiempo real sobre WebSockets para eventos, peticiones y auditoría."""
import asyncio
import json


class RealtimeHub:
    def __init__(self):
        self.clients: set = set()
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def add(self, ws) -> None:
        self.clients.add(ws)

    def discard(self, ws) -> None:
        self.clients.discard(ws)

    async def broadcast(self, evt: dict) -> None:
        if isinstance(evt, dict) and "type" in evt:
            msg = json.dumps(evt)
        else:
            msg = json.dumps({"type": "event", "data": evt})
        for ws in list(self.clients):
            try:
                await ws.send_text(msg)
            except Exception:  # noqa: BLE001
                self.clients.discard(ws)

    def broadcast_threadsafe(self, evt: dict) -> None:
        if self._loop is not None:
            asyncio.run_coroutine_threadsafe(self.broadcast(evt), self._loop)
