import type { UpstreamNodePayload } from './workflowData';

export interface ComposeTimelineSegment {
  index: number;
  videoUrl?: string;
  imageUrl?: string;
  audioUrl?: string;
  keepVideoAudio?: boolean;
  text?: string;
  startSeconds: number;
  durationSeconds: number;
}

export interface ComposeProjectManifest {
  schema: 'suifeng-short-drama-compose-manifest-v1';
  generatedAt: string;
  recommendedOutput: {
    format: 'mp4';
    aspectRatio: string;
    fps: number;
    resolution: string;
  };
  assets: {
    videos: string[];
    audios: string[];
    images: string[];
    texts: string[];
    projectSettings: string[];
  };
  timeline: ComposeTimelineSegment[];
  ffmpegPlan: string[];
}

export function buildComposeProjectManifest(
  payload: UpstreamNodePayload,
  options: { aspectRatio?: string; resolution?: string; fps?: number } = {}
): ComposeProjectManifest {
  const generatedAt = new Date().toISOString();
  const segmentCount = Math.max(payload.videos.length, payload.images.length, payload.audios.length, 1);
  const defaultDuration = 4;
  const timeline: ComposeTimelineSegment[] = Array.from({ length: segmentCount }).map((_, index) => ({
    index: index + 1,
    videoUrl: payload.videos[index],
    imageUrl: payload.images[index],
    audioUrl: payload.audios[index],
    text: payload.dialogues[index] ?? payload.texts[index],
    startSeconds: index * defaultDuration,
    durationSeconds: defaultDuration,
  }));

  return {
    schema: 'suifeng-short-drama-compose-manifest-v1',
    generatedAt,
    recommendedOutput: {
      format: 'mp4',
      aspectRatio: options.aspectRatio ?? '9:16',
      fps: options.fps ?? 30,
      resolution: options.resolution ?? '1080x1920',
    },
    assets: {
      videos: payload.videos,
      audios: payload.audios,
      images: payload.images,
      texts: payload.texts,
      projectSettings: payload.projectSettings,
    },
    timeline,
    ffmpegPlan: buildFfmpegPlan(timeline),
  };
}

export function downloadComposeManifest(manifest: ComposeProjectManifest, filename = 'short-drama-compose-manifest.json'): void {
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadComposePreviewHtml(
  manifest: ComposeProjectManifest,
  filename = 'short-drama-preview.html'
): void {
  const blob = new Blob([buildComposePreviewHtml(manifest)], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildComposePreviewHtml(manifest: ComposeProjectManifest): string {
  const safeManifestJson = JSON.stringify(manifest).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>短剧成片预览</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, "Microsoft YaHei", system-ui, sans-serif; background: #07090f; color: #f8fafc; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; grid-template-columns: minmax(320px, 420px) 1fr; background: radial-gradient(circle at top, #15213a 0, #07090f 48%); }
    aside { border-right: 1px solid rgba(255,255,255,.1); padding: 24px; background: rgba(3,7,18,.72); backdrop-filter: blur(20px); overflow: auto; }
    main { display: grid; place-items: center; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .muted { color: #94a3b8; font-size: 13px; line-height: 1.6; }
    .player { width: min(420px, 88vw); aspect-ratio: 9 / 16; border: 1px solid rgba(255,255,255,.14); border-radius: 28px; overflow: hidden; background: #020617; box-shadow: 0 30px 80px rgba(0,0,0,.45); position: relative; }
    .stage { position: absolute; inset: 0; display: grid; place-items: center; background: #020617; }
    .stage img, .stage video { width: 100%; height: 100%; object-fit: contain; background: #020617; }
    .caption { position: absolute; left: 18px; right: 18px; bottom: 18px; padding: 12px 14px; border-radius: 16px; background: rgba(0,0,0,.62); color: #fff; font-size: 14px; line-height: 1.55; text-shadow: 0 1px 4px rgba(0,0,0,.8); }
    .controls { display: flex; gap: 10px; margin-top: 18px; justify-content: center; }
    button { border: 1px solid rgba(255,255,255,.14); background: rgba(59,130,246,.16); color: #bfdbfe; padding: 10px 14px; border-radius: 999px; cursor: pointer; }
    button:hover { background: rgba(59,130,246,.25); }
    .segment { width: 100%; margin-top: 10px; padding: 12px; border: 1px solid rgba(255,255,255,.1); border-radius: 16px; background: rgba(15,23,42,.68); color: #cbd5e1; text-align: left; }
    .segment.active { border-color: rgba(59,130,246,.8); background: rgba(59,130,246,.16); color: #fff; }
    .pill { display: inline-flex; margin: 10px 6px 0 0; padding: 5px 9px; border-radius: 999px; background: rgba(255,255,255,.08); color: #cbd5e1; font-size: 12px; }
    @media (max-width: 840px) { body { grid-template-columns: 1fr; } aside { border-right: 0; border-bottom: 1px solid rgba(255,255,255,.1); max-height: 42vh; } }
  </style>
</head>
<body>
  <aside>
    <h1>短剧成片预览</h1>
    <div class="muted">这是由素材合成导出节点生成的离线预览页。需要正式成片时，可回到合成导出节点点击“导出 MP4”，后端会调用本机 FFmpeg 合成视频。</div>
    <div id="meta"></div>
    <div id="segments"></div>
  </aside>
  <main>
    <div>
      <div class="player">
        <div class="stage" id="stage"></div>
        <div class="caption" id="caption"></div>
      </div>
      <div class="controls">
        <button id="prev">上一段</button>
        <button id="play">播放</button>
        <button id="next">下一段</button>
      </div>
    </div>
  </main>
  <script>
    const manifest = ${safeManifestJson};
    let index = 0;
    let timer = null;
    const stage = document.getElementById('stage');
    const caption = document.getElementById('caption');
    const segments = document.getElementById('segments');
    const meta = document.getElementById('meta');
    meta.innerHTML = [
      '<span class="pill">' + manifest.recommendedOutput.aspectRatio + '</span>',
      '<span class="pill">' + manifest.recommendedOutput.resolution + '</span>',
      '<span class="pill">' + manifest.recommendedOutput.fps + ' FPS</span>'
    ].join('');
    function renderSegments() {
      segments.innerHTML = manifest.timeline.map((item, itemIndex) => (
        '<button class="segment ' + (itemIndex === index ? 'active' : '') + '" data-index="' + itemIndex + '">' +
        '<strong>片段 ' + item.index + '</strong><br />' +
        '<span class="muted">' + (item.text || '无字幕/台词') + '</span>' +
        '</button>'
      )).join('');
      segments.querySelectorAll('.segment').forEach((button) => {
        button.onclick = () => { index = Number(button.dataset.index || 0); render(); };
      });
    }
    function render() {
      const item = manifest.timeline[index] || manifest.timeline[0];
      stage.innerHTML = '';
      caption.textContent = item?.text || '';
      if (!item) {
        stage.innerHTML = '<div class="muted">暂无可预览素材</div>';
        renderSegments();
        return;
      }
      if (item.videoUrl) {
        const video = document.createElement('video');
        video.src = item.videoUrl;
        video.controls = true;
        video.autoplay = true;
        video.muted = false;
        stage.appendChild(video);
      } else if (item.imageUrl) {
        const img = document.createElement('img');
        img.src = item.imageUrl;
        stage.appendChild(img);
      } else {
        stage.innerHTML = '<div class="muted">该片段暂无视频/图片素材</div>';
      }
      renderSegments();
    }
    function stop() {
      if (timer) window.clearTimeout(timer);
      timer = null;
      document.getElementById('play').textContent = '播放';
    }
    function play() {
      stop();
      document.getElementById('play').textContent = '停止';
      const tick = () => {
        render();
        const item = manifest.timeline[index];
        index = (index + 1) % Math.max(1, manifest.timeline.length);
        timer = window.setTimeout(tick, Math.max(1, item?.durationSeconds || 4) * 1000);
      };
      tick();
    }
    document.getElementById('prev').onclick = () => { stop(); index = (index - 1 + manifest.timeline.length) % Math.max(1, manifest.timeline.length); render(); };
    document.getElementById('next').onclick = () => { stop(); index = (index + 1) % Math.max(1, manifest.timeline.length); render(); };
    document.getElementById('play').onclick = () => timer ? stop() : play();
    render();
  </script>
</body>
</html>`;
}

function buildFfmpegPlan(timeline: ComposeTimelineSegment[]): string[] {
  if (timeline.length === 0) {
    return ['暂无素材，无法生成 FFmpeg 合成计划。'];
  }
  return [
    '1. 将 timeline 中的视频/图片按 index 排序。',
    '2. 图片片段按 durationSeconds 转成视频片段。',
    '3. 将所有视频片段统一到 recommendedOutput.resolution / fps / aspectRatio。',
    '4. 按 startSeconds 拼接视频轨。',
    '5. 将 audioUrl 按 index 对齐到对应片段；无音频片段自动补静音轨。',
    '6. 输出 recommendedOutput.format 文件。',
  ];
}
