#!/usr/bin/env python3
"""Create a canvas-friendly TVC brief and storyboard checklist from JSON."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def text(value: object, fallback: str = "") -> str:
    return str(value).strip() if value is not None else fallback


def render_scene(scene: dict, index: int, duration: float) -> str:
    title = text(scene.get("title"), f"第 {index + 1} 镜")
    visual = text(scene.get("visual"), "待补充画面")
    action = text(scene.get("action"), "待补充动作")
    dialogue = text(scene.get("dialogue"))
    narration = text(scene.get("narration"))
    product = text(scene.get("product"), "待补充产品露出")
    return "\n".join([
        f"### {index + 1}. {title}",
        f"- 时长：{duration:.1f} 秒",
        f"- 画面：{visual}",
        f"- 动作：{action}",
        f"- 旁白/对白：{dialogue or narration or '无'}",
        f"- 产品与 Logo：{product}",
        "- 景别/运镜：待补充",
        "- 音乐/音效：待补充",
        "- 字幕：待补充",
    ])


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: generate_tvc_project.py brief.json output-directory", file=sys.stderr)
        return 2

    brief_path, output_arg = map(Path, sys.argv[1:])
    if not brief_path.exists():
        print(f"Brief not found: {brief_path}", file=sys.stderr)
        return 1

    brief = json.loads(brief_path.read_text(encoding="utf-8-sig"))
    output = output_arg.resolve()
    output.mkdir(parents=True, exist_ok=True)

    scenes = brief.get("scenes") or [{
        "title": "开场",
        "visual": "品牌或产品待补充",
        "action": "建立人物和问题",
        "dialogue": text(brief.get("slogan"), "故事开始"),
    }]
    total = float(brief.get("duration", 30) or 30)
    per_scene = total / len(scenes)
    brand = text(brief.get("brand"), "品牌")
    product = text(brief.get("product"), "产品")
    scenes_text = "\n\n".join(
        render_scene(scene, index, per_scene)
        for index, scene in enumerate(scenes)
    )

    markdown = f"""# {brand} {product} 剧情 TVC 画布制作单

## Brief
- 品牌：{brand}
- 产品：{product}
- 时长：{total:g} 秒
- 目标人群：{text(brief.get("audience"), "待补充")}
- 核心诉求：{text(brief.get("claim"), "待补充")}
- 情绪方向：{text(brief.get("emotion"), "待补充")}
- Slogan：{text(brief.get("slogan"), "待补充")}

## 分镜草案

{scenes_text}

## 建议画布节点

1. `create_text_node`：创意、剧情和结构化分镜
2. `create_text_node`：旁白、对白、字幕和视频提示词
3. `create_storyboard_gen_node`：2×2 或 2×3 故事板预览
4. `create_image_node`：关键画面、角色或产品图
5. `create_video_node`：分镜图驱动的视频片段
6. `create_audio_node`：旁白、对白或音乐方向
7. `create_text_annotation_node`：Slogan、CTA 和制作备注

## 状态

- 当前阶段：脚本 / 分镜 / 素材生成中 / 可预览素材 / 待合成
- 待补充素材：Logo、产品图、角色参考图、场景参考图、音乐或配音
- 说明：本文件是画布 Agent 的制作上下文，不是最终成片。
"""

    (output / "TVC-BRIEF.md").write_text(markdown, encoding="utf-8")
    (output / "tvc-brief.json").write_text(
        json.dumps(brief, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (output / "README.md").write_text(
        "# TVC 画布制作单\n\n"
        "本目录由辅助脚本生成，供华艺画布 Agent 参考。"
        "请将 TVC-BRIEF.md 或 tvc-brief.json 作为规划上下文，"
        "不要把本目录当作最终视频项目或 MP4 成片。\n",
        encoding="utf-8",
    )
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
