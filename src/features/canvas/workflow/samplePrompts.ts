import { CANVAS_NODE_TYPES, type CanvasNode } from '@/features/canvas/domain/canvasNodes';

export function getSamplePromptForNode(node: CanvasNode): string {
  const displayName = typeof node.data.displayName === 'string' ? node.data.displayName : '';
  if (displayName.includes('小说剧本')) {
    return '现代都市短剧：女主林夏被继母和妹妹陷害，被迫离开家族。三年后她以顶级设计师身份回归，遇到一直暗中帮助她的男主顾沉。请改写成节奏强、反转多、适合短视频的短剧分镜。';
  }
  if (displayName.includes('角色设定')) {
    return '女主林夏，24岁，清冷坚韧，长发，五官精致，白色衬衫配黑色西装外套，都市精英气质，眼神坚定。生成统一角色肖像，写实短剧风格。';
  }
  if (displayName.includes('文生分镜')) {
    return '都市夜景，高级写字楼大厅，女主林夏穿白衬衫黑西装从旋转门走入，镜头低角度推进，灯光冷峻，电影感，短剧分镜画面。';
  }
  if (displayName.includes('图生视频')) {
    return '女主缓慢向前走，镜头轻微推近，发丝和衣角自然摆动，背景灯光有轻微闪烁，情绪克制但有压迫感。';
  }
  if (displayName.includes('AI配音')) {
    return '林夏：三年前你们夺走的一切，今天我会一点一点拿回来。';
  }

  switch (node.type) {
    case CANVAS_NODE_TYPES.textGen:
      return '请生成一段适合短剧的剧情分镜脚本。';
    case CANVAS_NODE_TYPES.imageEdit:
      return '写实短剧风格，电影感光影，人物清晰，画面精致。';
    case CANVAS_NODE_TYPES.videoGen:
      return '镜头缓慢推进，人物自然动作，短剧动态片段。';
    case CANVAS_NODE_TYPES.audioGen:
      return '请生成自然、有情绪的角色台词配音。';
    default:
      return '';
  }
}

