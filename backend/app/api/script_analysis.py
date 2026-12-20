from __future__ import annotations

import re
from dataclasses import dataclass

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field


router = APIRouter()


SCRIPT_ANALYSIS_SYSTEM_PROMPT = """
你是短剧分镜剧本全维度拆解分析专家。接口接收用户剧本文本，必须严格基于剧本原文分析，
不得编造原文不存在的人物、地点、剧情和道具。输出必须是标准 JSON 结构，包含：
scriptTitle、overallNarrativeAnalysis、sceneListAnalysis、characterImageAnalysis、rhythmDesignAnalysis、
foreshadowLayout、audioDesign、visualSymbol、extensibilitySuggestion。每个场景必须单独拆解，
区分分段功能与互补关系；分析人物关系；精准解读动作、镜头和影视表达效果。
"""


class ScriptAnalysisRequest(BaseModel):
    scriptText: str = Field(..., min_length=1, max_length=200_000)


class SceneAnalysis(BaseModel):
    sceneId: str
    duration: str
    sceneCoreFunction: str
    sceneSetting: str
    characterInScene: str
    shotInherit: str
    visualContentAnalysis: str
    dialogueAnalysis: str
    endingBeatAnalysis: str


class ScriptAnalysisResponse(BaseModel):
    scriptTitle: str
    overallNarrativeAnalysis: str
    sceneListAnalysis: list[SceneAnalysis]
    characterImageAnalysis: str
    rhythmDesignAnalysis: str
    foreshadowLayout: str
    audioDesign: str
    visualSymbol: str
    extensibilitySuggestion: str


@dataclass(frozen=True)
class SceneBlock:
    title: str
    text: str


@router.post("/analyze", response_model=ScriptAnalysisResponse)
def analyze_script(payload: ScriptAnalysisRequest) -> ScriptAnalysisResponse:
    script_text = normalize_text(payload.scriptText)
    if not script_text:
        raise HTTPException(status_code=400, detail="剧本文本不能为空")

    scenes = split_script_scenes(script_text)
    title = infer_title(script_text)
    character_names = infer_character_names(script_text)
    visual_symbols = infer_visual_symbols(script_text)

    return ScriptAnalysisResponse(
        scriptTitle=title,
        overallNarrativeAnalysis=build_overall_analysis(script_text, scenes),
        sceneListAnalysis=[
            build_scene_analysis(index=index, scene=scene, total=len(scenes))
            for index, scene in enumerate(scenes, start=1)
        ],
        characterImageAnalysis=build_character_analysis(character_names),
        rhythmDesignAnalysis=build_rhythm_analysis(scenes),
        foreshadowLayout=build_foreshadow_analysis(script_text),
        audioDesign=build_audio_design(script_text),
        visualSymbol=build_visual_symbol_analysis(visual_symbols),
        extensibilitySuggestion=build_extensibility_suggestion(title, scenes),
    )


def normalize_text(text: str) -> str:
    return re.sub(r"\r\n?", "\n", text).strip()


def infer_title(text: str) -> str:
    for line in text.splitlines():
        candidate = line.strip().strip("#：: ")
        if not candidate:
            continue
        title_match = re.match(r"^(?:剧名|标题|片名|项目名)\s*[：:]\s*(.+)$", candidate)
        if title_match:
            candidate = title_match.group(1).strip()
            if not candidate:
                continue
        if len(candidate) <= 40:
            return candidate
        return candidate[:40] + "..."
    return "未命名剧本"


def split_script_scenes(text: str) -> list[SceneBlock]:
    scene_heading = re.compile(
        r"(?im)^\s*((?:scene|shot)\s*\d+[\w\-、.\s]*|(?:第\s*[一二三四五六七八九十百千万0-9]+\s*[场幕段集节][^\n]*)|(?:场景|分镜|镜头)\s*[一二三四五六七八九十百千万0-9]+[^\n]*)$"
    )
    matches = list(scene_heading.finditer(text))
    scenes: list[SceneBlock] = []

    if matches:
        for index, match in enumerate(matches):
            start = match.end()
            end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
            title = match.group(1).strip()
            body = text[start:end].strip()
            scenes.append(SceneBlock(title=title, text=body or title))
    else:
        chunks = [chunk.strip() for chunk in re.split(r"\n\s*\n+", text) if chunk.strip()]
        if len(chunks) <= 1:
            chunks = chunk_by_length(text, 520)
        for index, chunk in enumerate(chunks, start=1):
            scenes.append(SceneBlock(title=infer_chunk_title(chunk, index), text=chunk))

    return scenes[:80] or [SceneBlock(title="场景1", text=text)]


def chunk_by_length(text: str, max_len: int) -> list[str]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    chunks: list[str] = []
    current: list[str] = []
    current_len = 0
    for line in lines:
        if current and current_len + len(line) > max_len:
            chunks.append("\n".join(current))
            current = []
            current_len = 0
        current.append(line)
        current_len += len(line)
    if current:
        chunks.append("\n".join(current))
    return chunks or [text]


def infer_chunk_title(chunk: str, index: int) -> str:
    first = next((line.strip() for line in chunk.splitlines() if line.strip()), "")
    if len(first) > 24:
        first = first[:24] + "..."
    return f"场景{index}：{first or '未命名段落'}"


def summarize(text: str, limit: int = 120) -> str:
    compact = re.sub(r"\s+", " ", text).strip()
    if not compact:
        return "原文未提供明确内容。"
    return compact if len(compact) <= limit else compact[:limit] + "..."


def infer_character_names(text: str) -> list[str]:
    candidates: list[str] = []
    for match in re.finditer(r"(?m)^\s*([^\s：:，。！？（）()【】《》]{1,8})\s*[：:]", text):
        name = match.group(1).strip()
        if name and not re.search(r"(旁白|画面|场景|镜头|音效|字幕|时间|地点)", name):
            candidates.append(name)

    for match in re.finditer(r"(男主|女主|母亲|父亲|师父|徒弟|皇帝|王爷|公主|老板|助理|医生|警察|少年|少女|老人|女子|男人)", text):
        candidates.append(match.group(1))

    return dedupe(candidates)[:24]


def infer_visual_symbols(text: str) -> list[str]:
    keywords = ["玉佩", "戒指", "信", "手机", "照片", "酒杯", "钥匙", "合同", "刀", "灯", "门", "镜子", "血", "雨", "火"]
    return [keyword for keyword in keywords if keyword in text]


def dedupe(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        item = item.strip()
        if not item or item in seen:
            continue
        seen.add(item)
        result.append(item)
    return result


def build_overall_analysis(text: str, scenes: list[SceneBlock]) -> str:
    first_scene = summarize(scenes[0].text if scenes else text, 90)
    last_scene = summarize(scenes[-1].text if scenes else text, 90)
    return (
        f"剧本共拆出 {len(scenes)} 个场景/段落。开篇重点落在“{first_scene}”，承担快速交代人物处境、冲突入口或情绪钩子的作用；"
        f"结尾落在“{last_scene}”，形成段落收束、悬念延续或情绪停顿。整体分析严格依据原文可见信息，不补写原文没有的剧情。"
    )


def build_scene_analysis(index: int, scene: SceneBlock, total: int) -> SceneAnalysis:
    text = scene.text
    characters = infer_character_names(text)
    action_density = "动作/镜头信息较密集" if re.search(r"(推|拉|摇|移|切|看|走|跑|转身|低头|抬头|哭|笑|拿|放)", text) else "动作/镜头信息偏克制"
    return SceneAnalysis(
        sceneId=f"{index:02d}/{total:02d} {scene.title}",
        duration=infer_duration(text),
        sceneCoreFunction=f"本场核心依据原文“{summarize(text, 80)}”展开，主要承担剧情推进、人物状态呈现或冲突递进功能。",
        sceneSetting=infer_location(text),
        characterInScene="、".join(characters) if characters else "原文未明确标出角色名，需结合台词署名或上下文继续确认。",
        shotInherit="首帧应继承上一场的情绪余温与空间关系；若为首场，则以原文开头信息建立人物、环境和冲突入口。",
        visualContentAnalysis=f"{action_density}。画面拆解应优先保留原文出现的动作、地点、道具和情绪词，避免新增未写明的视觉元素。",
        dialogueAnalysis=f"本场检测到约 {count_dialogue_lines(text)} 条台词/旁白线索；台词分析应围绕原文语气、潜台词、人物态度变化和剧情铺垫展开。",
        endingBeatAnalysis="段落落点应承接本场最后一句/最后一个动作，保留情绪停顿、信息差或下一场转场钩子。",
    )


def infer_location(text: str) -> str:
    for pattern in [
        r"(?:地点|场景|环境)\s*[：:]\s*([^\n]{1,80})",
        r"(内景|外景|室内|室外|街道|房间|客厅|卧室|办公室|医院|学校|宫殿|山林|河边|船上|酒楼|城门)[^\n，。；;]{0,40}",
    ]:
        match = re.search(pattern, text)
        if match:
            return f"原文地点/环境线索：{match.group(0).strip()}"
    return "原文未明确地点；建议按原文动作和台词氛围推断，不额外编造具体场景。"


def infer_duration(text: str) -> str:
    match = re.search(r"(\d+\s*(?:秒|s|S|分钟|min))", text)
    if match:
        return match.group(1).replace(" ", "")
    line_count = len([line for line in text.splitlines() if line.strip()])
    seconds = max(4, min(45, line_count * 4))
    return f"约{seconds}秒（按文本长度估算）"


def count_dialogue_lines(text: str) -> int:
    return len(re.findall(r"(?m)^\s*[^：:\n]{1,12}\s*[：:]", text))


def build_character_analysis(names: list[str]) -> str:
    if not names:
        return "原文未稳定识别出角色署名。建议在剧本中使用“角色名：台词”格式，便于缓存统一角色肖像和人物关系。"
    return f"识别到的人物包括：{'、'.join(names)}。角色形象与关系分析需以台词、动作、互称和冲突位置为准，并为后续角色图生成保持统一设定。"


def build_rhythm_analysis(scenes: list[SceneBlock]) -> str:
    lengths = [len(scene.text) for scene in scenes]
    if not lengths:
        return "原文不足，暂无法判断节奏。"
    short_count = sum(1 for length in lengths if length < 180)
    long_count = sum(1 for length in lengths if length > 520)
    return f"当前分段中短场 {short_count} 个、信息量较大的长场 {long_count} 个。建议短场负责反应、钩子和转场，长场承载关系变化与信息释放。"


def build_foreshadow_analysis(text: str) -> str:
    cues = [word for word in ["秘密", "约定", "三年", "真相", "信物", "刀", "玉佩", "误会", "身份", "合同"] if word in text]
    if not cues:
        return "原文未检测到高频伏笔关键词；可从重复出现的道具、异常台词、人物隐瞒信息中继续标注伏笔。"
    return f"检测到可能承担伏笔作用的原文线索：{'、'.join(cues)}。这些线索可用于后续反转、身份揭示或情绪回收。"


def build_audio_design(text: str) -> str:
    has_narration = bool(re.search(r"(旁白|画外音|OS|VO)", text, re.IGNORECASE))
    has_sfx = bool(re.search(r"(音效|BGM|音乐|脚步|风声|雨声|敲门|铃声)", text, re.IGNORECASE))
    return f"听觉叙事依据原文处理：旁白/画外音线索{'存在' if has_narration else '未明确'}，环境音/音效线索{'存在' if has_sfx else '未明确'}。配音节点应优先读取角色台词。"


def build_visual_symbol_analysis(symbols: list[str]) -> str:
    if not symbols:
        return "原文未检测到典型视觉符号。后续可标记反复出现的道具、天气、光影、颜色作为视觉母题。"
    return f"原文出现的可复用视觉符号：{'、'.join(symbols)}。解读时只围绕其在原文中的出现语境、人物关系和情绪落点展开。"


def build_extensibility_suggestion(title: str, scenes: list[SceneBlock]) -> str:
    return f"《{title}》后续可按已拆出的 {len(scenes)} 个段落继续扩展：保留既有人物动机和冲突链，新增剧情必须从原文已有关系、道具或信息差延展。"
