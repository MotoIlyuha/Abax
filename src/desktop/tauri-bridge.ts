// Подключает мост window.doskaAPI, если страница открыта в приложении Tauri (Windows, WebView2).
// Модуль подключён первым в src/main.ts: src/storage.ts читает window.doskaAPI при загрузке.
// В вебе, Android и Electron функция ничего не меняет.

import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { installTauriBridge, type TauriGlobal } from './tauri-api';

installTauriBridge(window, document, (window as Window & { __TAURI__?: TauriGlobal }).__TAURI__, wasmUrl);
