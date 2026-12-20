# 短剧 AI 节点画布工具当前完成度审计

## 1. 目标

制作类似 `https://anishort.ai/editor/ZQzET2` 功能的短剧 AI 节点画布工具。

当前用户已确认：

- 先做网页版；
- 暂时不优先打包 EXE；
- 软件后续需要注册、登录；
- 时长码增加的是软件使用时长，不是 AI 生成任务时长；
- 当前源码路线继续沿用 React/Vite + ReactFlow + Tailwind + Zustand，新增 FastAPI 后端。

## 2. 已完成项

### 2.1 产品与架构文档

文件：

- `docs/short-drama-ai-canvas-prd.md`
- `docs/short-drama-ai-canvas-architecture.md`

已覆盖：

- 画布基础交互需求；
- 短剧 AI 节点需求；
- 用户注册登录；
- 软件使用时长码；
- FastAPI + SQLite 后端；
- 后续 EXE 打包路线。

### 2.2 后端基础骨架

目录：

- `backend/`

已完成：

- FastAPI app 入口；
- CORS 配置；
- SQLite SQLAlchemy 基础配置；
- JWT 安全模块；
- 用户模型；
- 时长码模型；
- 使用会话模型；
- 使用记录模型；
- 项目模型；
- 项目快照模型。

已实现接口：

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `GET /api/usage/me`
- `POST /api/usage/code/redeem`
- `POST /api/usage/session/start`
- `POST /api/usage/session/heartbeat`
- `POST /api/usage/session/end`
- `GET /api/projects`
- `POST /api/projects`
- `GET /api/projects/{project_id}`
- `PUT /api/projects/{project_id}`
- `DELETE /api/projects/{project_id}`
- `POST /api/projects/{project_id}/snapshot`
- `GET /api/projects/{project_id}/snapshots`

### 2.3 前端登录和软件使用时长

已完成：

- 登录/注册页；
- 本地开发跳过登录；
- 顶部显示用户；
- 顶部显示剩余软件使用时长；
- 时长码兑换弹窗；
- 进入画布后开始使用时长会话；
- 30 秒心跳；
- 时长用完时阻止进入画布。

相关文件：

- `src/features/auth/AuthPage.tsx`
- `src/features/usage/DurationCodeDialog.tsx`
- `src/features/usage/useEditorUsageSession.ts`
- `src/stores/authStore.ts`
- `src/stores/usageStore.ts`
- `src/api/authApi.ts`
- `src/api/usageApi.ts`

### 2.4 短剧节点库

已完成：

- 左侧固定短剧节点库；
- 双击画布菜单中增加短剧工作流分组；
- 短剧节点统一定义；
- 点击左侧节点库添加节点到画布中心。
- 一键创建完整短剧工作流模板。
- 左侧素材库基础统计，自动收集画布中的图片、视频、音频生成结果。

短剧节点：

- 小说剧本节点；
- 角色设定节点；
- 文生分镜节点；
- 图生视频节点；
- AI 配音节点；
- 素材合成导出节点。

相关文件：

- `src/features/canvas/dramaNodes.ts`
- `src/features/canvas/DramaNodeLibrary.tsx`
- `src/features/canvas/NodeSelectionMenu.tsx`
- `src/features/canvas/Canvas.tsx`

### 2.5 工作流运行入口

已完成：

- 右上角短剧工作流面板；
- 可运行节点数量统计；
- 连线拓扑排序；
- 循环连线检查；
- 运行按钮；
- 第一版统一节点 runner；
- 按连线顺序提交文本、图片、视频、音频生成任务。
- 上游输出自动传递给下游的第一版：
  - 文本传递到下游提示词；
  - 图片传递到图像/视频参考图；
  - 音频/视频/图片传递到合成导出节点素材汇总。
- 合成导出节点参与工作流，并生成 `composeSummary` 素材汇总。
- 右上工具条支持本地保存、云端保存、云端快照、清空画布。

相关文件：

- `src/features/canvas/WorkflowToolbar.tsx`
- `src/features/canvas/workflow/workflowGraph.ts`
- `src/features/canvas/workflow/runWorkflowPreview.ts`
- `src/features/canvas/workflow/nodeRunner.ts`
- `src/features/canvas/workflow/workflowData.ts`
- `src/features/project/cloudProjectSync.ts`

### 2.6 右侧节点参数面板

已完成：

- 选中节点后显示参数面板；
- 编辑节点名称；
- 编辑提示词；
- 按节点类型选择对应模型；
- 图片/视频节点可编辑比例和质量；
- 显示运行状态；
- 显示错误信息。
- 显示运行调试信息：
  - 供应商；
  - 模型；
  - 尺寸；
  - 比例；
  - 参考图数量。
- 合成导出节点显示上游素材汇总和最近汇总时间。

相关文件：

- `src/features/canvas/NodeInspectorPanel.tsx`
- `src/features/canvas/Canvas.tsx`

### 2.7 一键短剧工作流模板

已完成：

点击左侧「一键创建短剧工作流」后，自动生成：

```text
小说剧本节点
   ├→ 角色设定节点
   └→ 文生分镜节点
角色设定节点 → 文生分镜节点
文生分镜节点 → 图生视频节点
小说剧本节点 → AI配音节点
图生视频节点 → 素材合成导出节点
AI配音节点 → 素材合成导出节点
```

## 3. 已验证项

### 3.1 TypeScript 检查

命令：

```powershell
npm.cmd exec tsc -- --noEmit
```

结果：

```text
通过
```

### 3.2 Python 语法编译检查

命令：

```powershell
& 'C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe' -m compileall .\backend
```

结果：

```text
通过
```

### 3.3 本地服务状态

命令：

```powershell
Invoke-WebRequest -Uri 'http://127.0.0.1:1420/' -UseBasicParsing -TimeoutSec 3
```

结果：

```text
HTTP 200
```

## 4. 已知限制

### 4.1 后端依赖未安装

当前环境阻止执行依赖安装，因此 FastAPI 服务尚未实际运行测试。

被阻止命令：

```powershell
python -m pip install -r .\backend\requirements.txt
```

影响：

- 后端接口代码已写好；
- 但注册、登录、时长码、项目云端保存还未完成真实 HTTP 联调。

当前解决：

- 前端提供“本地开发：暂时跳过登录”。

### 4.2 Vite build 受沙箱权限影响

命令：

```powershell
npm.cmd run build
```

当前失败原因：

```text
Cannot read directory "../../..": Access is denied.
Could not resolve vite.config.ts
```

判断：

- `tsc --noEmit` 已通过；
- 失败点是当前执行环境对上级目录读取限制，不是新增代码类型错误。

### 4.3 工作流数据传递仍不完整

当前 runner 已能按顺序提交节点任务，并已实现第一版上游文本/图片/音频/视频素材收集和注入。

待补：

- 更精细的结构化数据传递，例如：
  - 小说剧本节点输出标准 JSON 分镜；
  - 角色设定节点输出角色一致性提示词；
  - 文生分镜节点批量输出多张分镜图；
  - 图生视频节点批量生成多个视频段；
  - AI 配音输出带时间轴的字幕和音频；
- 视频和音频合成导出真实 MP4。

### 4.4 素材合成导出节点尚未真实实现

当前映射到已有导出结果节点。

待补：

- 视频列表接收；
- 音频列表接收；
- 字幕接收；
- FFmpeg 合成；
- 导出 MP4。

### 4.5 右侧参数面板是第一版

已支持常用字段，但还未覆盖所有高级参数：

- 视频时长；
- 语音角色；
- 角色缓存；
- 场景模板；
- 批量分镜；
- 统一风格参数。

## 5. 下一步建议

优先级从高到低：

1. 安装并启动 FastAPI 后端，完成注册/登录/时长码真实联调；
2. 做上游输出到下游输入的数据传递；
3. 把小说剧本节点做成真正输出结构化分镜；
4. 做角色设定缓存；
5. 做素材合成导出节点；
6. 做云端项目保存接入前端项目 store；
7. 完成浏览器端真实 UI 验证；
8. 网页版稳定后再考虑 EXE。
