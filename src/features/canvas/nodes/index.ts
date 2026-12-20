import type { NodeTypes } from '@xyflow/react';

import { GroupNode } from './GroupNode';
import { ImageEditNode } from './ImageEditNode';
import { ImageNode } from './ImageNode';
import { StoryboardGenNode } from './StoryboardGenNode';
import { StoryboardNode } from './StoryboardNode';
import { TextAnnotationNode } from './TextAnnotationNode';
import { TextGenNode } from './TextGenNode';
import { UploadNode } from './UploadNode';
import { VideoGenNode } from './VideoGenNode';
import { AudioGenNode } from './AudioGenNode';
import { ScriptInputNode } from './ScriptInputNode';
import { ScriptSegmentNode } from './ScriptSegmentNode';
import { StoryboardPromptNode } from './StoryboardPromptNode';
import { ScriptAnalysisNode } from './ScriptAnalysisNode';
import { SubjectExtractNode } from './SubjectExtractNode';
import { DirectorDeskNode } from './DirectorDeskNode';

export const nodeTypes: NodeTypes = {
  exportImageNode: ImageNode,
  groupNode: GroupNode,
  imageNode: ImageEditNode,
  storyboardGenNode: StoryboardGenNode,
  storyboardNode: StoryboardNode,
  textAnnotationNode: TextAnnotationNode,
  uploadNode: UploadNode,
  textGenNode: TextGenNode,
  videoGenNode: VideoGenNode,
  audioGenNode: AudioGenNode,
  scriptInputNode: ScriptInputNode,
  scriptSegmentNode: ScriptSegmentNode,
  storyboardPromptNode: StoryboardPromptNode,
  scriptAnalysisNode: ScriptAnalysisNode,
  subjectExtractNode: SubjectExtractNode,
  directorDeskNode: DirectorDeskNode,
};

export { GroupNode, ImageEditNode, ImageNode, StoryboardGenNode, StoryboardNode, StoryboardPromptNode, TextAnnotationNode, TextGenNode, UploadNode, VideoGenNode, AudioGenNode, ScriptInputNode, ScriptSegmentNode, ScriptAnalysisNode, SubjectExtractNode, DirectorDeskNode };
