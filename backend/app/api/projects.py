from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.user import User
from app.schemas.project import (
    CreateProjectRequest,
    CreateProjectSnapshotRequest,
    ProjectResponse,
    ProjectSnapshotResponse,
    ProjectSummaryResponse,
    UpdateProjectRequest,
)
from app.services.project_service import (
    create_project,
    create_project_snapshot,
    delete_project,
    get_project,
    list_project_snapshots,
    list_projects,
    update_project,
)


router = APIRouter()


@router.get("", response_model=list[ProjectSummaryResponse])
def list_project_items(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ProjectSummaryResponse]:
    return list_projects(db, current_user)


@router.post("", response_model=ProjectResponse)
def create_project_item(
    payload: CreateProjectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectResponse:
    return create_project(db, current_user, payload)


@router.get("/{project_id}", response_model=ProjectResponse)
def get_project_item(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectResponse:
    return get_project(db, current_user, project_id)


@router.put("/{project_id}", response_model=ProjectResponse)
def update_project_item(
    project_id: int,
    payload: UpdateProjectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectResponse:
    return update_project(db, current_user, project_id, payload)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project_item(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    delete_project(db, current_user, project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{project_id}/snapshot", response_model=ProjectSnapshotResponse)
def create_snapshot_item(
    project_id: int,
    payload: CreateProjectSnapshotRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProjectSnapshotResponse:
    return create_project_snapshot(db, current_user, project_id, payload)


@router.get("/{project_id}/snapshots", response_model=list[ProjectSnapshotResponse])
def list_snapshot_items(
    project_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ProjectSnapshotResponse]:
    return list_project_snapshots(db, current_user, project_id)

