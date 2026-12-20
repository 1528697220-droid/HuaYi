# 短剧 AI 节点画布系统架构设计

## 1. 总体架构

第一阶段先做网页版，不优先处理 EXE 打包。

当前架构：

```mermaid
flowchart TB
    A["前端层<br/>React + Vite + ReactFlow + TailwindCSS + Zustand"]
    B["后端接口层<br/>Python FastAPI"]
    C["任务执行层<br/>FastAPI Background Task / 本地异步任务<br/>后续可升级 Celery + Redis"]
    D["数据持久层<br/>SQLite + 本地素材文件夹"]
    E["AI 供应商<br/>文本 / 图片 / 视频 / 音频 API"]

    A --> B
    B --> C
    B --> D
    C --> E
    E --> C
    C --> D
```

## 2. 四层职责

### 2.1 前端层

技术：

- React 18
- Vite
- `@xyflow/react`
- TailwindCSS
- Zustand
- React Query

职责：

- 登录注册页面
- 项目列表页面
- 短剧画布编辑器
- 节点拖拽和连线
- 节点参数配置
- 工作流运行状态展示
- 素材库展示
- 剩余软件使用时长展示
- 时长码兑换入口
- 调用 FastAPI 后端接口

### 2.2 后端接口层

技术：

- Python FastAPI
- Pydantic
- SQLAlchemy
- JWT
- Passlib/Bcrypt

职责：

- 用户注册
- 用户登录
- 登录态校验
- 项目 CRUD
- 画布保存和读取
- 素材上传和读取
- AI 任务提交
- 工作流任务调度
- 时长码兑换
- 软件使用时长心跳

### 2.3 任务执行层

第一版：

- FastAPI 后台任务
- 内存任务状态表
- SQLite 任务记录

后续升级：

- Redis
- Celery
- 独立 worker

职责：

- 执行文本生成
- 执行图片生成
- 执行视频生成
- 执行音频生成
- 执行素材合成
- 管理任务状态
- 记录任务日志
- 保存生成素材

### 2.4 数据持久层

技术：

- SQLite
- 本地文件夹

职责：

- 用户表
- 项目表
- 画布快照表
- 时长码表
- 软件使用会话表
- 素材表
- AI 任务表
- 本地媒体文件保存

## 3. 软件使用时长架构

```mermaid
sequenceDiagram
    participant U as 用户
    participant F as 前端编辑器
    participant B as FastAPI
    participant DB as SQLite

    U->>F: 进入编辑器
    F->>B: POST /usage/session/start
    B->>DB: 创建使用会话
    B-->>F: 返回剩余时长

    loop 每 30 秒
        F->>B: POST /usage/session/heartbeat
        B->>DB: 按服务器时间扣除使用时长
        B-->>F: 返回最新剩余时长
    end

    U->>F: 离开编辑器
    F->>B: POST /usage/session/end
    B->>DB: 结束会话
```

## 4. 工作流执行架构

```mermaid
flowchart LR
    A["前端点击运行工作流"] --> B["后端接收节点和连线"]
    B --> C["构建 DAG"]
    C --> D{"是否有循环依赖"}
    D -- 有 --> E["返回错误"]
    D -- 无 --> F["按拓扑顺序执行"]
    F --> G["提交 AI 任务"]
    G --> H["保存输出素材"]
    H --> I["更新节点状态"]
    I --> J["前端轮询或 SSE 获取进度"]
```

## 5. API 模块设计

### 5.1 Auth API

```text
POST /api/auth/register
POST /api/auth/login
POST /api/auth/logout
GET  /api/auth/me
```

### 5.2 Usage API

```text
GET  /api/usage/me
POST /api/usage/code/redeem
POST /api/usage/session/start
POST /api/usage/session/heartbeat
POST /api/usage/session/end
```

### 5.3 Project API

```text
GET    /api/projects
POST   /api/projects
GET    /api/projects/{project_id}
PUT    /api/projects/{project_id}
DELETE /api/projects/{project_id}
POST   /api/projects/{project_id}/snapshot
GET    /api/projects/{project_id}/snapshots
```

### 5.4 Asset API

```text
GET    /api/assets
POST   /api/assets/upload
GET    /api/assets/{asset_id}
DELETE /api/assets/{asset_id}
```

### 5.5 Workflow API

```text
POST /api/workflow/run
POST /api/workflow/stop
GET  /api/workflow/status/{run_id}
POST /api/workflow/node/{node_id}/retry
```

### 5.6 AI Provider API

```text
GET  /api/providers
POST /api/providers
PUT  /api/providers/{provider_id}
DELETE /api/providers/{provider_id}
GET  /api/models
```

## 6. 数据库核心表

### 6.1 users

```text
id
username
password_hash
nickname
remaining_seconds
is_admin
created_at
updated_at
```

### 6.2 duration_codes

```text
id
code
seconds
is_used
used_by_user_id
used_at
expires_at
disabled
created_at
```

### 6.3 usage_sessions

```text
id
user_id
started_at
last_heartbeat_at
ended_at
charged_seconds
status
```

### 6.4 usage_records

```text
id
user_id
session_id
seconds_delta
reason
created_at
```

### 6.5 projects

```text
id
user_id
name
description
cover_asset_id
canvas_json
created_at
updated_at
deleted_at
```

### 6.6 project_snapshots

```text
id
project_id
name
canvas_json
created_at
```

### 6.7 assets

```text
id
user_id
project_id
type
name
path
mime_type
size
metadata_json
created_at
```

### 6.8 ai_tasks

```text
id
user_id
project_id
node_id
task_type
provider_id
model
status
progress
input_json
output_json
error_message
created_at
updated_at
finished_at
```

## 7. 完整目录结构

```text
Suifeng-Canvas-main/
├─ package.json
├─ vite.config.ts
├─ tsconfig.json
├─ tailwind.config.js
├─ index.html
│
├─ src/
│  ├─ main.tsx
│  ├─ App.tsx
│  ├─ api/
│  │  ├─ http.ts
│  │  ├─ authApi.ts
│  │  ├─ usageApi.ts
│  │  ├─ projectApi.ts
│  │  ├─ assetApi.ts
│  │  └─ workflowApi.ts
│  │
│  ├─ pages/
│  │  ├─ LoginPage.tsx
│  │  ├─ RegisterPage.tsx
│  │  ├─ DashboardPage.tsx
│  │  └─ EditorPage.tsx
│  │
│  ├─ components/
│  │  ├─ ui/
│  │  ├─ layout/
│  │  └─ settings/
│  │
│  ├─ stores/
│  │  ├─ authStore.ts
│  │  ├─ usageStore.ts
│  │  ├─ canvasStore.ts
│  │  ├─ projectStore.ts
│  │  ├─ assetStore.ts
│  │  └─ settingsStore.ts
│  │
│  ├─ features/
│  │  ├─ auth/
│  │  ├─ usage/
│  │  ├─ project/
│  │  ├─ assets/
│  │  └─ canvas/
│  │     ├─ Canvas.tsx
│  │     ├─ nodes/
│  │     │  ├─ NovelScriptNode.tsx
│  │     │  ├─ CharacterDesignNode.tsx
│  │     │  ├─ TextToStoryboardNode.tsx
│  │     │  ├─ ImageToVideoNode.tsx
│  │     │  ├─ VoiceOverNode.tsx
│  │     │  └─ ComposeExportNode.tsx
│  │     ├─ workflow/
│  │     ├─ models/
│  │     ├─ application/
│  │     └─ infrastructure/
│  │
│  └─ utils/
│
├─ backend/
│  ├─ requirements.txt
│  ├─ main.py
│  ├─ app/
│  │  ├─ api/
│  │  │  ├─ auth.py
│  │  │  ├─ usage.py
│  │  │  ├─ projects.py
│  │  │  ├─ assets.py
│  │  │  ├─ workflow.py
│  │  │  ├─ providers.py
│  │  │  └─ admin.py
│  │  ├─ core/
│  │  │  ├─ config.py
│  │  │  ├─ database.py
│  │  │  ├─ security.py
│  │  │  └─ deps.py
│  │  ├─ models/
│  │  │  ├─ user.py
│  │  │  ├─ duration_code.py
│  │  │  ├─ usage_session.py
│  │  │  ├─ project.py
│  │  │  ├─ asset.py
│  │  │  └─ ai_task.py
│  │  ├─ schemas/
│  │  ├─ services/
│  │  │  ├─ auth_service.py
│  │  │  ├─ usage_service.py
│  │  │  ├─ project_service.py
│  │  │  ├─ asset_service.py
│  │  │  ├─ workflow_service.py
│  │  │  └─ ai_service.py
│  │  ├─ tasks/
│  │  │  ├─ task_manager.py
│  │  │  ├─ workflow_runner.py
│  │  │  └─ ai_tasks.py
│  │  └─ storage/
│  │     ├─ users/
│  │     ├─ temp/
│  │     └─ exports/
│  │
│  └─ data/
│     └─ app.db
│
├─ src-tauri/
│  └─ ...
│
└─ docs/
   ├─ short-drama-ai-canvas-prd.md
   └─ short-drama-ai-canvas-architecture.md
```

## 8. 实施阶段

### 阶段 1：文档和基础架构

- 固化 PRD
- 固化架构
- 创建 backend 目录
- 创建 FastAPI 基础服务
- 创建 SQLite 数据库模型

### 阶段 2：用户和软件时长

- 注册
- 登录
- JWT
- 时长码兑换
- 使用会话 start/heartbeat/end
- 前端剩余时长展示

### 阶段 3：项目云端保存

- 项目列表
- 项目创建
- 项目保存
- 项目读取
- 项目删除
- 快照

### 阶段 4：短剧节点

- 小说剧本节点
- 角色设定节点
- 文生分镜节点
- 图生视频节点
- AI 配音节点
- 合成导出节点

### 阶段 5：工作流执行

- 节点依赖检查
- 后端任务运行
- 任务状态轮询
- 失败重试
- 素材保存

### 阶段 6：网页版稳定后再考虑 EXE

- 前端后端打包策略
- Tauri 接入本地服务
- Windows EXE 打包

