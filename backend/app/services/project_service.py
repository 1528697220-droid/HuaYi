import json
from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.project import Project, ProjectSnapshot
from app.models.user import User
from app.schemas.project import (
    CreateProjectRequest,
    CreateProjectSnapshotRequest,
    ProjectResponse,
    ProjectSnapshotResponse,
    ProjectSummaryResponse,
    UpdateProjectRequest,
)


def encode_canvas(canvas: dict[str, Any]) -> str:
    return json.dumps(canvas, ensure_ascii=False, separators=(",", ":"))


def decode_canvas(canvas_json: str) -> dict[str, Any]:
    try:
      value = json.loads(canvas_json)
      return value if isinstance(value, dict) else {}
    except json.JSONDecodeError:
      return {}


def count_nodes(canvas: dict[str, Any]) -> int:
    nodes = canvas.get("nodes")
    return len(nodes) if isinstance(nodes, list) else 0


def to_project_summary(project: Project) -> ProjectSummaryResponse:
    return ProjectSummaryResponse(
        id=project.id,
        name=project.name,
        description=project.description,
        node_count=project.node_count,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def to_project_response(project: Project) -> ProjectResponse:
    return ProjectResponse(
        **to_project_summary(project).model_dump(),
        canvas=decode_canvas(project.canvas_json),
    )


def list_projects(db: Session, user: User) -> list[ProjectSummaryResponse]:
    projects = db.scalars(
        select(Project)
        .where(Project.user_id == user.id, Project.deleted_at.is_(None))
        .order_by(Project.updated_at.desc())
    ).all()
    return [to_project_summary(project) for project in projects]


def create_project(db: Session, user: User, payload: CreateProjectRequest) -> ProjectResponse:
    canvas = payload.canvas
    project = Project(
        user_id=user.id,
        name=payload.name.strip(),
        description=payload.description,
        canvas_json=encode_canvas(canvas),
        node_count=count_nodes(canvas),
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return to_project_response(project)


def get_project_for_user(db: Session, user: User, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if not project or project.user_id != user.id or project.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="项目不存在")
    return project


def get_project(db: Session, user: User, project_id: int) -> ProjectResponse:
    return to_project_response(get_project_for_user(db, user, project_id))


def update_project(
    db: Session,
    user: User,
    project_id: int,
    payload: UpdateProjectRequest,
) -> ProjectResponse:
    project = get_project_for_user(db, user, project_id)
    if payload.name is not None:
        project.name = payload.name.strip()
    if payload.description is not None:
        project.description = payload.description
    if payload.canvas is not None:
        project.canvas_json = encode_canvas(payload.canvas)
        project.node_count = count_nodes(payload.canvas)
    db.commit()
    db.refresh(project)
    return to_project_response(project)


def delete_project(db: Session, user: User, project_id: int) -> None:
    project = get_project_for_user(db, user, project_id)
    project.deleted_at = datetime.utcnow()
    db.commit()


def create_project_snapshot(
    db: Session,
    user: User,
    project_id: int,
    payload: CreateProjectSnapshotRequest,
) -> ProjectSnapshotResponse:
    project = get_project_for_user(db, user, project_id)
    snapshot = ProjectSnapshot(
        project_id=project.id,
        name=payload.name.strip(),
        canvas_json=project.canvas_json,
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return to_snapshot_response(snapshot)


def list_project_snapshots(
    db: Session,
    user: User,
    project_id: int,
) -> list[ProjectSnapshotResponse]:
    project = get_project_for_user(db, user, project_id)
    snapshots = db.scalars(
        select(ProjectSnapshot)
        .where(ProjectSnapshot.project_id == project.id)
        .order_by(ProjectSnapshot.created_at.desc())
    ).all()
    return [to_snapshot_response(snapshot) for snapshot in snapshots]


def to_snapshot_response(snapshot: ProjectSnapshot) -> ProjectSnapshotResponse:
    return ProjectSnapshotResponse(
        id=snapshot.id,
        project_id=snapshot.project_id,
        name=snapshot.name,
        canvas=decode_canvas(snapshot.canvas_json),
        created_at=snapshot.created_at,
    )

