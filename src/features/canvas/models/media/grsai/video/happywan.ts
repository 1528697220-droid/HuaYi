import { createGrsaiVideo } from './createGrsaiVideo';

export const videoModel = createGrsaiVideo(
  'happywan',
  ['480p', '720p', '1080p'],
  2, 45,
  50, 10, 10,
  { '480p': 5100, '720p': 10200, '1080p': 20400 }
);

videoModel.aspectRatios.push({ value: 'adaptive', label: '自适应' });
videoModel.capabilities = ['文生视频', '首尾帧', '多模态参考'];
