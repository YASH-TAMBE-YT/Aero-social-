from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.exceptions import HTTPException
from app.websocket.manager import manager
from app.db.models.message import Message
from app.db.database import SessionLocal
from app.core.security import verify_access_token

router = APIRouter()

@router.websocket('/ws')
async def websocket_endpoint(websocket: WebSocket):
    token = websocket.query_params.get('token')
    if not token:
        await websocket.close()
        return
    
    try:
        user_id = verify_access_token(token)
    except HTTPException:
        await websocket.close()
        return

    db = SessionLocal()
    try:
        await manager.connect(user_id=user_id, websocket=websocket)

        while True:
            data = await websocket.receive_json()

            receiver_id = data['receiver_id']
            content = data['content']

            message = Message(
                sender_id=user_id,
                receiver_id=receiver_id,
                content=content
            )

            db.add(message)
            db.commit()
            db.refresh(message)

            payload = {
                'id': message.id,
                'sender_id': message.sender_id,
                'receiver_id': message.receiver_id,
                'content': message.content,
                'created_at': str(message.created_at)
            }

            # Broadcast to both the receiver and the sender for real-time synchronization
            await manager.send_json(receiver_id=receiver_id, payload=payload)
            await manager.send_json(receiver_id=user_id, payload=payload)
            
    except WebSocketDisconnect:
        manager.disconnect(user_id)
    finally:
        db.close()
