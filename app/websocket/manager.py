from fastapi import WebSocket

class ConnectionManager:
    def __init__(self):
        self.active_connections = {}
    
    async def connect(self, user_id: int, websocket: WebSocket):
        await websocket.accept()
        self.active_connections[user_id] = websocket

    def disconnect(self, user_id: int):
        self.active_connections.pop(user_id, None)

    async def send_json(self, receiver_id: int, payload: dict):
        receiver_socket = self.active_connections.get(receiver_id)
        if receiver_socket:
            await receiver_socket.send_json(payload)

manager = ConnectionManager()
