from __future__ import annotations

import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.app.api.script_analysis import ScriptAnalysisRequest, analyze_script
from backend.app.api.script_assets import ScriptAssetsRequest, extract_script_assets


SAMPLE_SCRIPT = """
剧名：逆袭归来

场景1：高级办公室
林夏：三年前你们夺走的一切，今天我会一点一点拿回来。
顾沉站在落地窗前，递出一枚旧玉佩。

场景2：河边夜色
顾沉：跟我走，真相不在这里。
小舟停在岸边，远处传来脚步声。
"""

GARBLED_MARKERS = ("�", "娌", "缂", "鍥", "鑺", "褰", "妯", "涓", "瑙", "銆", "俙", "€")


def assert_no_garbled_text(value: object, path: str = "root") -> None:
    if isinstance(value, str):
        for marker in GARBLED_MARKERS:
            if marker in value:
                raise AssertionError(f"garbled marker {marker!r} found at {path}: {value[:120]}")
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            assert_no_garbled_text(item, f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            assert_no_garbled_text(item, f"{path}.{key}")
        return


def main() -> int:
    analysis = analyze_script(ScriptAnalysisRequest(scriptText=SAMPLE_SCRIPT))
    analysis_data = analysis.model_dump()
    required_analysis_fields = {
        "scriptTitle",
        "overallNarrativeAnalysis",
        "sceneListAnalysis",
        "characterImageAnalysis",
        "rhythmDesignAnalysis",
        "foreshadowLayout",
        "audioDesign",
        "visualSymbol",
        "extensibilitySuggestion",
    }
    missing_analysis = required_analysis_fields - set(analysis_data)
    if missing_analysis:
        raise AssertionError(f"script analysis missing fields: {sorted(missing_analysis)}")
    if len(analysis.sceneListAnalysis) < 2:
        raise AssertionError(f"expected at least 2 scenes, got {len(analysis.sceneListAnalysis)}")
    if analysis.scriptTitle != "逆袭归来":
        raise AssertionError(f"expected normalized title, got {analysis.scriptTitle!r}")
    assert_no_garbled_text(analysis_data, "analysis")

    assets = extract_script_assets(ScriptAssetsRequest(scriptText=SAMPLE_SCRIPT))
    assets_data = assets.model_dump()
    asset_list = assets_data.get("assetsList")
    if not isinstance(asset_list, list) or not asset_list:
        raise AssertionError(f"expected non-empty assetsList, got {assets_data}")
    asset_types = {item.get("type") for item in asset_list if isinstance(item, dict)}
    expected_types = {"role", "scene", "tool"}
    if not expected_types.issubset(asset_types):
        raise AssertionError(f"expected role/scene/tool assets, got types={sorted(asset_types)} assets={asset_list}")
    for index, item in enumerate(asset_list):
        if not isinstance(item, dict):
            raise AssertionError(f"asset[{index}] is not dict: {item!r}")
        for field in ("name", "desc", "prompt", "type"):
            if not isinstance(item.get(field), str) or not item[field].strip():
                raise AssertionError(f"asset[{index}] missing non-empty {field}: {item}")
        if item["type"] == "role":
            if not (item["desc"].startswith("男性，") or item["desc"].startswith("女性，")):
                raise AssertionError(f"role desc must start with gender marker: {item}")
            if not (
                item["prompt"].startswith("a young man,")
                or item["prompt"].startswith("a young woman,")
                or item["prompt"].startswith("a person,")
            ):
                raise AssertionError(f"role prompt must start with English gender phrase: {item}")
    assert_no_garbled_text(assets_data, "assets")

    print("Backend script skills check")
    print(f"[OK] script_analysis scenes={len(analysis.sceneListAnalysis)}")
    print(f"[OK] script_assets assets={len(asset_list)} types={sorted(asset_types)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
