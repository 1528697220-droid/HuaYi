import { useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import { ChevronDown, Mic2, Upload, Volume2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCanvasStore } from '@/stores/canvasStore';
import type { ImageEditNodeData } from '../../domain/canvasNodes';
import { readFileAsDataUrl, resolveImageDisplayUrl } from '../../application/imageData';
import { resolveErrorContent, showErrorDialog } from '../../application/errorDialog';

const QWEN_TTS_CUSTOM_VOICE_PRESETS: Array<{
  id: string;
  name: string;
  description: string;
  previewUrl: string;
}> = [];

interface Props {
  id: string;
  data: Partial<ImageEditNodeData>;
  showVoiceMenu: boolean;
  onToggle: () => void;
  onClose: () => void;
}

export function ImageVoiceMenu({ id, data, showVoiceMenu, onToggle, onClose }: Props) {
  const { t } = useTranslation();
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const voicePreviewRef = useRef<HTMLAudioElement>(null);
  const [voicePreviewNotice, setVoicePreviewNotice] = useState<string | null>(null);
  const updateNodeData = useCanvasStore(s => s.updateNodeData);
  const source = data.voiceUrl || (typeof data.voicePresetPreviewUrl === 'string' ? data.voicePresetPreviewUrl : '');
  const startVoicePreview = (event: MouseEvent | string) => {
    const audio = voicePreviewRef.current;
    const src = typeof event === 'string' ? event : source;
    if (!audio || !src) return;
    const resolved = new URL(resolveImageDisplayUrl(src), window.location.href).href;
    if (audio.src !== resolved) audio.src = resolved;
    setVoicePreviewNotice(null);
    void audio.play().catch(error => {
      if (error.name !== 'AbortError') setVoicePreviewNotice('试听失败，请检查音频文件是否存在或格式是否为 mp3');
    });
  };
  const stopVoicePreview = () => {
    const audio = voicePreviewRef.current;
    if (audio) { audio.pause(); audio.currentTime = 0; }
  };
  const handleVoiceFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = Array.from(event.target.files ?? []).find((item) => item.type.startsWith('audio/'));
    event.target.value = '';
    if (!file) {
      return;
    }

    try {
      const voiceUrl = await readFileAsDataUrl(file);
      updateNodeData(id, {
        voiceUrl,
        voiceFileName: file.name,
        voiceMimeType: file.type || 'audio/*',
        voiceFileSize: file.size,
        voicePresetProvider: null,
        voicePresetId: null,
        voicePresetName: null,
      });
      onClose();
    } catch (uploadError) {
      const errorMessage = resolveErrorContent(uploadError, '音色文件读取失败').message;
      void showErrorDialog(errorMessage, t('common.error'));
    }
  };

  const bindVoicePreset = (preset: (typeof QWEN_TTS_CUSTOM_VOICE_PRESETS)[number]) => {
    updateNodeData(id, {
      voiceUrl: null,
      voiceFileName: null,
      voiceMimeType: null,
      voiceFileSize: null,
      voicePresetProvider: 'Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice',
      voicePresetId: preset.id,
      voicePresetName: preset.name,
      voicePresetPreviewUrl: preset.previewUrl,
    });
    onClose();
  };


  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium transition-colors ${
          data.voiceUrl || data.voicePresetId || showVoiceMenu
            ? 'bg-[rgba(50,101,188,0.18)] text-white'
            : 'text-white/58 hover:bg-white/[0.07] hover:text-white'
        }`}
        title={
          data.voiceFileName
            ? `已绑定上传音色：${data.voiceFileName}`
            : data.voicePresetName
              ? `已绑定内置音色：${data.voicePresetName}`
              : '绑定角色音色'
        }
        onClick={onToggle}
        onMouseEnter={startVoicePreview}
        onMouseLeave={stopVoicePreview}
      >
        <Mic2 className="h-4 w-4" color="#3265bc" />
        {data.voiceUrl || data.voicePresetId ? '已绑音色' : '音色'}
        <ChevronDown className={`h-2.5 w-2.5 transition-transform ${showVoiceMenu ? 'rotate-180' : ''}`} />
      </button>
      {showVoiceMenu ? (
        <div className="absolute left-0 top-full mt-1.5 w-[250px] overflow-hidden rounded-xl border border-[rgba(50,101,188,0.36)] bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]">
          <div className="border-b border-white/10 px-1.5 pb-1.5 text-[10px] font-semibold text-white/78">
            绑定人物音色
          </div>
          {data.voiceUrl ? (
            <div
              className="mt-1 flex w-full items-center gap-1.5 rounded-lg border border-[rgba(50,101,188,0.22)] bg-[rgba(50,101,188,0.10)] px-1.5 py-1.5 text-left"
              title="鼠标悬停试听，移开停止"
              onMouseEnter={startVoicePreview}
              onMouseLeave={stopVoicePreview}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                <Mic2 className="h-3.5 w-3.5" color="#3265bc" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[10px] font-semibold text-white/92">
                  已上传：{data.voiceFileName || '音色文件'}
                </span>
                <span className="mt-0.5 block text-[9px] leading-3 text-white/50">悬停自动试听，移开停止</span>
              </span>
            </div>
          ) : null}
          <button
            type="button"
            className="mt-1 flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[10px] font-semibold text-white/90 transition-colors hover:bg-[rgba(50,101,188,0.18)]"
            onClick={() => voiceInputRef.current?.click()}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
              <Upload className="h-3.5 w-3.5" color="#3265bc" />
            </span>
            上传音色文件
          </button>
          {QWEN_TTS_CUSTOM_VOICE_PRESETS.length > 0 ? (
            <>
              <div className="my-1 border-t border-white/10" />
              <div className="px-1.5 pb-1 text-[9px] text-white/45">Qwen3-TTS CustomVoice 内置音色</div>
              <div className="ui-scrollbar max-h-[220px] overflow-y-auto">
                {QWEN_TTS_CUSTOM_VOICE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`flex w-full items-start gap-1.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-[rgba(50,101,188,0.18)] ${
                      data.voicePresetId === preset.id ? 'bg-[rgba(50,101,188,0.14)]' : ''
                    }`}
                    onClick={() => bindVoicePreset(preset)}
                    onMouseEnter={() => startVoicePreview(preset.previewUrl)}
                    onMouseLeave={stopVoicePreview}
                    title="悬停试听；如不能播放，请检查 mp3 是否在 public/voices 目录"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                      <Mic2 className="h-3.5 w-3.5" color="#3265bc" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[10px] font-semibold text-white/92">{preset.name}</span>
                      <span className="mt-0.5 block text-[9px] leading-3 text-white/55">{preset.description}</span>
                      <span className="mt-0.5 block text-[9px] leading-3 text-white/38">悬停试听 /voices/{preset.id}.mp3</span>
                    </span>
                    <Volume2 className="mt-1 h-3 w-3 shrink-0 text-blue-200/70" />
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {voicePreviewNotice ? (
            <div className="mt-1 rounded-lg border border-[rgba(148,163,184,0.24)] bg-white/[0.045] px-2 py-1 text-[9px] leading-4 text-white/52">
              {voicePreviewNotice}
            </div>
          ) : null}
        </div>
      ) : null}
      <input
        ref={voiceInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onClick={(event) => event.stopPropagation()}
        onChange={handleVoiceFileChange}
      />
      <audio
        ref={voicePreviewRef}
        src={source ? resolveImageDisplayUrl(source) : undefined}
        preload="metadata"
        className="hidden"
      />
    </div>
  );
}
