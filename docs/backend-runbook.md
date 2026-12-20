# 后端启动与网页登录联调说明

## 1. 安装依赖

在项目根目录执行：

```powershell
cd "C:\Users\Administrator\Documents\New project 4\Suifeng-Canvas-main"
python -m pip install -r .\backend\requirements.txt
```

如果本机 `python` 不可用，可以使用 Codex 运行时 Python：

```powershell
& "C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" -m pip install -r .\backend\requirements.txt
```

## 2. 启动 FastAPI

```powershell
cd "C:\Users\Administrator\Documents\New project 4\Suifeng-Canvas-main\backend"
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

启动成功后访问：

```text
http://127.0.0.1:8000/api/health
```

应返回：

```json
{"status":"ok"}
```

## 3. 前端 API 地址

前端默认连接：

```text
http://127.0.0.1:8000
```

如需修改，可设置环境变量：

```text
VITE_API_BASE_URL=http://127.0.0.1:8000
```

## 4. 注册和登录

前端打开：

```text
http://127.0.0.1:1420/
```

如果后端已启动，可以直接注册/登录。

如果后端未启动，可以点：

```text
本地开发：暂时跳过登录
```

## 5. 创建软件使用时长码

第一位注册用户会自动成为管理员。

在 `backend` 目录执行：

```powershell
python -m app.scripts.create_duration_code --minutes 60
```

指定时长码：

```powershell
python -m app.scripts.create_duration_code --code TEST-60 --minutes 60
```

然后在前端顶部点击：

```text
兑换
```

输入时长码即可增加软件使用时长。

也可以用管理员接口管理时长码：

```text
GET  /api/admin/duration-codes
POST /api/admin/duration-codes
POST /api/admin/duration-codes/{code_id}/disable
```

## 6. 软件使用时长规则

当前实现：

- 进入画布编辑器后开始计时；
- 前端每 30 秒发送一次心跳；
- 后端按服务器时间扣除账户剩余秒数；
- 时长为 0 时阻止继续使用画布；
- 登录页和项目列表页不扣时长。

## 7. 当前已知限制

当前后端接口已完成代码和语法检查，但由于此前环境阻止安装依赖，尚未完成真实 HTTP 联调。

需要联调的接口：

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/usage/code/redeem`
- `POST /api/usage/session/start`
- `POST /api/usage/session/heartbeat`
- `POST /api/usage/session/end`
- `GET /api/projects`
- `POST /api/projects`
- `PUT /api/projects/{project_id}`
- `POST /api/projects/{project_id}/snapshot`
