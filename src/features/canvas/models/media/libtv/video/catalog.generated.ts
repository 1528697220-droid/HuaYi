// 由 LibTV CLI `model search -t video` + `model <name>` 的 schema 自动生成，勿手改。
// 重新生成：见 libtv provider 目录下说明；参数全部来自官方 schema，不做推断。
// 手工后处理（2026-12-11）：产品决定不用 adaptive，比例列表去掉 adaptive、默认 16:9。
import type { VideoModelDefinition } from '../../../types';

export const libtvVideoModels: VideoModelDefinition[] = [
  {
    "id": "libtv/star-video2.5-flash",
    "providerModelIds": [
      "star-video2.5-flash"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.5 Flash",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      },
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5,
      "maxAudios": 5
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "duration_auto", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.5 Flash",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video",
        "audio2video",
        "videoEdit2video",
        "videoExtend2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2.5-flash",
      modeLabel: "Seedance 2.5 Flash · LibTV",
    }),
  },
  {
    "id": "libtv/star-video2.5",
    "providerModelIds": [
      "star-video2.5"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "4k",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      },
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      },
      {
        "value": "4k",
        "label": "4k"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 30,
      "maxVideos": 10,
      "maxAudios": 10
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "duration_auto", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.5",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video",
        "audio2video",
        "videoEdit2video",
        "videoExtend2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2.5",
      modeLabel: "Seedance 2.5 · LibTV",
    }),
  },
  {
    "id": "libtv/happywan",
    "providerModelIds": [
      "happywan"
    ],
    "mediaType": "video",
    "displayName": "HappyWan",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "8min",
    "expectedDurationMs": 480000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 2,
    "maxDurationSeconds": 45,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 50,
      "maxVideos": 10,
      "maxAudios": 10
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "duration_auto", "enableSound", "count"],
      "libtv_model_name": "HappyWan",
      "libtv_mode_types": [
        "frames2video",
        "mixed2video",
        "videoExtend2video",
        "videoEdit2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/happywan",
      modeLabel: "HappyWan · LibTV",
    }),
  },
  {
    "id": "libtv/happywan-prime",
    "providerModelIds": [
      "happywan-prime"
    ],
    "mediaType": "video",
    "displayName": "HappyWan-Prime",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "5min",
    "expectedDurationMs": 300000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 2,
    "maxDurationSeconds": 45,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 50,
      "maxVideos": 10,
      "maxAudios": 10
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "duration_auto", "enableSound", "count"],
      "libtv_model_name": "HappyWan-Prime",
      "libtv_mode_types": [
        "frames2video",
        "mixed2video",
        "videoExtend2video",
        "videoEdit2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/happywan-prime",
      modeLabel: "HappyWan-Prime · LibTV",
    }),
  },
  {
    "id": "libtv/magi-2",
    "providerModelIds": [
      "magi-2"
    ],
    "mediaType": "video",
    "displayName": "MAGI-2",
    "providerId": "libtv",
    "description": "LibTV 云端 · 文生视频 · 全能参考",
    "eta": "5min",
    "expectedDurationMs": 300000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "1080p",
        "label": "1080p"
      }
    ],
    "capabilities": [
      "文生视频",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "text_to_video",
        "label": "文生视频"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5,
      "maxAudios": 5
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "MAGI-2",
      "libtv_mode_types": [
        "text2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/magi-2",
      modeLabel: "MAGI-2 · LibTV",
    }),
  },
  {
    "id": "libtv/star-video2.5-draft",
    "providerModelIds": [
      "star-video2.5-draft"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.5（样片模式）",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "480p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 30,
      "maxVideos": 10,
      "maxAudios": 10
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "duration_auto", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.5（样片模式）",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video",
        "audio2video",
        "videoEdit2video",
        "videoExtend2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2.5-draft",
      modeLabel: "Seedance 2.5（样片模式） · LibTV",
    }),
  },
  {
    "id": "libtv/star-video2",
    "providerModelIds": [
      "star-video2"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.0 VIP",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "4k",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      },
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      },
      {
        "value": "4k",
        "label": "4k"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9,
      "maxVideos": 3,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.0 VIP",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2",
      modeLabel: "Seedance 2.0 VIP · LibTV",
    }),
  },
  {
    "id": "libtv/wanx3.0",
    "providerModelIds": [
      "wanx3.0"
    ],
    "mediaType": "video",
    "displayName": "Wan 3.0",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 全能参考",
    "eta": "4min",
    "expectedDurationMs": 240000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 2,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5,
      "maxAudios": 5
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Wan 3.0",
      "libtv_mode_types": [
        "frames2video",
        "mixed2video",
        "videoExtend2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanx3.0",
      modeLabel: "Wan 3.0 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v4",
    "providerModelIds": [
      "kling-v4"
    ],
    "mediaType": "video",
    "displayName": "Kling 4.0",
    "providerId": "libtv",
    "description": "LibTV 云端 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "4k",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      },
      {
        "value": "4k",
        "label": "4k"
      }
    ],
    "capabilities": [
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Kling 4.0",
      "libtv_mode_types": [
        "multiFrame2video",
        "mixed2video",
        "videoEdit2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v4",
      modeLabel: "Kling 4.0 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v4-flash",
    "providerModelIds": [
      "kling-v4-flash"
    ],
    "mediaType": "video",
    "displayName": "Kling 4.0 Flash",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 20,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Kling 4.0 Flash",
      "libtv_mode_types": [
        "singleImage2video",
        "mixed2video",
        "videoEdit2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v4-flash",
      modeLabel: "Kling 4.0 Flash · LibTV",
    }),
  },
  {
    "id": "libtv/MiniMax-Hailuo-H3",
    "providerModelIds": [
      "MiniMax-Hailuo-H3"
    ],
    "mediaType": "video",
    "displayName": "Minimax H3",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "2K",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "768P",
        "label": "768P"
      },
      {
        "value": "2K",
        "label": "2K"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 5,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9,
      "maxVideos": 3,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Minimax H3",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/MiniMax-Hailuo-H3",
      modeLabel: "Minimax H3 · LibTV",
    }),
  },
  {
    "id": "libtv/minimax-h3-hs",
    "providerModelIds": [
      "minimax-h3-hs"
    ],
    "mediaType": "video",
    "displayName": "H3-Highspeed",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考",
    "eta": "30s",
    "expectedDurationMs": 30000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "768P",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "768P",
        "label": "768P"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9,
      "maxVideos": 3,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "H3-Highspeed",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/minimax-h3-hs",
      modeLabel: "H3-Highspeed · LibTV",
    }),
  },
  {
    "id": "libtv/star-video2-fast",
    "providerModelIds": [
      "star-video2-fast"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.0 Fast VIP",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      },
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9,
      "maxVideos": 3,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.0 Fast VIP",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2-fast",
      modeLabel: "Seedance 2.0 Fast VIP · LibTV",
    }),
  },
  {
    "id": "libtv/wanx3.0-prime",
    "providerModelIds": [
      "wanx3.0-prime"
    ],
    "mediaType": "video",
    "displayName": "Wan 3.0 Prime",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "1min",
    "expectedDurationMs": 60000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 2,
    "maxDurationSeconds": 30,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 10,
      "maxVideos": 5,
      "maxAudios": 5
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Wan 3.0 Prime",
      "libtv_mode_types": [
        "frames2video",
        "mixed2video",
        "videoExtend2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanx3.0-prime",
      modeLabel: "Wan 3.0 Prime · LibTV",
    }),
  },
  {
    "id": "libtv/vidu-q4",
    "providerModelIds": [
      "vidu-q4"
    ],
    "mediaType": "video",
    "displayName": "Vidu Q4 Preview",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "4k",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "540p",
        "label": "540p"
      },
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      },
      {
        "value": "2k",
        "label": "2k"
      },
      {
        "value": "4k",
        "label": "4k"
      }
    ],
    "capabilities": [
      "单图生视频",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 8,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 16,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 15,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Vidu Q4 Preview",
      "libtv_mode_types": [
        "singleImage2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/vidu-q4",
      modeLabel: "Vidu Q4 Preview · LibTV",
    }),
  },
  {
    "id": "libtv/MiniMax-Hailuo-H3-Max",
    "providerModelIds": [
      "MiniMax-Hailuo-H3-Max"
    ],
    "mediaType": "video",
    "displayName": "Minimax H3 Max",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "30s",
    "expectedDurationMs": 30000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "768P",
    "aspectRatios": [
      {
        "value": "21:9",
        "label": "21:9"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "768P",
        "label": "768P"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 5,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Minimax H3 Max",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/MiniMax-Hailuo-H3-Max",
      modeLabel: "Minimax H3 Max · LibTV",
    }),
  },
  {
    "id": "libtv/star-video2-mini",
    "providerModelIds": [
      "star-video2-mini"
    ],
    "mediaType": "video",
    "displayName": "Seedance 2.0 Mini",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "21:9",
        "label": "21:9"
      }
    ],
    "resolutions": [
      {
        "value": "480p",
        "label": "480p"
      },
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9,
      "maxVideos": 3,
      "maxAudios": 3
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Seedance 2.0 Mini",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video",
        "image2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/star-video2-mini",
      modeLabel: "Seedance 2.0 Mini · LibTV",
    }),
  },
  {
    "id": "libtv/happy-horse-1.1",
    "providerModelIds": [
      "happy-horse-1.1"
    ],
    "mediaType": "video",
    "displayName": "Happy Horse 1.1",
    "providerId": "libtv",
    "description": "LibTV 云端 · 图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Happy Horse 1.1",
      "libtv_mode_types": [
        "frames2video",
        "videoEdit2video",
        "image2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/happy-horse-1.1",
      modeLabel: "Happy Horse 1.1 · LibTV",
    }),
  },
  {
    "id": "libtv/happy-horse-1",
    "providerModelIds": [
      "happy-horse-1"
    ],
    "mediaType": "video",
    "displayName": "Happy Horse 1.0",
    "providerId": "libtv",
    "description": "LibTV 云端 · 图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 9
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Happy Horse 1.0",
      "libtv_mode_types": [
        "frames2video",
        "videoEdit2video",
        "image2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/happy-horse-1",
      modeLabel: "Happy Horse 1.0 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v3-omni",
    "providerModelIds": [
      "kling-v3-omni"
    ],
    "mediaType": "video",
    "displayName": "Kling O3",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxVideos": 1,
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "duration", "enableSound", "count"],
      "libtv_model_name": "Kling O3",
      "libtv_mode_types": [
        "mixed2video",
        "frames2video",
        "videoEdit2video",
        "audio2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v3-omni",
      modeLabel: "Kling O3 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v3-turbo",
    "providerModelIds": [
      "kling-v3-turbo"
    ],
    "mediaType": "video",
    "displayName": "Kling 3.0 Turbo",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "pro",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      }
    ],
    "resolutions": [
      {
        "value": "std",
        "label": "std"
      },
      {
        "value": "pro",
        "label": "pro"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 3,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Kling 3.0 Turbo",
      "libtv_mode_types": [
        "audio2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v3-turbo",
      modeLabel: "Kling 3.0 Turbo · LibTV",
    }),
  },
  {
    "id": "libtv/kling-video-o3",
    "providerModelIds": [
      "kling-video-o3"
    ],
    "mediaType": "video",
    "displayName": "Kling 3.0",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 5,
    "maxDurationSeconds": 15,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio_auto", "duration", "enableSound", "count"],
      "libtv_model_name": "Kling 3.0",
      "libtv_mode_types": [
        "frames2video",
        "audio2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-video-o3",
      modeLabel: "Kling 3.0 · LibTV",
    }),
  },
  {
    "id": "libtv/wanx2.7-video",
    "providerModelIds": [
      "wanx2.7-video"
    ],
    "mediaType": "video",
    "displayName": "Wan 2.7",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 全能参考",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 2,
    "maxDurationSeconds": 10,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxVideos": 1,
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Wan 2.7",
      "libtv_mode_types": [
        "frames2video",
        "video2video",
        "audio2video",
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanx2.7-video",
      modeLabel: "Wan 2.7 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-video-o1",
    "providerModelIds": [
      "kling-video-o1"
    ],
    "mediaType": "video",
    "displayName": "Kling O1",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "auto",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxVideos": 1,
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Kling O1",
      "libtv_mode_types": [
        "mixed2video",
        "frames2video",
        "videoEdit2video",
        "audio2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-video-o1",
      modeLabel: "Kling O1 · LibTV",
    }),
  },
  {
    "id": "libtv/wanxiang-v2-6",
    "providerModelIds": [
      "wanxiang-v2-6"
    ],
    "mediaType": "video",
    "displayName": "Wan 2.6",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "3:4",
        "label": "3:4"
      }
    ],
    "resolutions": [
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "first_last_frame",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Wan 2.6",
      "libtv_mode_types": [
        "frames2video",
        "video2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanxiang-v2-6",
      modeLabel: "Wan 2.6 · LibTV",
    }),
  },
  {
    "id": "libtv/MiniMax-Hailuo-2.3-Fast",
    "providerModelIds": [
      "MiniMax-Hailuo-2.3-Fast"
    ],
    "mediaType": "video",
    "displayName": "Hailuo 2.3 Fast",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频",
    "eta": "1min",
    "expectedDurationMs": 60000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "768P",
        "label": "768P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 6,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Hailuo 2.3 Fast",
      "libtv_mode_types": [
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/MiniMax-Hailuo-2.3-Fast",
      modeLabel: "Hailuo 2.3 Fast · LibTV",
    }),
  },
  {
    "id": "libtv/MiniMax-Hailuo-2.3",
    "providerModelIds": [
      "MiniMax-Hailuo-2.3"
    ],
    "mediaType": "video",
    "displayName": "Hailuo 2.3",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "768P",
        "label": "768P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 6,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Hailuo 2.3",
      "libtv_mode_types": [
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/MiniMax-Hailuo-2.3",
      modeLabel: "Hailuo 2.3 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v2-6",
    "providerModelIds": [
      "kling-v2-6"
    ],
    "mediaType": "video",
    "displayName": "Kling 2.6",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "duration", "enableSound", "count"],
      "libtv_model_name": "Kling 2.6",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v2-6",
      modeLabel: "Kling 2.6 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v3-motion-control",
    "providerModelIds": [
      "kling-v3-motion-control"
    ],
    "mediaType": "video",
    "displayName": "Kling3.0 动作迁移",
    "providerId": "libtv",
    "description": "LibTV 云端 · 全能参考 · 会员模型",
    "eta": "8min",
    "expectedDurationMs": 480000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxVideos": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["count"],
      "libtv_model_name": "Kling3.0 动作迁移",
      "libtv_mode_types": [
        "mixed2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v3-motion-control",
      modeLabel: "Kling3.0 动作迁移 · LibTV",
    }),
  },
  {
    "id": "libtv/midjourney-video",
    "providerModelIds": [
      "midjourney-video"
    ],
    "mediaType": "video",
    "displayName": "Style Video",
    "providerId": "libtv",
    "description": "LibTV 云端 · 首尾帧 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720P",
    "aspectRatios": [
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "1:2",
        "label": "1:2"
      },
      {
        "value": "2:3",
        "label": "2:3"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      }
    ],
    "capabilities": [
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "first_last_frame",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Style Video",
      "libtv_mode_types": [
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/midjourney-video",
      modeLabel: "Style Video · LibTV",
    }),
  },
  {
    "id": "libtv/MiniMax-Hailuo-o2",
    "providerModelIds": [
      "MiniMax-Hailuo-o2"
    ],
    "mediaType": "video",
    "displayName": "Hailuo 02",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "512P",
        "label": "512P"
      },
      {
        "value": "768P",
        "label": "768P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 6,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Hailuo 02",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/MiniMax-Hailuo-o2",
      modeLabel: "Hailuo 02 · LibTV",
    }),
  },
  {
    "id": "libtv/viduq2",
    "providerModelIds": [
      "viduq2"
    ],
    "mediaType": "video",
    "displayName": "Vidu Q2",
    "providerId": "libtv",
    "description": "LibTV 云端 · 图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "540p",
        "label": "540p"
      },
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      }
    ],
    "capabilities": [
      "图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 8,
    "minDurationSeconds": 1,
    "maxDurationSeconds": 8,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 7
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Vidu Q2",
      "libtv_mode_types": [
        "frames2video",
        "image2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/viduq2",
      modeLabel: "Vidu Q2 · LibTV",
    }),
  },
  {
    "id": "libtv/viduq2-pro",
    "providerModelIds": [
      "viduq2-pro"
    ],
    "mediaType": "video",
    "displayName": "Vidu Q2 Pro",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 全能参考 · 会员模型",
    "eta": "2-3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "1080p",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧",
      "全能参考"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      },
      {
        "value": "universal_reference",
        "label": "全能参考"
      }
    ],
    "defaultGenerationMode": "universal_reference",
    "defaultDurationSeconds": 8,
    "minDurationSeconds": 1,
    "maxDurationSeconds": 8,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxVideos": 1,
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Vidu Q2 Pro",
      "libtv_mode_types": [
        "mixed2video",
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/viduq2-pro",
      modeLabel: "Vidu Q2 Pro · LibTV",
    }),
  },
  {
    "id": "libtv/viduq2-turbo",
    "providerModelIds": [
      "viduq2-turbo"
    ],
    "mediaType": "video",
    "displayName": "Vidu Q2 Turbo",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "2-3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "1080p",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 8,
    "minDurationSeconds": 1,
    "maxDurationSeconds": 8,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Vidu Q2 Turbo",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/viduq2-turbo",
      modeLabel: "Vidu Q2 Turbo · LibTV",
    }),
  },
  {
    "id": "libtv/viduq3-pro",
    "providerModelIds": [
      "viduq3-pro"
    ],
    "mediaType": "video",
    "displayName": "Vidu Q3 Pro",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "540p",
        "label": "540p"
      },
      {
        "value": "720p",
        "label": "720p"
      },
      {
        "value": "1080p",
        "label": "1080p"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 8,
    "minDurationSeconds": 1,
    "maxDurationSeconds": 16,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Vidu Q3 Pro",
      "libtv_mode_types": [
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/viduq3-pro",
      modeLabel: "Vidu Q3 Pro · LibTV",
    }),
  },
  {
    "id": "libtv/omnihuman-1.5",
    "providerModelIds": [
      "omnihuman-1.5"
    ],
    "mediaType": "video",
    "displayName": "OmniHuman 1.5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "auto",
    "defaultResolution": "auto",
    "aspectRatios": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "resolutions": [
      {
        "value": "auto",
        "label": "auto"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "count"],
      "libtv_model_name": "OmniHuman 1.5",
      "libtv_mode_types": [
        "singleImage2video",
        "audio2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/omnihuman-1.5",
      modeLabel: "OmniHuman 1.5 · LibTV",
    }),
  },
  {
    "id": "libtv/kling-v2-5-turbo-pro",
    "providerModelIds": [
      "kling-v2-5-turbo-pro"
    ],
    "mediaType": "video",
    "displayName": "Kling 2.5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "2min",
    "expectedDurationMs": 120000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720p",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "720p",
        "label": "720p"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "duration", "count"],
      "libtv_model_name": "Kling 2.5",
      "libtv_mode_types": [
        "frames2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/kling-v2-5-turbo-pro",
      modeLabel: "Kling 2.5 · LibTV",
    }),
  },
  {
    "id": "libtv/wanxiang-plus",
    "providerModelIds": [
      "wanxiang-plus"
    ],
    "mediaType": "video",
    "displayName": "Wan 2.2",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "720P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "resolution", "duration", "count"],
      "libtv_model_name": "Wan 2.2",
      "libtv_mode_types": [
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanxiang-plus",
      modeLabel: "Wan 2.2 · LibTV",
    }),
  },
  {
    "id": "libtv/wanxiang-preview",
    "providerModelIds": [
      "wanxiang-preview"
    ],
    "mediaType": "video",
    "displayName": "Wan 2.5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "480P",
        "label": "480P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 1
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Wan 2.5",
      "libtv_mode_types": [
        "audio2video",
        "singleImage2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/wanxiang-preview",
      modeLabel: "Wan 2.5 · LibTV",
    }),
  },
  {
    "id": "libtv/pixverse-v5.5",
    "providerModelIds": [
      "pixverse-v5.5"
    ],
    "mediaType": "video",
    "displayName": "Pixverse V5.5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "540P",
        "label": "540P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "enableSound", "count"],
      "libtv_model_name": "Pixverse V5.5",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/pixverse-v5.5",
      modeLabel: "Pixverse V5.5 · LibTV",
    }),
  },
  {
    "id": "libtv/pixverse-v5",
    "providerModelIds": [
      "pixverse-v5"
    ],
    "mediaType": "video",
    "displayName": "Pixverse V5",
    "providerId": "libtv",
    "description": "LibTV 云端 · 单图生视频 · 首尾帧 · 会员模型",
    "eta": "3min",
    "expectedDurationMs": 180000,
    "defaultAspectRatio": "16:9",
    "defaultResolution": "1080P",
    "aspectRatios": [
      {
        "value": "16:9",
        "label": "16:9"
      },
      {
        "value": "4:3",
        "label": "4:3"
      },
      {
        "value": "1:1",
        "label": "1:1"
      },
      {
        "value": "3:4",
        "label": "3:4"
      },
      {
        "value": "9:16",
        "label": "9:16"
      }
    ],
    "resolutions": [
      {
        "value": "540P",
        "label": "540P"
      },
      {
        "value": "720P",
        "label": "720P"
      },
      {
        "value": "1080P",
        "label": "1080P"
      }
    ],
    "capabilities": [
      "单图生视频",
      "首尾帧"
    ],
    "generationModes": [
      {
        "value": "image_to_video",
        "label": "单图生视频"
      },
      {
        "value": "first_last_frame",
        "label": "首尾帧"
      }
    ],
    "defaultGenerationMode": "image_to_video",
    "defaultDurationSeconds": 5,
    "minDurationSeconds": 4,
    "maxDurationSeconds": 12,
    "durationStepSeconds": 1,
    "inputLimits": {
      "maxImages": 2
    },
    "defaultExtraParams": {
      "libtv_param_keys": ["ratio", "ratio_auto", "resolution", "duration", "count"],
      "libtv_model_name": "Pixverse V5",
      "libtv_mode_types": [
        "singleImage2video",
        "frames2video"
      ]
    },
    "extraParamsSchema": [],
    resolveRequest: () => ({
      requestModel: "libtv/pixverse-v5",
      modeLabel: "Pixverse V5 · LibTV",
    }),
  },
];

export const videoModels = libtvVideoModels;