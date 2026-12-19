# 常駐の星の黒い背景

![背景を敷く前と後を、状態・大きさ・色ごとに比較](orb-disc.png)

各組の左は円なし、右は円あり。左から白、明るい灰、暗い灰、写真の順です。待機中の標準サイズは M です。星の粒やまばたきは撮影のたびに変わります。

球の中心から縁までを黒で満たし、外側の輪や粒の間からは背後の画面が見えます。球の半径には呼吸、休みの縮小、状態ごとの倍率を反映し、粒と同じカメラで投影しています。光は金・白金・琥珀の各色に合わせた従来の `--sh-orb-art` を使います。設定の見本も同じ黒い円を使い、オンボーディングの舞台には敷きません。

## 撮り方

`npm run build` の後、以下を `temporary/plan.json` に保存します。写真は手元の風景写真に置き換えられます。同じ内容にトップレベルで `"hideDisc": true` を加えたものを `temporary/no-disc.json` とします。両方とも専用の利用者データで起動し、透明なテスト用の窓の中だけを撮ります。

```json
{
  "variants": {
    "on": {"dark": null}, "off": {"dark": null, "state": "off"},
    "listening": {"dark": null, "state": "listening"},
    "thinking": {"dark": null, "state": "thinking"},
    "operating": {"dark": null, "state": "operating"},
    "speaking": {"dark": null, "state": "speaking"},
    "s": {"dark": null, "size": "s"}, "l": {"dark": null, "size": "l"},
    "hover": {"dark": null, "hover": true},
    "plat": {"dark": null, "look": "plat"}, "amber": {"dark": null, "look": "amber"}
  },
  "grounds": {"white": "#fff", "lightgray": "#e3e4e8", "dark": "#1c1d21", "photo": "url({img}) center / cover"},
  "photo": "temporary/landscape.jpg"
}
```

```sh
node tests/shots/orb-glow-shots.mjs temporary/no-disc.json temporary/plain
node tests/shots/orb-glow-shots.mjs temporary/plan.json temporary/disc
uv run --no-project --with pillow python -X utf8 tests/shots/orb-glow-grid.py temporary/disc docs/shots/orb-disc --before=temporary/plain on:待機（M・金） off:休み listening:聞き取り中 thinking:考え中 operating:操作中 speaking:発話中 s:小（S） l:大（L） hover:ホバー plat:白金 amber:琥珀
```
