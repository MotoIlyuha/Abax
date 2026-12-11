import * as ortWebGpu from 'onnxruntime-web/webgpu';
import { attachInferenceWorker, type OrtLikeModule } from './worker-core';

attachInferenceWorker(ortWebGpu as unknown as OrtLikeModule, 'webgpu');
