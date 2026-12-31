# 利用条件と出典

**English summary**

Dot Sprite Workshop can be used for personal and commercial projects. Check that you have the rights to your input materials and review each component’s license in the table below. The treasure chest and the other images in `samples/` are included as examples of the app’s features. The preset palettes contain color values only, including Lexaloffle’s PICO-8 colors, GrafxKid’s Sweetie 16 and a four-shade green palette. Setup downloads model weights and code from the revisions listed in `setup_models.py` and checks the weights against SHA-256 hashes.

ドット絵工房の配布版は、個人の制作にも商用の制作にも利用できます。入力に使う素材の権利と、各配布元のライセンスはそれぞれ確認してください。同梱の宝箱と `samples/` の見本画像（ペンギン・焚き火・宝石・おばけ・素材シート）は、操作見本として収録しています。

| 構成 | 取得先・ライセンス |
| --- | --- |
| Python 3.12.10（64ビット） | Python Software Foundation 配布の [NuGet パッケージ](https://www.nuget.org/packages/python/3.12.10)・[Python ライセンス](https://docs.python.org/3.12/license.html) |
| pixelart-50m | [Hugging Face・MIT](https://huggingface.co/azyg0s/pixelart-50m/blob/5ae1940ba86eccc3cfa17952008f406a8b7c9c25/LICENSE) |
| UbaNova-16 | [Hugging Face・Apache-2.0/NOTICE](https://huggingface.co/ubanova/UbaNova-16/tree/2c112bbfafafaa4990a90953452bab275dec10c2) |
| CLIP ViT-B/32 | [Hugging Faceのモデル](https://huggingface.co/openai/clip-vit-base-patch32)・[OpenAI CLIPのライセンス](https://github.com/openai/CLIP/blob/main/LICENSE) |
| OPUS-MT ja-en | [Hugging Face・Apache-2.0](https://huggingface.co/Helsinki-NLP/opus-mt-ja-en) |
| FLUX.2 Klein 4B FP8 | [Black Forest Labs・Apache-2.0](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8) |
| 画像編集用エンコーダー・VAE | [Comfy-Org配布・Apache-2.0](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B) |
| ComfyUI推論ライブラリ | [上流のライセンス](https://github.com/Comfy-Org/ComfyUI/blob/8ff6dc384ba5c410266b40e137799e049459d4f2/LICENSE) |
| Pixel Motion Studio | [公式の利用条件](https://fourthplace43.com/tools/pixel-motion-studio/terms.html)・[ブラウザ版の第三者ライセンス](studio/LICENSES.txt) |

同梱の決まった配色は色の並びだけを収録しています。PICO-8 は Lexaloffle Games の PICO-8 の16色、Sweetie 16 は GrafxKid 作の16色（Lospec で公開）、ゲームボーイ風は一般に使われる緑4色です。

モデルの重みとモデル側のコードは、セットアップ時に `setup_models.py` に記載したリビジョンの配布元から取得します。重みはSHA-256で確認します。
