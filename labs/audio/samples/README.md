# Аудиопримеры для A/B-прослушивания (все 5 режимов)

Все файлы в этом каталоге получены из разрешённых открытых наборов **настоящей речи** (без синтетической имитации детского голоса) и прогнаны через все 5 режимов стенда `/labs/audio`:
- `*_noisy.wav` — исходный зашумлённый сигнал;
- `*_webrtc_ns.wav` — реальное шумоподавление Chromium WebRTC (`getUserMedia({ noiseSuppression: true })`);
- `*_fast_int8.wav` — Fast-DPDFNet INT8 (`baseline_bt_t2_qint8`, 16 кГц);
- `*_rnnoise.wav` — RNNoise WASM (`rnnoise.wasm`, 48 кГц);
- `*_dfn3_int8.wav` — DeepFilterNet3 INT8 WASM (`dfn.wasm` + `dfn_weights_int8.pack`, 48 кГц).

| Сценарий | Источник и лицензия | Частота | Файлы |
| --- | --- | :---: | --- |
| Взрослая русская речь + клавиатура, мышь, стуки (5 с) | `Ceva-IP/DPDFNet_EvalSet` (Apache-2.0) | 16 кГц | `keyboard_mouse_screws_*.wav` |
| Взрослая русская речь + посторонние голоса в пабе (5 с) | `Ceva-IP/DPDFNet_EvalSet` (Apache-2.0) | 16 кГц | `bg_voices_pub_ru_*.wav` |
| **Настоящая детская речь** (мальчик 6 лет + девочка 7 лет) + вентилятор и клики (5 с) | `mispeech/speechocean762` (Apache-2.0) | 16 кГц | `real_child_fan_clicks_*.wav` |
| **Полнополосная взрослая речь 48 кГц**, SNR 0 дБ (4 с) | `Rikorose/DeepFilterNet/assets` (MIT / Apache-2.0) | 48 кГц | `adult_48k_snr0_*.wav` |

Подробные лицензии и атрибуция указаны в `src/audio-lab/LICENSE-AUDIO-DENOISERS.txt` и `src/audio-lab/LICENSE-DPDFNet.txt`.
