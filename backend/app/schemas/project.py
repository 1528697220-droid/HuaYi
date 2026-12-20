from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ProjectSummaryResponse(BaseModel):
    id: int
    name: str
    description: str | None
    node_count: int
    created_at: datetime
    updated_at: datetime


class ProjectResponse(ProjectSummaryResponse):
    canvas: dict[str, Any]


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    canvas: dict[str, Any] = Field(default_factory=dict)


class UpdateProjectRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    canvas: dict[str, Any] | None = None


class CreateProjectSnapshotRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class ProjectSnapshotResponse(BaseModel):
    id: int
    project_id: int
    name: str
    canvas: dict[str, Any]
    created_at: datetime

