import type { ImageModelDefinition } from '../../../types';
import { createGrsaiGptImage } from './createGrsaiGptImage';

export const imageModel: ImageModelDefinition = createGrsaiGptImage('gpt-image-2.6-sunburst');
