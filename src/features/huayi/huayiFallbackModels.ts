// 华艺 API 在线型号快照（3088 /studio/state，视频更新于 2026-12-21）。
// 登录后会以 /studio/state 实时同步覆盖；此快照仅在首次登录且接口暂时不可用时兜底。
export interface HuayiModelSnapshot {
  id: string;
  kind: 'image' | 'video' | 'text';
  online?: boolean;
  provider: string;
  raw?: string;
  /** 网站后台设置的对外显示名称；未设置时沿用模型 ID/基础名。 */
  displayName?: string;
  unit?: string;
  price?: number;
  min?: number;
  max?: number;
  resolution?: string;
  pixels?: string;
  sizes?: string[];
  ratios?: string[];
  requiresImage?: boolean;
  format?: string;
  limit?: number;
  note?: string;
  refs?: number[];
  refTotal?: number;
  audioNeedsVisual?: boolean;
  videoModes?: string[];
  imageParams?: {
    quality?: string[];
    outputFormat?: string[];
  };
}

export const HUAYI_FALLBACK_MODELS: HuayiModelSnapshot[] = [
  {
    "id": "C5-happywan-1080p",
    "provider": "888",
    "price": 4500,
    "kind": "video",
    "resolution": "1080p",
    "min": 2,
    "max": 45,
    "unit": "秒",
    "online": true,
    "refs": [
      50,
      10,
      10
    ],
    "audioNeedsVisual": false
  },
  {
    "id": "C3-happywan4-720p-sec",
    "provider": "888",
    "price": 2500,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 45,
    "limit": 45000,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9",
      "auto"
    ],
    "format": "c3",
    "refs": [
      50,
      0,
      10
    ],
    "refTotal": 50,
    "audioNeedsVisual": true
  },
  {
    "id": "C3-seedance2.5-flash-480p",
    "provider": "888",
    "price": 2300,
    "kind": "video",
    "resolution": "480p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "format": "c3",
    "refs": [
      10,
      5,
      5
    ],
    "refTotal": 10
  },
  {
    "id": "C3-happywan4-1080p-sec",
    "provider": "888",
    "price": 4200,
    "kind": "video",
    "resolution": "1080p",
    "min": 4,
    "max": 45,
    "limit": 45000,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9",
      "auto"
    ],
    "format": "c3",
    "refs": [
      50,
      0,
      10
    ],
    "refTotal": 50,
    "audioNeedsVisual": true
  },
  {
    "id": "C3-seedance2.0-720p",
    "provider": "888",
    "price": 3000,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 15,
    "unit": "秒",
    "online": true,
    "format": "c3",
    "refs": [
      9,
      3,
      3
    ],
    "refTotal": 9,
    "audioNeedsVisual": true
  },
  {
    "id": "C5-happywan-480p",
    "provider": "888",
    "price": 1500,
    "kind": "video",
    "resolution": "480p",
    "min": 2,
    "max": 45,
    "unit": "秒",
    "online": true,
    "refs": [
      50,
      10,
      10
    ],
    "audioNeedsVisual": false
  },
  {
    "id": "C3-seedance2.0-480p",
    "provider": "888",
    "price": 2500,
    "kind": "video",
    "resolution": "480p",
    "min": 4,
    "max": 15,
    "unit": "秒",
    "online": true,
    "format": "c3",
    "refs": [
      9,
      3,
      3
    ],
    "refTotal": 9,
    "audioNeedsVisual": true
  },
  {
    "id": "C3-seedance2.0-1080p",
    "provider": "888",
    "price": 6000,
    "kind": "video",
    "resolution": "1080p",
    "min": 4,
    "max": 15,
    "unit": "秒",
    "online": true,
    "format": "c3",
    "refs": [
      9,
      3,
      3
    ],
    "refTotal": 9,
    "audioNeedsVisual": true
  },
  {
    "id": "C3-happywan4-480p-call",
    "provider": "888",
    "price": 44000,
    "kind": "video",
    "resolution": "480p",
    "min": 4,
    "max": 45,
    "limit": 45000,
    "unit": "条",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9",
      "auto"
    ],
    "format": "c3",
    "refs": [
      50,
      0,
      10
    ],
    "refTotal": 50,
    "audioNeedsVisual": true
  },
  {
    "id": "C5-happywan-720p",
    "provider": "888",
    "price": 2800,
    "kind": "video",
    "resolution": "720p",
    "min": 2,
    "max": 45,
    "unit": "秒",
    "online": true,
    "refs": [
      50,
      10,
      10
    ],
    "audioNeedsVisual": false
  },
  {
    "id": "C3-happywan4-720p-call",
    "provider": "888",
    "price": 100000,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 45,
    "limit": 45000,
    "unit": "条",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9",
      "auto"
    ],
    "format": "c3",
    "refs": [
      50,
      0,
      10
    ],
    "refTotal": 50,
    "audioNeedsVisual": true
  },
  {
    "id": "C3-seedance2.5-flash-720p",
    "provider": "888",
    "price": 2800,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "format": "c3",
    "refs": [
      10,
      5,
      5
    ],
    "refTotal": 10
  },
  {
    "id": "pear/call/magi-2/1080p/call",
    "provider": "pear",
    "price": 55000,
    "kind": "video",
    "resolution": "1080P",
    "min": 4,
    "max": 30,
    "unit": "条",
    "online": true,
    "ratios": [
      "16:9",
      "21:9",
      "1:1",
      "9:16"
    ],
    "requiresImage": false,
    "raw": "magi-2",
    "refs": [
      10,
      5,
      5
    ],
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video",
      "video2video"
    ]
  },
  {
    "id": "pear/call/minimax-h3/768p/call",
    "provider": "pear",
    "price": 15000,
    "kind": "video",
    "resolution": "768P",
    "min": 4,
    "max": 15,
    "unit": "条",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4"
    ],
    "requiresImage": false,
    "raw": "minimax-h3",
    "refs": [
      9,
      3,
      3
    ],
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "pear/default/vidu-q4/720p/sec",
    "provider": "pear",
    "price": 6000,
    "kind": "video",
    "resolution": "720P",
    "min": 3,
    "max": 16,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "4:3",
      "3:4",
      "1:1"
    ],
    "requiresImage": true,
    "raw": "vidu-q4",
    "refs": [
      15,
      0,
      3
    ],
    "videoModes": [
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "seedance-2.5-480p",
    "provider": "huayi",
    "price": 1200,
    "kind": "video",
    "resolution": "480p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9"
    ],
    "raw": "seedance-2.5",
    "refs": [
      30,
      10,
      10
    ],
    "audioNeedsVisual": false,
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "seedance-2.5-720p",
    "provider": "huayi",
    "price": 2500,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9"
    ],
    "raw": "seedance-2.5",
    "refs": [
      30,
      10,
      10
    ],
    "audioNeedsVisual": false,
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "seedance-2.5-1080p",
    "provider": "huayi",
    "price": 5500,
    "kind": "video",
    "resolution": "1080p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9"
    ],
    "raw": "seedance-2.5",
    "refs": [
      30,
      10,
      10
    ],
    "audioNeedsVisual": false,
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "seedance-2.5-flash-480p",
    "provider": "huayi",
    "price": 1000,
    "kind": "video",
    "resolution": "480p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9"
    ],
    "raw": "seedance-2.5-flash",
    "refs": [
      10,
      5,
      5
    ],
    "audioNeedsVisual": false,
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "seedance-2.5-flash-720p",
    "provider": "huayi",
    "price": 1400,
    "kind": "video",
    "resolution": "720p",
    "min": 4,
    "max": 30,
    "unit": "秒",
    "online": true,
    "ratios": [
      "16:9",
      "9:16",
      "1:1",
      "4:3",
      "3:4",
      "21:9"
    ],
    "raw": "seedance-2.5-flash",
    "refs": [
      10,
      5,
      5
    ],
    "audioNeedsVisual": false,
    "videoModes": [
      "text2video",
      "image2video",
      "reference2video"
    ]
  },
  {
    "id": "MF-NanoBanana-2.1-HD",
    "kind": "image",
    "provider": "888",
    "online": true,
    "unit": "张",
    "price": 1000,
    "pixels": "2K",
    "sizes": [
      "1:1",
      "16:9",
      "9:16",
      "4:3",
      "3:4",
      "3:2",
      "2:3",
      "5:4",
      "4:5",
      "21:9",
      "4:1",
      "1:4",
      "8:1",
      "1:8"
    ],
    "limit": 3400
  },
  {
    "id": "pear/default/doubao-seedream-5-0-pro-260628/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "doubao-seedream-5-0-pro-260628",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "1K",
    "sizes": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ],
    "ratios": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ]
  },
  {
    "id": "pear/default/doubao-seedream-5-0-pro-260628/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "doubao-seedream-5-0-pro-260628",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "2K",
    "sizes": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ],
    "ratios": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ]
  },
  {
    "id": "pear/default/doubao-seedream-5-5-261028/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "doubao-seedream-5-5-261028",
    "online": true,
    "unit": "张",
    "price": 1500,
    "pixels": "2K",
    "sizes": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ],
    "ratios": [
      "1:1",
      "4:3",
      "3:4",
      "16:9",
      "9:16",
      "3:2",
      "2:3",
      "21:9"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-flare/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-flare",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "1K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-flare/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-flare",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-flare/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-flare",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-sunburst/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-sunburst",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "1K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-sunburst/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-sunburst",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.5-sunburst/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.5-sunburst",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-flare/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-flare",
    "online": true,
    "unit": "张",
    "price": 1300,
    "pixels": "1K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-flare/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-flare",
    "online": true,
    "unit": "张",
    "price": 1300,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-flare/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-flare",
    "online": true,
    "unit": "张",
    "price": 1300,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-sunburst/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-sunburst",
    "online": true,
    "unit": "张",
    "price": 1400,
    "pixels": "1K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-sunburst/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-sunburst",
    "online": true,
    "unit": "张",
    "price": 1400,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/gpt-image-2.6-sunburst/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "gpt-image-2.6-sunburst",
    "online": true,
    "unit": "张",
    "price": 1400,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "3:2",
      "2:3",
      "4:3",
      "3:4",
      "5:4",
      "4:5",
      "2:1",
      "1:2",
      "21:9",
      "9:21"
    ]
  },
  {
    "id": "pear/default/nano-banana-3/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-3",
    "online": true,
    "unit": "张",
    "price": 1200,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "pear/default/nano-banana-3/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-3",
    "online": true,
    "unit": "张",
    "price": 1400,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "pear/default/nano-banana-3/8k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-3",
    "online": true,
    "unit": "张",
    "price": 2400,
    "pixels": "8K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "pear/default/nano-banana-pro/1k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-pro",
    "online": true,
    "unit": "张",
    "price": 1600,
    "pixels": "1K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "pear/default/nano-banana-pro/2k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-pro",
    "online": true,
    "unit": "张",
    "price": 1600,
    "pixels": "2K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "pear/default/nano-banana-pro/4k/call",
    "kind": "image",
    "provider": "pear",
    "raw": "nano-banana-pro",
    "online": true,
    "unit": "张",
    "price": 1800,
    "pixels": "4K",
    "sizes": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ],
    "ratios": [
      "9:16",
      "16:9",
      "1:1",
      "2:3",
      "3:2",
      "3:4",
      "4:3",
      "4:5",
      "5:4",
      "21:9",
      "1:4",
      "4:1",
      "1:8",
      "8:1"
    ]
  },
  {
    "id": "text/claude-fable-5-1",
    "kind": "text",
    "provider": "text",
    "raw": "claude-fable-5-1",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/claude-opus-5-5",
    "kind": "text",
    "provider": "text",
    "raw": "claude-opus-5-5",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/claude-sonnet-5-5",
    "kind": "text",
    "provider": "text",
    "raw": "claude-sonnet-5-5",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/deepseek-v4.1-flash-1214",
    "kind": "text",
    "provider": "text",
    "raw": "deepseek-v4.1-flash-1214",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/gemini-4-argon",
    "kind": "text",
    "provider": "text",
    "raw": "gemini-4-argon",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/gemini-4-carbon",
    "kind": "text",
    "provider": "text",
    "raw": "gemini-4-carbon",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/gemini-4-hydrogen",
    "kind": "text",
    "provider": "text",
    "raw": "gemini-4-hydrogen",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/gemini-4-neon",
    "kind": "text",
    "provider": "text",
    "raw": "gemini-4-neon",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/glm-5.4",
    "kind": "text",
    "provider": "text",
    "raw": "glm-5.4",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/gpt-6.3-astra",
    "kind": "text",
    "provider": "text",
    "raw": "gpt-6.3-astra",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/mimo-v2.6-pro",
    "kind": "text",
    "provider": "text",
    "raw": "mimo-v2.6-pro",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/minimax-m4",
    "kind": "text",
    "provider": "text",
    "raw": "minimax-m4",
    "online": true,
    "unit": "token"
  },
  {
    "id": "text/qwen4-max",
    "kind": "text",
    "provider": "text",
    "raw": "qwen4-max",
    "online": true,
    "unit": "token"
  }
];
