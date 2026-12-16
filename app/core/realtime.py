"""Hub de difusión en tiempo real sobre WebSockets para eventos, peticiones y auditoría."""
import asyncio
import json


class RealtimeHub:
    def __init__(self):
        self.clients: set = set()
        self.client_users: dict = {}
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def add(self, ws, username: str = "") -> bool:
        self.clients.add(ws)
        if username:
            prev = set(self.client_users.values())
            self.client_users[ws] = username
            return username not in prev
        return False

    def discard(self, ws) -> bool:
        self.clients.discard(ws)
        removed = self.client_users.pop(ws, None)
        if removed:
            return removed not in self.client_users.values()
        return False

    def online_usernames(self) -> list[str]:
        return sorted({u for u in self.client_users.values() if u})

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
