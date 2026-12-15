import * as ortWasm from 'onnxruntime-web/wasm';
import { attachInferenceWorker, type OrtLikeModule } from './worker-core';

attachInferenceWorker(ortWasm as unknown as OrtLikeModule, 'wasm');
