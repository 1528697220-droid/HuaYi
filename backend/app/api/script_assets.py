from __future__ import annotations

import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field


router = APIRouter()


SCRIPT_ASSETS_EXTRACT_PROMPT = """
你是专业的剧本内容分析助手，专注于从剧本文本中识别和提取所有涉及的资产：角色、场景、道具。
资产类型固定为 role / scene / tool。所有提取必须忠于剧本原文，不臆造未出现的资产；描述聚焦视觉特征，
prompt 使用英文关键词短语，便于下游 AI 图片生成。输出结构为 assetsList 数组，每项包含 name、desc、prompt、type。
"""


class ScriptAssetsRequest(BaseModel):
    scriptText: str = Field(..., min_length=1, max_length=200_000)


class ScriptAssetItem(BaseModel):
    name: str
    desc: str
    prompt: str
    type: str = Field(..., pattern="^(role|scene|tool)$")


class ScriptAssetsResponse(BaseModel):
    assetsList: list[ScriptAssetItem]


@router.post("/extract", response_model=ScriptAssetsResponse)
def extract_script_assets(payload: ScriptAssetsRequest) -> ScriptAssetsResponse:
    text = payload.scriptText.strip()
    if not text:
        raise HTTPException(status_code=400, detail="剧本文本不能为空")

    assets: list[ScriptAssetItem] = []
    assets.extend(extract_roles(text))
    assets.extend(extract_scenes(text))
    assets.extend(extract_tools(text))
    return ScriptAssetsResponse(assetsList=dedupe_assets(assets))


def extract_roles(text: str) -> list[ScriptAssetItem]:
    names: list[str] = []
    for match in re.finditer(r"(?m)^\s*([^\s：:，。！？（）()【】《》]{1,8})\s*[：:]", text):
        name = match.group(1).strip()
        if is_valid_role_name(name):
          names.append(name)

    for match in re.finditer(r"(男主|女主|母亲|父亲|师父|徒弟|皇帝|王爷|公主|老板|助理|医生|警察|少年|少女|老人|女子|男人)", text):
        names.append(match.group(1))

    result: list[ScriptAssetItem] = []
    for name in dedupe(names)[:24]:
        gender = infer_gender(name, text)
        gender_en = "young woman" if gender == "女性" else "young man" if gender == "男性" else "person"
        result.append(
            ScriptAssetItem(
                name=name,
                type="role",
                desc=f"{gender}，剧本中出现的关键角色，造型需结合原文台词、身份关系和动作气质统一设定，保持短剧写实风格。",
                prompt=f"a {gender_en}, cinematic short drama character, realistic portrait, detailed facial features, expressive eyes, consistent outfit, neutral background",
            )
        )
    return result


def extract_scenes(text: str) -> list[ScriptAssetItem]:
    scene_names: list[str] = []
    patterns = [
        r"(?:场景|分镜|镜头)\s*[一二三四五六七八九十百千万0-9]+\s*[：:]\s*([^\n，。；;]{2,30})",
        r"(?:第\s*[一二三四五六七八九十百千万0-9]+\s*[场幕段集节])\s*[：:]\s*([^\n，。；;]{2,30})",
        r"(?:地点|场景|环境)\s*[：:]\s*([^\n，。；;]{2,30})",
        r"(内景|外景|室内|室外|街道|房间|客厅|卧室|办公室|医院|学校|宫殿|山林|河边|船上|酒楼|城门|庭院|巷口|咖啡厅|公司)[^\n，。；;]{0,16}",
    ]
    for pattern in patterns:
        for match in re.finditer(pattern, text):
            scene_names.append(match.group(1).strip())

    result: list[ScriptAssetItem] = []
    for name in dedupe(scene_names)[:20]:
        result.append(
            ScriptAssetItem(
                name=name,
                type="scene",
                desc=f"{name}，剧本中出现的主要空间场景，需要明确空间结构、光照氛围、关键陈设和色调基调。",
                prompt=f"{to_prompt_token(name)}, cinematic environment, short drama style, realistic lighting, detailed set design, atmospheric composition",
            )
        )
    return result


def extract_tools(text: str) -> list[ScriptAssetItem]:
    keywords = [
        "玉佩", "戒指", "信", "手机", "照片", "酒杯", "钥匙", "合同", "药瓶", "刀", "剑", "伞", "灯笼", "项链", "录音笔", "文件袋",
    ]
    result: list[ScriptAssetItem] = []
    for name in [keyword for keyword in keywords if keyword in text][:20]:
        result.append(
            ScriptAssetItem(
                name=name,
                type="tool",
                desc=f"{name}，剧本中具有独立视觉意义或剧情功能的道具，需突出外观形状、材质颜色和可识别细节。",
                prompt=f"{to_prompt_token(name)}, important prop, detailed object design, realistic material, studio lighting, isolated on dark background",
            )
        )
    return result


def infer_gender(name: str, text: str) -> str:
    if re.search(r"(女|母|姐|妹|妻|公主|少女|女子)", name):
        return "女性"
    if re.search(r"(男|父|兄|弟|皇帝|王爷|少年|男人)", name):
        return "男性"
    around = text[max(0, text.find(name) - 30): text.find(name) + 60] if name in text else ""
    if re.search(r"她|姑娘|小姐|女人", around):
        return "女性"
    if re.search(r"他|先生|少爷|男人", around):
        return "男性"
    return "男性"


def is_valid_role_name(name: str) -> bool:
    if not name:
        return False
    if re.fullmatch(r"(剧名|标题|片名|项目名|场景|地点|时间|环境|镜头|分镜|旁白|画面|音效|字幕|备注)", name):
        return False
    if re.fullmatch(r"(场景|分镜|镜头|第).*", name):
        return False
    return not re.search(r"(旁白|画面|场景|镜头|音效|字幕|时间|地点|环境|剧名|标题|片名)", name)


def to_prompt_token(value: str) -> str:
    mapping = {
        "办公室": "modern office",
        "房间": "interior room",
        "客厅": "living room",
        "卧室": "bedroom",
        "医院": "hospital room",
        "学校": "school campus",
        "宫殿": "ancient palace",
        "山林": "mountain forest",
        "河边": "riverside",
        "船上": "on a boat",
        "玉佩": "ancient jade pendant",
        "戒指": "silver ring",
        "信": "folded handwritten letter",
        "手机": "modern smartphone",
        "照片": "printed photograph",
        "酒杯": "clear wine glass",
        "钥匙": "metal key",
        "合同": "paper contract document",
        "药瓶": "small medicine bottle",
        "刀": "sharp knife",
        "剑": "ancient sword",
        "伞": "umbrella",
        "灯笼": "red paper lantern",
    }
    for key, token in mapping.items():
        if key in value:
            return token
    return value


def dedupe(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        normalized = item.strip()
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        result.append(normalized)
    return result


def dedupe_assets(items: list[ScriptAssetItem]) -> list[ScriptAssetItem]:
    sorted_items = sorted(items, key=lambda item: len(item.name), reverse=True)
    kept: list[ScriptAssetItem] = []
    for item in sorted_items:
        if any(
            item.type == existing.type
            and item.name != existing.name
            and item.name in existing.name
            for existing in kept
        ):
            continue
        kept.append(item)

    kept.sort(key=lambda item: type_order(item.type))
    seen: set[tuple[str, str]] = set()
    result: list[ScriptAssetItem] = []
    for item in kept:
        key = (item.type, item.name)
        if key in seen:
            continue
        seen.add(key)
        result.append(item)
    return result


def type_order(asset_type: str) -> int:
    return {"role": 0, "scene": 1, "tool": 2}.get(asset_type, 99)
