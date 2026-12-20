from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import admin, assets, auth, compose, script_analysis, script_assets, system, usage
from app.core.config import settings
from app.core.database import Base, engine
from app.core.database import SessionLocal
from app.services.entitlement_service import ensure_user_expiry_column


def create_app() -> FastAPI:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        ensure_user_expiry_column(db)

    app = FastAPI(
        title="Suifeng Short Drama AI Canvas API",
        version="0.1.0",
        description="网页版短剧 AI 节点画布后端接口",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
    app.include_router(usage.router, prefix="/api/usage", tags=["usage"])
    app.include_router(assets.router, prefix="/api/assets", tags=["assets"])
    app.include_router(compose.router, prefix="/api/compose", tags=["compose"])
    app.include_router(script_analysis.router, prefix="/api/script-analysis", tags=["script-analysis"])
    app.include_router(script_assets.router, prefix="/api/script-assets", tags=["script-assets"])
    app.include_router(system.router, prefix="/api/system", tags=["system"])
    app.include_router(admin.router, prefix="/api/admin", tags=["admin"])
    app.mount("/media", StaticFiles(directory=settings.media_dir), name="media")
    app.mount("/updates", StaticFiles(directory=settings.updates_dir), name="updates")

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_app()
