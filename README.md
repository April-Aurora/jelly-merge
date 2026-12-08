# 啵啵果冻 · Jelly Merge

一个无需安装的果冻合成小游戏。把果冻投进玻璃罐，相同形状碰撞后合成更大的果冻。

## 玩法

- 鼠标移动选择落点，点击投下；手机拖动后松手投下。
- 键盘左右方向键瞄准，空格投下，P 或 Escape 暂停。
- 同形果冻逐级合成，连续合成获得连锁反馈，堆过警戒线则结束。
- 果冻受撞时会挤压、鼓起和回弹，持续承重时保留形变，停稳后休眠。
- 顶部手机图标开启重力感应，可上下左右倾斜和摇晃，横屏也可操作。浏览器可能要求动作权限；实际兼容性取决于手机和浏览器。
- 分数纪录与音效偏好保存在当前浏览器本地。

## 打开游戏

直接用浏览器打开 `index.html`。也可以把 `share/啵啵果冻.html` 单文件发给别人，保存后打开即可玩。

本地预览：

```sh
python -m http.server 4173 --bind 127.0.0.1
```

访问 `http://127.0.0.1:4173`。手机重力感应建议通过 HTTPS 网站打开；部分文件预览器和浏览器不会提供传感器数据。

## 构建单文件

需要 Node.js，无第三方依赖：

```sh
node tools/build-standalone.mjs
```

输出 `share/啵啵果冻.html` 与 `publish/index.html`。后者可部署到任意静态网站托管。

## 测试

```sh
node --test tests/game.test.cjs tests/motion.test.cjs tests/physics.test.cjs
```

包括 17 项游戏流程、22 项感应逻辑与 27 项物理回归，覆盖四向运动、睡眠与唤醒、罐形边界、合成、键盘和触屏。传感测试使用模拟输入，手机真机手感仍需实际验证。

## 文件

| 文件 | 用途 |
| --- | --- |
| `index.html`、`style.css` | 游戏界面 |
| `game.js` | 游戏流程、投放与分数 |
| `physics.js` | 罐形碰撞、软膜形变、睡眠与合成 |
| `renderer.js` | Canvas 果冻与玻璃罐绘制 |
| `motion.js` | 手机传感器、权限和方向映射 |
| `tests/` | 无外部依赖的回归测试 |
| `tools/build-standalone.mjs` | 单文件构建 |

使用原生 HTML、CSS、JavaScript 和 Canvas。物理采用轮廓支撑与局部弹性膜近似。
