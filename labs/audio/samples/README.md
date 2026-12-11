# Аудиопримеры для исследования шумоподавления Abax

Все файлы в этом каталоге имеют частоту дискретизации 16 кГц (моно, 16-бит PCM) и получены на основе разрешённого открытого набора русской речи **`Ceva-IP/DPDFNet_EvalSet` (Apache License 2.0)** с детерминированными шумами и обработкой через Chromium WebRTC NS и Fast-DPDFNet (`baseline_bt_t2_qint8`).

| Сценарий | Исходный шумный | Chromium WebRTC NS | Fast-DPDFNet INT8 |
| --- | --- | --- | --- |
| Клавиатура, мышь, металлические стуки/шурупы (5 с) | `keyboard_mouse_screws_noisy.wav` | `keyboard_mouse_screws_webrtc_ns.wav` | `keyboard_mouse_screws_fast_int8.wav` |
| Вентилятор + гул 120/240 Гц (5 с) | `fan_hum_noisy.wav` | `fan_hum_webrtc_ns.wav` | `fan_hum_fast_int8.wav` |
| Посторонние разговоры в пабе, русская речь (5 с) | `bg_voices_pub_ru_noisy.wav` | `bg_voices_pub_ru_webrtc_ns.wav` | `bg_voices_pub_ru_fast_int8.wav` |
| Детский регистр (1.42x F0/форманты) + вентилятор (4 с) | `child_register_fan_noisy.wav` | - | `child_register_fan_fast_int8.wav` |

Лицензия исходных аудиоматериалов и модели: **Apache License 2.0** (подробности и атрибуция в `src/audio-lab/LICENSE-DPDFNet.txt`).
