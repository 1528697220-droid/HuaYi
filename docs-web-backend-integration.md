# 网页版前后端联调说明

## 1. 启动前端

```powershell
npm run dev
```

默认访问：

```text
http://127.0.0.1:1420/
```

## 2. 启动后端

```powershell
npm run backend
```

等价于：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-backend.ps1
```

默认后端地址：

```text
http://127.0.0.1:8000
```

健康检查：

```text
http://127.0.0.1:8000/api/health
```

系统状态：

```text
http://127.0.0.1:8000/api/system/status
```

## 3. 同时启动前后端

```powershell
npm run dev:full
```

该命令会打开一个新的 PowerShell 窗口启动后端，然后在当前窗口启动前端。

## 4. 如果提示依赖未安装

执行：

```powershell
python -m pip install -r backend/requirements.txt
```

如果使用 Codex 自带 Python，脚本会在提示中输出完整 Python 路径。

## 5. 素材与导出位置

后端素材保存到：

```text
backend/data/media/{user_id}/
```

MP4 导出保存到：

```text
backend/data/media/{user_id}/exports/
```

## 6. FFmpeg 要求

MP4 导出依赖系统命令：

```powershell
ffmpeg
```

如果系统状态面板显示 `FFmpeg 未安装`，则 MP4 导出按钮会调用失败，需要先安装 FFmpeg 并加入 PATH。

## 7. 画布内检查

进入画布后，右上角「短剧工作流」面板点击：

```text
状态
```

可以检查：

- 前端页面
- 用户登录
- 后端 API
- 素材目录
- 数据目录
- FFmpeg
- 上传限制

## 8. 后端 Smoke Test

后端启动后，可以运行：

```powershell
npm run backend:test
```

或指定后端地址：

```powershell
python scripts/backend-smoke-test.py http://127.0.0.1:8000
```

该脚本会检查：

- `/api/health`
- `/api/system/status`
- 注册测试用户
- 登录测试用户
- `/api/assets` 素材列表

注意：脚本只使用 Python 标准库，不需要额外测试依赖。

## 9. 启动 Celery Worker（任务队列）

后续 AI 生成、视频合成等耗时任务会迁移到 Celery + Redis。

先确保 Redis 正在运行，然后执行：

```powershell
npm run worker
```

等价于：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-worker.ps1
```

当前已提供示例任务：

- `system.ping`
- `compose.placeholder`

画布右上角「状态」面板会显示：

- Celery Python 依赖是否安装
- Redis Python 依赖是否安装
- Redis 服务是否可连接
- Celery broker/backend URL

## 10. MP4 异步导出接口

前端「导出 MP4」按钮现在优先调用异步任务接口：

```text
POST /api/compose/export-mp4/jobs
GET  /api/compose/export-mp4/jobs/{job_id}
```

当前实现使用后端内存任务状态 + 后台线程执行，便于开发联调；后续可把同一任务迁移到 Celery worker。

保留同步接口用于兼容：

```text
POST /api/compose/export-mp4
```
