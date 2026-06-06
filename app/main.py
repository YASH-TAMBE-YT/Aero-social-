import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from app.db.database import  engine , Base
from app.api.routes.user import router as user_router
from app.api.routes.post import router as post_router
from app.api.routes.comment import router as comment_router
from app.api.routes.like import router as like_router
from app.api.routes.follow import router as follow_router
from app.api.routes.message import router as message_router
from app.api.routes.feed import router as feed_router
from app.api.routes.conversation import router as conversation_router
from app.api.routes.websocket import router as websocket_router

from app.db.models.post import Post #why are we importing models who ? we aint using them , so why
from app.db.models.user import User #its because the models  imported will be used to create table from metadata
from app.db.models.comment import Comment
from app.db.models.follow import Follow
from app.db.models.message import Message
from app.db.models.like import Like

Base.metadata.create_all(bind = engine)

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(user_router) 
app.include_router(post_router)
app.include_router(comment_router)
app.include_router(like_router)
app.include_router(follow_router)
app.include_router(message_router)
app.include_router(feed_router)
app.include_router(conversation_router)
app.include_router(websocket_router)

# Resolve the root directory (one level up from app/)
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

@app.get('/')
def home():
    return FileResponse(os.path.join(BASE_DIR, "index.html"))

@app.get('/app.js')
def serve_app_js():
    return FileResponse(os.path.join(BASE_DIR, "app.js"))

@app.get('/styles.css')
def serve_styles_css():
    return FileResponse(os.path.join(BASE_DIR, "styles.css"))
